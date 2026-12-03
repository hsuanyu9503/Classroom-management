// M4 的頁面（SPEC §4.1）：M1 使用者名單、C1 我的班級（含今天的課）、C2 建立班級、C3 班級設定、
// S1 我的課表、S2 調課、S3 節次與日曆設定；以及 M3 的班級摘要。
//
// - 讀取：每個工作階段一份快取（ui.cache），工作階段改變、不是 READY、或受控寫入完成後清空並重新讀取。
// - 寫入：一律是凍結的命令（commands.js），經 session.startOperation（單一）或 startSequence（多格課表、多筆日曆；
//   REV-012 逐步結果）送出；結果顯示在 P4。同時只有一個未解決的操作（SPEC §4.3 第 2 點）。
// - 權限由 Rules 決定；畫面只依讀到的內容顯示（SPEC §3 第 4 點）。
// - 來源工作階段（REV-033）：每個送出入口在使用者按下時取得 session.origin()，命令一律以來源的帳號與空間組成；
//   讀取或確認視窗返回後先核對來源仍有效，失效＝什麼都不做（不建立操作、不做 I/O、不影響新帳號的提示與額度）。
// - 表單草稿（D-5、D-53、REV-034）：每個表單標示業務目標（data-target）與資料版本（data-version），
//   app.js 只在同一頁、同一目標、同一版本重建時沿用老師未送出的內容。
import * as C from '../data/commands.js';
import { planSlotEdits } from '../data/timetable.js';
import { ReadError, ReadFailure } from '../data/account.js';
import {
  listAllowlist, listCalendarDays, listChanges, listClassDocs, listPrincipals, listSlots, readCalendarDay,
  readClassDoc, readSchedule, readTerms,
} from '../data/workspace.js';
import {
  DEFAULT_PERIODS, REASON_TEXT, activeTerms, addDays, attendable, isValidDate, isoWeekday, resolveDay, suggestTerm,
  termFor, termProblem, todayInTaipei,
} from '../data/calendar.js';
import { HOLIDAY_KIND, holidaysFor as builtinHolidays } from '../data/holidays.js';
import { h } from './dom.js';
import { rereadStatus, targetsOfAll } from './reread-targets.js';
import { createRosterPages } from './roster-pages.js';

const ROLE = { homeroom_teacher: '導師班', subject_teacher: '科任班' };
const WEEKDAY = ['', '一', '二', '三', '四', '五', '六', '日'];
const DAY_TYPE = { holiday: '假日', 'no-school': '停課', makeup: '補課日', event: '活動' };
const ACTION = { replace: '改成其他課', cancel: '取消這一節', add: '加課' };
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export const classHref = (w, c) => `#/classes/${encodeURIComponent(w)}/${encodeURIComponent(c)}`;

const newClassId = () => `C-${globalThis.crypto.randomUUID().slice(0, 8)}`;

/**
 * @param {{ session, win, ui, today: () => string, shell: { heading, operationsArea, failureText, viewInaccessible, render } }} o
 */
export function createPages({ session, win, ui, today, shell, holidays = builtinHolidays }) {
  const { heading, operationsArea, failureText, viewInaccessible } = shell;
  ui.cache = new Map();
  let version = 0;
  // 目前頁面用到的讀取（建立畫面時記錄）：只有這些讀取完成時才重建畫面，
  // 其他讀取（例如帳號列的班級清單）完成不重建，避免使用者正在填的表單被清掉
  let pageDeps = new Set();
  let recording = null;

  // ───────────── 讀取快取 ─────────────
  let holidayPreview = null; // 國定假日預覽（只在記憶體；重新讀取資料後清除）：{ origin, year, status, token, items }
  let previewN = 0;
  let roster = null; // M5 名冊頁（roster-pages.js），建立在下方
  function reset() { ui.cache = new Map(); version += 1; holidayPreview = null; roster?.reset(); }
  const bump = () => { version += 1; shell.render(); };
  const changed = (key) => { if (pageDeps.has(key)) version += 1; };
  function handleReadFailure(err) {
    const e = err instanceof ReadError ? err : new ReadError(err);
    if (e.failure === ReadFailure.QUOTA) session.reportQuota();
    if (e.failure === ReadFailure.DENIED) session.permissionChanged();
    return e.failure;
  }
  /** 讀取一次並快取；回傳 { status: loading|ok|error, value, failure } */
  function load(key, fn) {
    if (recording) recording.add(key);
    const hit = ui.cache.get(key);
    if (hit) return hit;
    const { db, epoch, hooks } = session.context();
    const entry = { status: 'loading', value: null, failure: null };
    ui.cache.set(key, entry);
    if (!db) return entry;
    Promise.resolve().then(() => fn(db, hooks)).then(
      (value) => {
        if (!session.isCurrent(epoch) || ui.cache.get(key) !== entry) return;
        ui.cache.set(key, { status: 'ok', value, failure: null });
        session.clearQuota();
        changed(key);
        shell.render();
      },
      (err) => {
        if (!session.isCurrent(epoch) || ui.cache.get(key) !== entry) return;
        ui.cache.set(key, { status: 'error', value: null, failure: handleReadFailure(err) });
        changed(key);
        shell.render();
      },
    );
    return entry;
  }
  const W = () => session.getState().workspaceId;
  const classesData = () => load(`classes:${W()}`, (db, hooks) => listClassDocs(db, W(), { hooks }));
  const termsData = () => load(`terms:${W()}`, (db, hooks) => readTerms(db, W(), { hooks }));
  const scheduleData = () => load(`schedule:${W()}`, (db, hooks) => readSchedule(db, W(), { hooks }));
  const slotsData = (termId) => load(`slots:${W()}:${termId}`, (db, hooks) => listSlots(db, W(), termId, { hooks }));
  const changesData = (date) => load(`changes:${W()}:${date}`, (db, hooks) => listChanges(db, W(), date, { hooks }));
  const dayData = (date) => load(`day:${W()}:${date}`, (db, hooks) => readCalendarDay(db, W(), date, { hooks }));
  /** 資料版本的簽章（表單的 data-version；草稿只沿用到同一版本，REV-034） */
  const sig = (docs) => (docs ?? []).map((x) => `${x.id ?? x.slotKey ?? x.date ?? x.period}:${x.version}`).sort().join(',') || '0';
  /** 白名單的加入日期（台灣時間的日期；SPEC §4.1 M1） */
  const addedDate = (ts) => {
    const d = typeof ts?.toDate === 'function' ? ts.toDate() : null;
    return d && !Number.isNaN(d.getTime()) ? todayInTaipei(d) : '—';
  };
  const target = (form, t, v) => { form.dataset.target = String(t); form.dataset.version = String(v); return form; };
  const all = (...xs) => {
    if (xs.some((x) => x.status === 'error')) return { status: 'error', failure: xs.find((x) => x.status === 'error').failure };
    if (xs.some((x) => x.status !== 'ok')) return { status: 'loading' };
    return { status: 'ok' };
  };
  const classMap = (list) => Object.fromEntries((list ?? []).map((c) => [c.classId, c]));

  // ───────────── 共用元件 ─────────────
  const loading = (text = '載入中…') => h('p', { role: 'status' }, text);
  function failed(f) {
    return h('div', { className: 'notice notice-denied', role: 'alert' }, failureText(f),
      h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn', disabled: ui.offline, onClick: () => { reset(); shell.render(); } }, '重新讀取')));
  }
  function field(label, input, hint) {
    const id = input.id || `f-${Math.random().toString(36).slice(2, 8)}`;
    input.id = id;
    return h('div', { className: 'field' }, h('label', { for: id }, label), input, hint ? h('p', { className: 'hint' }, hint) : null);
  }
  const textInput = (name, value = '', attrs = {}) => h('input', { type: 'text', name, value: value ?? '', className: 'input', ...attrs });
  function select(name, options, value, attrs = {}) {
    return h('select', { name, className: 'input', ...attrs },
      ...options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, t)));
  }
  /**
   * 科目的預設值（SPEC §4.1 S1；REV-042）：選班級時帶入該班科目。自動帶入的值在換班時跟著換；
   * 老師手動輸入過就不再覆蓋（清空後再選班級會重新帶入）。
   */
  function trackManual(input) {
    input.addEventListener('input', () => { input.dataset.auto = input.value ? 'manual' : ''; });
    return input;
  }
  function autoSubject(input, cls) {
    if (!input || input.dataset.auto === 'manual') return;
    if (input.value && input.dataset.auto !== 'auto') return; // 原本就有的內容（伺服器上的科目）不覆蓋
    input.value = cls?.subject ?? '';
    input.dataset.auto = input.value ? 'auto' : '';
  }
  const formError = (msg) => h('p', { className: 'notice notice-denied form-error', role: 'alert', 'data-testid': 'form-error' }, msg);

  // ───────────── 送出：來源工作階段與統一的限制（REV-033、REV-040） ─────────────
  const BLOCKED_TEXT = {
    pending: '還有尚未處理的送出結果（見上方），請先處理完再送出新的修改。',
    preparing: '正在準備上一個送出，請稍候。',
    offline: '目前離線，無法送出。恢復連線後再試。',
    'not-ready': '目前無法送出：帳號確認中、登出中或已切換帳號。',
    'no-origin': '目前無法送出：帳號確認中、登出中或已切換帳號。',
    invalid: '無法送出：內容與目前的帳號不符，請重新讀取頁面。',
  };
  /** 被擋下的說明顯示在按下的地方（表單或那一列）；來源已失效（stale）＝畫面已屬於其他工作階段，不顯示 */
  function showBlocked(host, reason) {
    if (!host?.isConnected || !BLOCKED_TEXT[reason]) return;
    host.querySelector(':scope > .form-error')?.remove();
    host.append(formError(BLOCKED_TEXT[reason]));
  }
  function started(r, host) {
    if (r.entry) return true;
    showBlocked(host, r.blocked);
    return false;
  }
  let preparing = null; // 準備中（伺服器讀取或確認視窗）的來源：同時只有一個
  /** 送出入口的第一步：取得來源；不能送出時說明原因並回傳 null */
  function begin(host) {
    host?.querySelector(':scope > .form-error')?.remove();
    const o = session.origin();
    if (!o) { showBlocked(host, 'not-ready'); return null; }
    if (ui.offline) { showBlocked(host, 'offline'); return null; }
    if (preparing && session.isOrigin(preparing)) { showBlocked(host, 'preparing'); return null; }
    return o;
  }
  const alive = (o) => session.isOrigin(o);
  const actorOf = (o) => ({ uid: o.uid, email: o.email });
  // 每個操作的重新讀取目標（REV-036-R2-C、REV-036-R3-C1／C2）：由凍結的命令推導（reread-targets.js），
  // 與送出時、準備完成時或之後的目前頁面無關
  const opTargets = new Map();
  function track(r, cmds) {
    if (r.entry) {
      const ids = new Set(session.getState().operations.map((e) => e.id));
      for (const id of [...opTargets.keys()]) if (!ids.has(id)) opTargets.delete(id);
      opTargets.set(r.entry.id, targetsOfAll(cmds));
    }
    return r;
  }
  const sendOp = (o, host, kind, label, cmd) => started(track(session.startOperation(kind, label, cmd, { origin: o }), [cmd]), host);
  // targets：每一步送出前才凍結的序列（名冊匯入）開始時還沒有命令，由呼叫者以代表命令提供重新讀取的目標
  const sendSeq = (o, host, kind, label, steps, { targets, ...opts } = {}) => started(track(session.startSequence(kind, label, steps, { origin: o, ...opts }), targets ?? steps.map((x) => x.command)), host);
  /** 非同步的準備：期間不能開始另一個送出；fn 回來後由呼叫者以 alive(o) 核對來源 */
  async function prepare(o, fn) {
    preparing = o;
    shell.render(); // 準備中：其他送出入口立即停用
    try { return await fn(); } finally { if (preparing === o) { preparing = null; shell.render(); } }
  }
  /** 來源工作階段的讀取（伺服器）；來源失效時讀取失敗也不影響目前的帳號（不觸發權限確認或額度提示） */
  function readAs(o, fn) {
    const { db, epoch, hooks } = session.context();
    if (!db || epoch !== o.epoch) return Promise.reject(Object.assign(new Error('來源工作階段已結束'), { stale: true }));
    return fn(db, hooks);
  }
  function readFailed(err, o) { return alive(o) && !err?.stale ? handleReadFailure(err) : null; }
  const confirmAs = async (o, ...args) => (await prepare(o, () => shell.confirm(...args))) && alive(o);
  /**
   * 新送出的入口是否停用（SPEC §4.3 第 2 點；REV-040-R2）：離線、不在可送出的狀態（帳號確認中、轉換中）、登出中、
   * 準備中（伺服器讀取或確認視窗）或有操作正在送出／查詢。結果尚未確認時入口仍可按，按下後說明原因（REV-040）。
   * 一般表單編輯與導覽不受影響。按鈕標示 data-submit，狀態改變時由 syncSubmit 即時更新（不等頁面重建）。
   */
  function submitBlocked() {
    const st = session.getState();
    return ui.offline || st.phase !== 'ready' || !!st.loggingOut || !!(preparing && session.isOrigin(preparing))
      || st.operations.some((e) => e.op.getState().phase !== 'ready');
  }
  const gate = () => ({ disabled: submitBlocked(), dataset: { submit: '1' } });
  // 注意：gate() 帶 dataset；同一個元素若還有自己的 dataset（例如 data-blocked），要在建立後另外設定
  function syncSubmit(root) {
    const off = submitBlocked();
    // data-blocked：這個按鈕因為頁面本身的條件停用（例如匯入預覽還有錯誤），不因送出狀態恢復
    for (const el of root.querySelectorAll('[data-submit]')) el.disabled = off || el.dataset.blocked === '1';
  }
  const nav = (page) => h('nav', { className: 'page-nav', 'aria-label': '頁面' },
    ...[
      ['home', '#/', '我的班級'],
      ['timetable', '#/timetable', '我的課表'],
      ['changes', '#/changes', '調課'],
      ['settings', '#/settings', '節次與日曆'],
      ...(session.getState().access?.isAdmin ? [['users', '#/admin/users', '使用者名單']] : []),
    ].map(([k, href, t]) => h('a', { href, className: 'nav-link', 'aria-current': k === page ? 'page' : false }, t)));
  const panel = (page, title, ...children) => h('section', { className: 'panel', 'data-testid': `page-${page}` }, nav(page), heading(title), ...children);

  // ───────────── C1 我的班級（首頁） ─────────────
  function classCard(w, c) {
    return h('li', {},
      h('a', { className: 'class-card', href: classHref(w, c.classId) },
        h('span', { className: 'class-name' }, c.name),
        h('span', { className: 'class-meta' }, `${c.termId}｜${ROLE[c.teachingRole] ?? c.teachingRole}${c.subject ? `｜${c.subject}` : ''}`),
        c.status === 'archived' ? h('span', { className: 'tag' }, '已封存') : null));
  }

  function lessonRow(l, w) {
    const name = l.missing ? '（找不到的班級）' : l.className;
    const tags = [
      l.archived ? h('span', { className: 'tag' }, '已封存，不可點名') : null,
      l.overflow ? h('span', { className: 'tag tag-warn' }, '超過當天節數') : null,
      l.cancelled ? h('span', { className: 'tag tag-warn' }, '已取消') : null,
      l.source === 'change-replace' ? h('span', { className: 'tag' }, '調課') : null,
      l.source === 'change-add' ? h('span', { className: 'tag' }, '加課') : null,
    ];
    const label = `第 ${l.period} 節｜${name ?? ''}｜${l.subject ?? ''}`;
    return h('li', { className: 'lesson', dataset: { period: String(l.period) } },
      attendable(l) && !l.missing
        ? h('a', { href: classHref(w, l.classId) }, label)
        : h('span', { className: l.cancelled || l.overflow ? 'lesson-off' : '' }, label),
      ...tags);
  }

  function todaySection() {
    const date = today();
    const t = termsData();
    const base = all(t, classesData(), scheduleData(), dayData(date), changesData(date));
    const termId = t.status === 'ok' ? termFor(date, t.value) : null;
    const s = termId ? slotsData(termId) : { status: 'ok', value: [] };
    const st = all(base, s);
    const title = h('h2', { className: 'section-title' }, `今天的課（${date}，星期${WEEKDAY[isoWeekday(date)]}）`);
    if (st.status === 'loading') return h('section', { 'data-testid': 'today' }, title, loading('今天的課載入中…'));
    if (st.status === 'error') return h('section', { 'data-testid': 'today' }, title, failed(st.failure));
    const r = resolveDay(date, {
      terms: t.value, calendarDay: dayData(date).value, slots: s.value, changes: changesData(date).value,
      schedule: scheduleData().value, classes: classMap(classesData().value),
    });
    return h('section', { 'data-testid': 'today' }, title, dayBody(r));
  }

  function dayBody(r) {
    const w = W();
    const notes = [];
    if (r.event) notes.push(h('p', { className: 'notice' }, `活動：${r.event}`));
    if (r.label && r.reason) notes.push(h('p', { className: 'notice' }, r.label));
    if (r.effectiveWeekday && r.effectiveWeekday !== r.weekday) notes.push(h('p', { className: 'notice' }, `補課日：比照星期${WEEKDAY[r.effectiveWeekday]}的課表`));
    for (const x of r.warnings) {
      const text = x.type === 'change-not-applied' ? `第 ${x.period} 節的調課沒有套用：這天${REASON_TEXT[x.reason]}（需要上課時，請把這天改成補課日）`
        : x.type === 'add-over-lesson' ? `第 ${x.period} 節原本已有課，加課取代了原本的課`
          : `第 ${x.period} 節沒有課，取消沒有作用`;
      notes.push(h('p', { className: 'notice notice-unknown', 'data-testid': 'day-warning' }, text));
    }
    if (!r.schoolDay) {
      return h('div', { 'data-testid': 'day-result', dataset: { reason: r.reason } }, ...notes,
        h('p', { className: 'empty' }, `沒有課：${REASON_TEXT[r.reason]}${r.reason === 'no-term' ? '（請在「節次與日曆」設定學期）' : ''}`));
    }
    // 0 節（D-54）：仍是上課日，只是當天沒有節次；既有的格子標示「超過當天節數」，不可點名
    if (r.periodCount === 0) notes.push(h('p', { className: 'notice', 'data-testid': 'zero-periods' }, '這天的節數設定是 0 節（仍算上課日）。'));
    return h('div', { 'data-testid': 'day-result' }, ...notes,
      r.lessons.length ? h('ul', { className: 'lesson-list' }, ...r.lessons.map((l) => lessonRow(l, w))) : h('p', { className: 'empty' }, '這天沒有排課。'));
  }

  function viewHome(st) {
    const c = classesData();
    let body;
    if (c.status === 'loading') body = loading('班級載入中…');
    else if (c.status === 'error') body = failed(c.failure);
    else if (!c.value.length) body = h('p', { className: 'empty', 'data-testid': 'no-classes' }, '目前沒有班級。');
    else body = h('ul', { className: 'class-list', 'data-testid': 'class-list' }, ...c.value.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')).map((x) => classCard(st.workspaceId, x)));
    return panel('home', '我的班級',
      st.justActivated ? h('div', { className: 'notice notice-done', role: 'status', 'data-testid': 'activated' }, '已開通，現在可以建立班級。') : null,
      operationsArea(st),
      h('div', { className: 'actions' }, h('a', { className: 'btn btn-primary', href: '#/classes/new', 'data-testid': 'create-class' }, '建立班級')),
      body,
      todaySection());
  }

  // ───────────── C2 建立班級 ─────────────
  function viewClassNew(st) {
    const t = termsData();
    // 學期清單讀完才顯示表單：讀取完成時重建畫面不會清掉老師已經填的內容
    if (t.status === 'loading') return panel('class-new', '建立班級', loading());
    const terms = t.status === 'ok' ? activeTerms(t.value) : [];
    const form = target(h('form', { className: 'form', 'data-testid': 'class-form', novalidate: true }), 'new', t.status === 'ok' ? t.value?.version ?? 0 : 'error');
    const name = textInput('name', '', { maxlength: 50, required: true, autocomplete: 'off' });
    const termId = textInput('termId', terms[0]?.termId ?? '', { list: 'term-options', placeholder: '例如 115-1', required: true });
    const roles = h('fieldset', { className: 'field' }, h('legend', {}, '我的角色'),
      ...Object.entries(ROLE).map(([v, t2], i) => h('label', { className: 'radio' },
        h('input', { type: 'radio', name: 'teachingRole', value: v, checked: i === 0 }), t2)));
    const subject = textInput('subject', '', { maxlength: 30 });
    form.append(
      field('班級名稱', name),
      field('學期', termId, '格式「學年度-1」或「學年度-2」，例如 115-1'),
      h('datalist', { id: 'term-options' }, ...terms.map((x) => h('option', { value: x.termId }, x.label))),
      roles,
      field('科目', subject, '選「科任班」時必填'),
      h('div', { className: 'actions' },
        h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '確認建立'),
        h('a', { className: 'btn', href: '#/' }, '取消')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const role = form.querySelector('input[name=teachingRole]:checked')?.value;
      const v = { name: name.value.trim(), termId: termId.value.trim(), subject: subject.value.trim() || null, teachingRole: role };
      const problem = !v.name || v.name.length > 50 ? '請輸入班級名稱（最多 50 字）'
        : !/^[0-9]{3}-[12]$/.test(v.termId) ? '學期格式是「學年度-1」或「學年度-2」，例如 115-1'
          : role === 'subject_teacher' && !v.subject ? '科任班必須填寫科目'
            : v.subject && v.subject.length > 30 ? '科目最多 30 字' : null;
      if (problem) { form.append(formError(problem)); return; }
      const cmd = C.classCreate({ actor: actorOf(o), workspaceId: o.workspaceId, classId: newClassId(), ...v });
      if (sendOp(o, form, 'class.create', '建立班級', cmd)) form.reset();
    });
    return panel('class-new', '建立班級', operationsArea(st), form);
  }

  // ───────────── 班級摘要與 C3 班級設定 ─────────────
  function classData(r) {
    const own = r.workspaceId === W();
    return load(`class:${r.workspaceId}/${r.classId}`, (db, hooks) => (r.valid
      ? readClassDoc(db, r.workspaceId, r.classId, { hooks, onDenied: own ? () => session.permissionChanged() : null })
      : Promise.resolve({ kind: 'inaccessible' })));
  }

  function viewClass(st, r) {
    const v = classData(r);
    if (v.status === 'loading') return h('section', { className: 'panel' }, heading('班級'), loading('班級載入中…'));
    if (v.status === 'error') return h('section', { className: 'panel' }, heading('班級'), failed(v.failure));
    if (v.value.kind !== 'class') return viewInaccessible();
    const c = v.value.class;
    return h('section', { className: 'panel', 'data-testid': 'class-view' },
      nav('class'),
      heading(c.name),
      operationsArea(st),
      h('dl', { className: 'facts' },
        h('dt', {}, '學期'), h('dd', {}, c.termId),
        h('dt', {}, '我的角色'), h('dd', {}, ROLE[c.teachingRole] ?? c.teachingRole),
        c.subject ? [h('dt', {}, '科目'), h('dd', {}, c.subject)] : null,
        h('dt', {}, '狀態'), h('dd', {}, c.status === 'archived' ? '已封存' : '使用中')),
      h('div', { className: 'actions' },
        h('a', { className: 'btn btn-primary', href: `${classHref(r.workspaceId, r.classId)}/roster`, 'data-testid': 'roster-link' }, '名冊'),
        c.status === 'active' ? h('a', { className: 'btn', href: `${classHref(r.workspaceId, r.classId)}/settings`, 'data-testid': 'class-settings-link' }, '班級設定') : null,
        h('a', { className: 'btn', href: '#/' }, '回到我的班級')));
  }

  function viewClassSettings(st, r) {
    const v = classData(r);
    if (v.status === 'loading') return h('section', { className: 'panel' }, heading('班級設定'), loading());
    if (v.status === 'error') return h('section', { className: 'panel' }, heading('班級設定'), failed(v.failure));
    if (v.value.kind !== 'class') return viewInaccessible();
    const c = v.value.class;
    if (c.status !== 'active') {
      return panel('class-settings', `${c.name}｜班級設定`, operationsArea(st), h('p', { className: 'notice' }, '這個班已封存，不能再修改。'),
        h('a', { className: 'btn', href: classHref(r.workspaceId, r.classId) }, '回到班級'));
    }
    const form = target(h('form', { className: 'form', 'data-testid': 'class-settings-form', novalidate: true }), `${r.workspaceId}/${r.classId}`, c.version);
    const name = textInput('name', c.name, { maxlength: 50 });
    const termId = textInput('termId', c.termId);
    const subject = textInput('subject', c.subject ?? '', { maxlength: 30 });
    form.append(
      field('班級名稱', name), field('學期', termId, '例如 115-1'),
      field('科目', subject, c.teachingRole === 'subject_teacher' ? '科任班必填' : '導師班可以不填'),
      h('p', { className: 'hint' }, `我的角色：${ROLE[c.teachingRole]}（建立後不能修改）`),
      h('div', { className: 'actions' },
        h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '儲存修改'),
        h('a', { className: 'btn', href: classHref(r.workspaceId, r.classId) }, '取消')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const vals = { name: name.value.trim(), termId: termId.value.trim(), subject: subject.value.trim() || null };
      const problem = !vals.name ? '請輸入班級名稱' : !/^[0-9]{3}-[12]$/.test(vals.termId) ? '學期格式錯誤，例如 115-1'
        : c.teachingRole === 'subject_teacher' && !vals.subject ? '科任班必須填寫科目' : null;
      if (problem) { form.append(formError(problem)); return; }
      sendOp(o, form, 'class.update', '修改班級', C.classUpdate({ actor: actorOf(o), workspaceId: o.workspaceId, classId: r.classId, ...vals, expectedVersion: c.version }));
    });
    const archiveBox = h('div', { className: 'actions' });
    archiveBox.append(h('button', {
      type: 'button', className: 'btn btn-danger', ...gate(), 'data-testid': 'archive-class',
      onClick: async () => {
        const o = begin(archiveBox);
        if (!o) return;
        if (!(await confirmAs(o, '封存班級', `封存「${c.name}」之後，這個班不能再修改，課表中指向這個班的格子會標示「已封存」。確定要封存嗎？`, '確認封存'))) return;
        sendOp(o, archiveBox, 'class.archive', '封存班級', C.classArchive({ actor: actorOf(o), workspaceId: o.workspaceId, classId: r.classId, expectedVersion: c.version }));
      },
    }, '封存班級'));
    return panel('class-settings', `${c.name}｜班級設定`, operationsArea(st), form, h('h2', { className: 'section-title' }, '封存'), archiveBox);
  }

  // ───────────── S1 我的課表 ─────────────
  /** 課表的欄與列：平日一律顯示；週末有節數或既有的格子才顯示（節數改成 0 節不讓既有的格子消失，REV-038） */
  function periodRows(schedule, extraMax = 0, slotDays = new Set()) {
    const p = schedule?.periodsByWeekday ?? DEFAULT_PERIODS;
    const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => p[String(d)] || d <= 5 || slotDays.has(d));
    const max = Math.max(1, extraMax, ...days.map((d) => p[String(d)]?.count ?? 0));
    return { days, max, count: (d) => p[String(d)]?.count ?? 0 };
  }

  function viewTimetable(st, r) {
    const t = termsData();
    const base = all(t, classesData(), scheduleData());
    if (base.status !== 'ok') return panel('timetable', '我的課表', operationsArea(st), base.status === 'error' ? failed(base.failure) : loading());
    const terms = activeTerms(t.value);
    const termId = r.termId ?? termFor(today(), t.value) ?? terms[0]?.termId ?? null;
    if (!termId) {
      return panel('timetable', '我的課表', h('p', { className: 'notice', 'data-testid': 'no-terms' }, '還沒有設定學期。請先到「節次與日曆」設定學期的開始日與結束日。'),
        h('a', { className: 'btn', href: '#/settings' }, '前往節次與日曆'));
    }
    const s = slotsData(termId);
    if (s.status !== 'ok') return panel('timetable', '我的課表', operationsArea(st), s.status === 'error' ? failed(s.failure) : loading('課表載入中…'));
    const classes = classesData().value;
    const active = classes.filter((c) => c.status === 'active');
    const byId = classMap(classes);
    const slots = Object.fromEntries(s.value.map((x) => [x.slotKey, x]));
    const maxSlotPeriod = Math.max(0, ...s.value.filter((x) => x.status === 'active').map((x) => Number(x.slotKey.split('-')[1])));
    const slotDays = new Set(s.value.filter((x) => x.status === 'active').map((x) => Number(x.slotKey.split('-')[0])));
    const { days, max, count } = periodRows(scheduleData().value, maxSlotPeriod, slotDays);
    const termSel = select('termId', terms.map((x) => [x.termId, `${x.termId}｜${x.label}`]), termId, {
      onChange: (e) => { win.location.hash = `#/timetable/${encodeURIComponent(e.target.value)}`; },
    });
    const form = target(h('form', { className: 'form', 'data-testid': 'timetable-form', novalidate: true }), termId, `${sig(s.value)}|${sig(classes)}`);
    const table = h('table', { className: 'grid' },
      h('caption', {}, `${termId} 學期課表（每格選班級與科目；改完按「送出修改」）`),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '節次'), ...days.map((d) => h('th', { scope: 'col' }, `星期${WEEKDAY[d]}`)))),
      h('tbody', {}, ...Array.from({ length: max }, (_, i) => i + 1).map((p) => h('tr', {},
        h('th', { scope: 'row' }, `第 ${p} 節`),
        ...days.map((d) => {
          const key = `${d}-${p}`;
          const cur = slots[key];
          const has = cur?.status === 'active';
          const over = p > count(d);
          const cls = has ? byId[cur.classId] : null;
          const sel = select(`class:${key}`, [['', '（空）'], ...active.map((c) => [c.classId, c.name]), ...(has && cls?.status === 'archived' ? [[cur.classId, `${cls.name}（已封存）`]] : [])], has ? cur.classId : '', {
            'aria-label': `星期${WEEKDAY[d]}第 ${p} 節的班級`, dataset: { slot: key },
            onChange: (e) => autoSubject(form.querySelector(`input[data-subject="${key}"]`), byId[e.target.value]),
          });
          const subj = trackManual(textInput(`subject:${key}`, has ? cur.subject : '', { maxlength: 30, 'aria-label': `星期${WEEKDAY[d]}第 ${p} 節的科目`, dataset: { subject: key }, placeholder: '科目' }));
          return h('td', { className: over && !has ? 'cell-off' : '' },
            sel, subj,
            has && cls?.status === 'archived' ? h('span', { className: 'tag' }, '已封存') : null,
            has && over ? h('span', { className: 'tag tag-warn' }, '超過當天節數') : null);
        })))));
    form.append(h('div', { className: 'table-scroll' }, table),
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate(), 'data-testid': 'timetable-submit' }, '送出修改')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const edits = [];
      for (const sel of form.querySelectorAll('select[data-slot]')) {
        const key = sel.dataset.slot;
        const cur = slots[key];
        const subject = form.querySelector(`input[data-subject="${key}"]`).value.trim();
        const classId = sel.value || null;
        const was = cur?.status === 'active' ? { classId: cur.classId, subject: cur.subject } : { classId: null, subject: null };
        if (!classId && !was.classId) continue;
        if (classId && classId === was.classId && subject === was.subject) continue;
        if (classId && (!subject || subject.length > 30)) { form.append(formError(`${key.replace('-', '／第 ')} 節：請填寫科目（1–30 字）`)); return; }
        edits.push(classId
          ? { slotKey: key, classId, subject, status: 'active', expectedVersion: cur?.version ?? 0 }
          : { slotKey: key, classId: null, subject: null, status: 'removed', expectedVersion: cur.version });
      }
      if (!edits.length) { form.append(formError('沒有要送出的修改。')); return; }
      // 每一格一個獨立的受控寫入（REV-012）；確認時凍結 operationId 與 expectedVersion
      const steps = planSlotEdits({ actor: actorOf(o), workspaceId: o.workspaceId, termId, edits });
      sendSeq(o, form, 'timetable', `修改課表（${edits.length} 格）`, steps, { stopOnFailure: false });
    });
    return panel('timetable', '我的課表', operationsArea(st), field('學期', termSel), form,
      active.length ? null : h('p', { className: 'hint' }, '還沒有使用中的班級。先建立班級才能排課。'));
  }

  // ───────────── S2 調課 ─────────────
  function viewChanges(st, r) {
    const date = r.date && isValidDate(r.date) ? r.date : today();
    const t = termsData();
    const base = all(t, classesData(), scheduleData(), dayData(date), changesData(date));
    const dateInput = h('input', { type: 'date', className: 'input', value: date, onChange: (e) => { if (isValidDate(e.target.value)) win.location.hash = `#/changes/${e.target.value}`; } });
    const top = [field('日期', dateInput, '調課只影響這一天，不改學期課表')];
    if (base.status !== 'ok') return panel('changes', '調課', ...top, operationsArea(st), base.status === 'error' ? failed(base.failure) : loading());
    const termId = termFor(date, t.value);
    const s = termId ? slotsData(termId) : { status: 'ok', value: [] };
    if (s.status !== 'ok') return panel('changes', '調課', ...top, operationsArea(st), s.status === 'error' ? failed(s.failure) : loading());
    const classes = classesData().value;
    const active = classes.filter((c) => c.status === 'active');
    const changes = changesData(date).value;
    const resolved = resolveDay(date, { terms: t.value, calendarDay: dayData(date).value, slots: s.value, changes, schedule: scheduleData().value, classes: classMap(classes) });
    const byPeriod = Object.fromEntries(changes.map((c) => [c.period, c]));
    const count = Math.max(resolved.periodCount ?? 0, ...Object.keys(byPeriod).map(Number), 1);
    const form = target(h('form', { className: 'form', 'data-testid': 'change-form', novalidate: true }), date, `${sig(changes)}|${sig(s.value)}`);
    const period = select('period', Array.from({ length: Math.max(count, 7) }, (_, i) => [i + 1, `第 ${i + 1} 節`]), 1);
    const action = select('action', Object.entries(ACTION), 'replace');
    const classSel = select('classId', [['', '（選擇班級）'], ...active.map((c) => [c.classId, c.name])], '');
    const subject = trackManual(textInput('subject', '', { maxlength: 30 }));
    const note = textInput('note', '', { maxlength: 100 });
    form.append(field('節次', period), field('調課方式', action), field('班級', classSel, '「取消這一節」不用選'), field('科目', subject), field('備註', note, '最多 100 字'),
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '送出調課')));
    classSel.addEventListener('change', () => autoSubject(subject, classes.find((x) => x.classId === classSel.value)));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const p = Number(period.value);
      const a = action.value;
      const cur = byPeriod[p];
      const v = a === 'cancel'
        ? { action: 'cancel', classId: null, subject: null }
        : { action: a, classId: classSel.value || null, subject: subject.value.trim() || null };
      if (a !== 'cancel' && (!v.classId || !v.subject)) { form.append(formError('請選擇班級並填寫科目')); return; }
      if (note.value.length > 100) { form.append(formError('備註最多 100 字')); return; }
      sendOp(o, form, 'timetableChange.set', `調課（${date} 第 ${p} 節）`, C.timetableChangeSet({
        actor: actorOf(o), workspaceId: o.workspaceId, date, period: p, ...v, note: note.value, status: 'active', expectedVersion: cur?.version ?? 0,
      }));
    });
    const list = h('ul', { className: 'lesson-list', 'data-testid': 'change-list' },
      ...changes.filter((c) => c.status === 'active').sort((a, b) => a.period - b.period).map((c) => {
        const li = h('li', {}, `第 ${c.period} 節｜${ACTION[c.action]}${c.classId ? `｜${classMap(classes)[c.classId]?.name ?? c.classId}｜${c.subject}` : ''}${c.note ? `｜${c.note}` : ''} `);
        li.append(h('button', {
          type: 'button', className: 'btn', ...gate(), 'data-testid': `revert-${c.period}`,
          onClick: () => {
            const o = begin(li);
            if (!o) return;
            sendOp(o, li, 'timetableChange.set', `撤回調課（${date} 第 ${c.period} 節）`, C.timetableChangeSet({
              actor: actorOf(o), workspaceId: o.workspaceId, date, period: c.period, action: null, classId: null, subject: null, note: '', status: 'removed', expectedVersion: c.version,
            }));
          },
        }, '撤回（回到學期課表）'));
        return li;
      }));
    return panel('changes', '調課', ...top, operationsArea(st),
      h('h2', { className: 'section-title' }, `${date}（星期${WEEKDAY[isoWeekday(date)]}）的實際課表`), dayBody(resolved),
      h('h2', { className: 'section-title' }, '這天的調課'), changes.some((c) => c.status === 'active') ? list : h('p', { className: 'empty' }, '這天沒有調課。'),
      h('h2', { className: 'section-title' }, '新增或修改調課'), form);
  }

  // ───────────── S3 節次與日曆設定 ─────────────
  function scheduleForm(schedule) {
    const p = schedule?.periodsByWeekday ?? DEFAULT_PERIODS;
    const form = target(h('form', { className: 'form', 'data-testid': 'schedule-form', novalidate: true }), 'schedule', schedule?.version ?? 0);
    const rows = [1, 2, 3, 4, 5, 6, 7].map((d) => h('tr', {},
      h('th', { scope: 'row' }, `星期${WEEKDAY[d]}`),
      h('td', {}, select(`count:${d}`, [[0, '0 節'], ...Array.from({ length: 10 }, (_, i) => [i + 1, `${i + 1} 節`])], p[String(d)]?.count ?? 0, { 'aria-label': `星期${WEEKDAY[d]}節數` })),
      h('td', {}, select(`am:${d}`, Array.from({ length: 11 }, (_, i) => [i, i === 0 ? '沒有上午' : `第 ${i} 節`]), p[String(d)]?.amLastPeriod ?? 4, { 'aria-label': `星期${WEEKDAY[d]}上午最後一節` }))));
    const review = h('input', { type: 'time', name: 'reviewTime', className: 'input', value: schedule?.reviewTime ?? '12:00' });
    form.append(h('div', { className: 'table-scroll' }, h('table', { className: 'grid' }, h('caption', {}, '每天的節數與上午、下午的分界（D-27）'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '星期'), h('th', { scope: 'col' }, '節數'), h('th', { scope: 'col' }, '上午最後一節'))), h('tbody', {}, ...rows))),
    field('批改時間', review, '批改日（下一個上課日）的這個時間後，未確認的作業轉為缺交（W1-B）'),
    h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '儲存節次設定')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const periodsByWeekday = {};
      for (let d = 1; d <= 7; d++) {
        const count = Number(form.querySelector(`select[name="count:${d}"]`).value);
        const am = Number(form.querySelector(`select[name="am:${d}"]`).value);
        if (count > 0) periodsByWeekday[String(d)] = { count, amLastPeriod: Math.min(am, count) };
      }
      if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(review.value)) { form.append(formError('批改時間格式錯誤')); return; }
      sendOp(o, form, 'schedule.update', '節次設定', C.scheduleUpdate({ actor: actorOf(o), workspaceId: o.workspaceId, periodsByWeekday, reviewTime: review.value, expectedVersion: schedule?.version ?? 0 }));
    });
    return form;
  }

  function termsSection(termsDoc) {
    const list = activeTerms(termsDoc);
    const form = target(h('form', { className: 'form', 'data-testid': 'term-form', novalidate: true }), 'terms', termsDoc?.version ?? 0);
    const termId = textInput('termId', '', { placeholder: '例如 115-2' });
    const start = h('input', { type: 'date', name: 'startDate', className: 'input' });
    const end = h('input', { type: 'date', name: 'endDateExclusive', className: 'input' });
    const label = textInput('label', '', { maxlength: 30 });
    const suggest = h('button', {
      type: 'button', className: 'btn', onClick: () => {
        const sug = suggestTerm(termId.value.trim());
        if (!sug) { form.querySelector('.form-error')?.remove(); form.append(formError('請先輸入學期代碼，例如 115-2')); return; }
        start.value = sug.startDate; end.value = sug.endDateExclusive; if (!label.value) label.value = sug.label;
      },
    }, '填入建議日期');
    form.append(field('學期代碼', termId, '「學年度-1」上學期、「學年度-2」下學期'), h('div', { className: 'actions' }, suggest),
      field('開始日', start), field('結束日（不含這一天）', end, '建議日期只是參考，請依學校行事曆確認'), field('名稱', label),
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '儲存學期')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const v = { termId: termId.value.trim(), startDate: start.value, endDateExclusive: end.value, label: label.value.trim() };
      const problem = termProblem(v, termsDoc); // 不重疊、≤ 200 天（D42-Q6；Rules 無法跨學期檢查）
      if (problem) { form.append(formError(problem)); return; }
      sendOp(o, form, 'term.set', `學期 ${v.termId}`, C.termSet({ actor: actorOf(o), workspaceId: o.workspaceId, ...v, status: 'active', expectedVersion: termsDoc?.version ?? 0 }));
    });
    const items = h('ul', { className: 'lesson-list', 'data-testid': 'term-list' }, ...list.map((x) => {
      const li = h('li', {}, `${x.termId}｜${x.label}｜${x.startDate}～${addDays(x.endDateExclusive, -1)} `);
      li.append(
        h('button', {
          type: 'button', className: 'btn', onClick: () => {
            termId.value = x.termId; start.value = x.startDate; end.value = x.endDateExclusive; label.value = x.label; termId.focus();
          },
        }, '修改'),
        h('button', {
          type: 'button', className: 'btn', ...gate(), 'data-testid': `remove-term-${x.termId}`,
          onClick: async () => {
            const o = begin(li);
            if (!o) return;
            if (!(await confirmAs(o, '移除學期', `移除學期 ${x.termId} 後，這段日期不再算上課日（學期課表仍保留）。確定嗎？`, '確認移除'))) return;
            sendOp(o, li, 'term.set', `移除學期 ${x.termId}`, C.termSet({ actor: actorOf(o), workspaceId: o.workspaceId, termId: x.termId, status: 'removed', expectedVersion: termsDoc.version }));
          },
        }, '移除'));
      return li;
    }));
    return h('section', {}, h('h2', { className: 'section-title' }, '學期'), list.length ? items : h('p', { className: 'empty' }, '還沒有設定學期。'), form);
  }

  const dayText = (d) => `${DAY_TYPE[d.type] ?? d.type}${d.type === 'makeup' ? `（比照星期${WEEKDAY[d.makeupWeekday]}）` : ''}｜${d.label}`;

  function calendarSection(month) {
    const from = `${month}-01`;
    const [yy, mm] = month.split('-').map(Number);
    const to = mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, '0')}-01`;
    const d = load(`calendar:${W()}:${month}`, (db, hooks) => listCalendarDays(db, W(), from, to, { hooks }));
    const monthInput = h('input', { type: 'month', className: 'input', value: month, onChange: (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) win.location.hash = `#/settings/${e.target.value}`; } });
    const days = d.status === 'ok' ? d.value : [];
    const byDate = Object.fromEntries(days.map((x) => [x.date, x]));
    // 資料還在讀取時填的草稿可以沿用（pending）；送出時一律以伺服器的現況比對，有既有設定就先確認（REV-034 第 5 點）
    const form = target(h('form', { className: 'form', 'data-testid': 'day-form', novalidate: true }), month, d.status === 'ok' ? sig(days) : 'pending');
    const date = h('input', { type: 'date', name: 'date', className: 'input', value: from });
    const type = select('type', Object.entries(DAY_TYPE), 'holiday');
    const makeup = select('makeupWeekday', [1, 2, 3, 4, 5, 6, 7].map((x) => [x, `比照星期${WEEKDAY[x]}`]), 1);
    const label = textInput('label', '', { maxlength: 30 });
    form.append(field('日期', date), field('類型', type), field('補課日比照', makeup, '只有「補課日」需要'), field('名稱', label, '例如「國慶日」「運動會」'),
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '儲存這一天')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      // 送出的內容在按下時固定（REV-033）
      const v = Object.freeze({ date: date.value, type: type.value, makeupWeekday: type.value === 'makeup' ? Number(makeup.value) : null, label: label.value.trim() });
      if (!isValidDate(v.date)) { form.append(formError('請選擇正確的日期')); return; }
      if (!v.label || v.label.length > 30) { form.append(formError('名稱必須是 1–30 字')); return; }
      void prepare(o, async () => {
        // 目前月份已讀過就用讀到的版本；其他月份或還在讀取：先讀那一天（伺服器）
        let cur;
        if (v.date.slice(0, 7) === month && d.status === 'ok') cur = byDate[v.date] ?? null;
        else {
          try { cur = await readAs(o, (db, hooks) => readCalendarDay(db, o.workspaceId, v.date, { hooks })); } catch (err) {
            if (!alive(o)) return;
            readFailed(err, o);
            form.append(formError('無法讀取那一天的設定，請稍後再試。'));
            return;
          }
        }
        if (!alive(o)) return;
        if (cur?.status === 'active' && !(cur.type === v.type && cur.makeupWeekday === v.makeupWeekday && cur.label === v.label)) {
          const ok = await shell.confirm('覆蓋既有的設定', `${v.date} 目前是「${dayText(cur)}」，確定改成「${dayText(v)}」嗎？`, '確認覆蓋');
          if (!ok || !alive(o)) return;
        }
        sendOp(o, form, 'calendarDay.set', `日曆 ${v.date}`, C.calendarDaySet({ actor: actorOf(o), workspaceId: o.workspaceId, ...v, status: 'active', expectedVersion: cur?.version ?? 0 }));
      });
    });
    const active = days.filter((x) => x.status === 'active').sort((a, b) => a.date.localeCompare(b.date));
    const list = h('ul', { className: 'lesson-list', 'data-testid': 'day-list' }, ...active.map((x) => {
      const li = h('li', {}, `${x.date}（星期${WEEKDAY[isoWeekday(x.date)]}）｜${dayText(x)} `);
      li.append(h('button', {
        type: 'button', className: 'btn', ...gate(), 'data-testid': `remove-day-${x.date}`,
        onClick: () => {
          const o = begin(li);
          if (!o) return;
          sendOp(o, li, 'calendarDay.set', `撤回 ${x.date}`, C.calendarDaySet({ actor: actorOf(o), workspaceId: o.workspaceId, date: x.date, status: 'removed', expectedVersion: x.version }));
        },
      }, '撤回'));
      return li;
    }));
    return h('section', {}, h('h2', { className: 'section-title' }, '上課日曆（例外日）'),
      h('p', { className: 'hint' }, '週一到週五是上課日；只需要設定假日、停課、補課日與活動。'),
      field('月份', monthInput),
      d.status === 'loading' ? loading('日曆載入中…') : d.status === 'error' ? failed(d.failure) : (active.length ? list : h('p', { className: 'empty' }, '這個月沒有例外日。')),
      form, holidayImport());
  }

  // ───────────── 國定假日（D42-Q2、D-55；REV-035、REV-039） ─────────────
  const DIFF_TEXT = { new: '新增', removed: '先前撤回，會重新加入', same: '已是相同設定，略過', different: '已有不同設定' };
  function holidayDiff(x, cur) {
    if (!cur) return 'new';
    if (cur.status !== 'active') return 'removed';
    if (cur.type === 'holiday' && cur.label === x.label) return 'same';
    return 'different';
  }

  /** 預覽：讀取清單中每一天目前的伺服器資料，凍結版本；之後版本改變＝衝突（不在確認後重新讀取） */
  function startPreview(box, year) {
    const list = holidays(year);
    if (!list || !list.verified) { holidayPreview = { year, status: 'unverified' }; bump(); return; }
    const o = begin(box);
    if (!o) return;
    previewN += 1;
    const token = previewN;
    holidayPreview = { origin: o, year, status: 'loading', token };
    bump();
    void prepare(o, async () => {
      let cur;
      try {
        cur = await readAs(o, (db, hooks) => Promise.all(list.days.map((x) => readCalendarDay(db, o.workspaceId, x.date, { hooks }))));
      } catch (err) {
        if (!alive(o) || holidayPreview?.token !== token) return;
        holidayPreview = { origin: o, year, status: 'error', token, failure: readFailed(err, o) ?? ReadFailure.ERROR };
        bump();
        return;
      }
      if (!alive(o) || holidayPreview?.token !== token) return;
      holidayPreview = {
        origin: o, year, status: 'ok', token, list,
        items: list.days.map((x, k) => Object.freeze({ ...x, cur: cur[k], diff: holidayDiff(x, cur[k]) })),
      };
      bump();
    });
  }

  async function confirmHolidays(box, p) {
    const o = begin(box);
    if (!o) return;
    if (o.epoch !== p.origin.epoch || o.workspaceId !== p.origin.workspaceId) return; // 預覽屬於其他工作階段
    const picked = [...box.querySelectorAll('input[name=holiday]:checked')].map((i) => p.items.find((x) => x.date === i.value)).filter((x) => x && x.diff !== 'same');
    if (!picked.length) { box.append(formError('沒有勾選要加入的日期。')); return; }
    const over = picked.filter((x) => x.diff === 'different');
    if (over.length) {
      const text = `以下日期已有不同的設定，確認後會改成國定假日：${over.map((x) => `${x.date}「${dayText(x.cur)}」→「假日｜${x.label}」`).join('；')}`;
      if (!(await confirmAs(o, '覆蓋既有的設定', text, `確認覆蓋 ${over.length} 天`))) return;
    }
    // 以預覽時讀到的版本凍結（之後被其他裝置修改＝該天衝突，不覆蓋）
    const steps = picked.map((x) => ({
      key: x.date,
      command: C.calendarDaySet({ actor: actorOf(o), workspaceId: o.workspaceId, date: x.date, type: 'holiday', label: x.label, status: 'active', expectedVersion: x.cur?.version ?? 0 }),
    }));
    sendSeq(o, box, 'holidays', `加入國定假日（${steps.length} 天）`, steps, { stopOnFailure: false });
  }

  function holidayImport() {
    const t = termsData();
    const terms = t.status === 'ok' ? activeTerms(t.value) : [];
    const years = [...new Set(terms.map((x) => x.termId.split('-')[0]))];
    if (!years.length) return h('section', {}, h('h3', {}, '加入國定假日'), h('p', { className: 'hint' }, '先設定學期，才能加入該學年度的國定假日。'));
    const p = holidayPreview && (!holidayPreview.origin || alive(holidayPreview.origin)) && years.includes(holidayPreview.year) ? holidayPreview : null;
    const current = p?.year ?? years[years.length - 1];
    // 用 form 包住：勾選狀態只在同一份預覽（同一學年度、同一次讀取）重建時沿用
    const box = target(h('form', { className: 'holiday-import', 'data-testid': 'holiday-import', novalidate: true }), current, p?.status === 'ok' ? `p${p.token}` : 'pending');
    box.addEventListener('submit', (e) => e.preventDefault());
    const year = select('year', years.map((y) => [y, `${y} 學年度`]), current, { onChange: () => { holidayPreview = null; bump(); } });
    let body = null;
    if (p?.status === 'unverified') body = h('p', { className: 'notice', 'data-testid': 'holiday-unverified' }, `${p.year} 學年度的內建清單尚未與人事行政總處公告逐日核對，不能批次加入；請在上方逐日加入。`);
    else if (p?.status === 'loading') body = loading('讀取這些日期目前的設定…');
    else if (p?.status === 'error') body = failed(p.failure);
    else if (p?.status === 'ok') {
      const src = p.list.sources.map((x) => x.title).join('、');
      body = h('div', {},
        h('p', { className: 'hint' }, `清單來源：${src}（核對日期 ${p.list.checkedAt}）。只列法定節日、補假與調整放假；學校自訂的行事曆請逐日加入。`),
        h('p', { className: 'hint' }, '「已有不同設定」的日期預設不勾，勾選後會先確認再覆蓋。按「確認加入」才會送出。'),
        h('ul', { className: 'check-list' }, ...p.items.map((x) => h('li', { dataset: { holiday: x.date, diff: x.diff } }, h('label', { className: 'radio' },
          h('input', { type: 'checkbox', name: 'holiday', value: x.date, checked: x.diff === 'new' || x.diff === 'removed', disabled: x.diff === 'same' }),
          `${x.date}（星期${WEEKDAY[isoWeekday(x.date)]}）${x.label}（${HOLIDAY_KIND[x.kind] ?? x.kind}）｜${DIFF_TEXT[x.diff]}`,
          x.diff === 'different' ? h('span', { className: 'tag tag-warn' }, `目前：${dayText(x.cur)}`) : null)))),
        h('div', { className: 'actions' }, h('button', {
          type: 'button', className: 'btn btn-primary', ...gate(), 'data-testid': 'holiday-confirm',
          onClick: () => { void confirmHolidays(box, p); },
        }, '確認加入')));
    }
    box.append(h('h3', {}, '加入國定假日'), field('學年度', year),
      h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn', ...gate(), onClick: () => startPreview(box, year.value), 'data-testid': 'holiday-preview' }, '預覽')),
      body);
    return box;
  }

  function viewSettings(st, r) {
    const month = r.month && /^\d{4}-\d{2}$/.test(r.month) ? r.month : today().slice(0, 7);
    const base = all(termsData(), scheduleData());
    if (base.status !== 'ok') return panel('settings', '節次與日曆', operationsArea(st), base.status === 'error' ? failed(base.failure) : loading());
    return panel('settings', '節次與日曆', operationsArea(st),
      h('h2', { className: 'section-title' }, '節次與批改時間'), scheduleForm(scheduleData().value),
      termsSection(termsData().value),
      calendarSection(month));
  }

  // ───────────── M1 使用者名單（平台管理者） ─────────────
  function viewUsers(st) {
    if (!st.access?.isAdmin) return viewInaccessible();
    const a = load('allowlist', (db, hooks) => listAllowlist(db, { hooks }));
    const p = load('principals', (db, hooks) => listPrincipals(db, { hooks }));
    const s = all(a, p);
    if (s.status !== 'ok') return panel('users', '使用者名單', operationsArea(st), s.status === 'error' ? failed(s.failure) : loading());
    const me = st.user;
    const principalsByEmail = Object.fromEntries(p.value.map((x) => [x.email?.toLowerCase(), x]));
    const rows = a.value.slice().sort((x, y) => x.id.localeCompare(y.id)).map((x) => {
      const pr = principalsByEmail[x.id];
      const isSelf = x.id === me.email?.toLowerCase();
      const protectedAdmin = x.platformAdmin === true; // D-38：平台管理者只能用本機管理程式處理
      const cell = h('td', {});
      // adminHome 一律取自來源（REV-033）
      const act = (kind, label, make, confirmArgs) => async () => {
        const o = begin(cell);
        if (!o) return;
        if (confirmArgs && !(await confirmAs(o, ...confirmArgs))) return;
        sendOp(o, cell, kind, label, make(o));
      };
      cell.append(
        x.status === 'active' && !isSelf && !protectedAdmin ? h('button', {
          type: 'button', className: 'btn', ...gate(), 'data-testid': `revoke-${x.id}`,
          onClick: act('allowlist.revoke', `撤銷 ${x.id}`, (o) => C.allowlistRevoke({ actor: actorOf(o), adminHome: o.workspaceId, email: x.id, expectedVersion: x.version }),
            ['撤銷白名單', `撤銷 ${x.id} 後，這個帳號下一次讀寫就會被拒絕。確定嗎？`, '確認撤銷']),
        }, '撤銷') : '',
        x.status === 'revoked' && !protectedAdmin ? h('button', {
          type: 'button', className: 'btn', ...gate(), 'data-testid': `readd-${x.id}`,
          onClick: act('allowlist.add', `重新加入 ${x.id}`, (o) => C.allowlistAdd({ actor: actorOf(o), adminHome: o.workspaceId, email: x.id, note: x.note ?? '', expectedVersion: x.version })),
        }, '重新加入') : '',
        pr && pr.status === 'active' && !isSelf && !protectedAdmin ? h('button', {
          type: 'button', className: 'btn btn-danger', ...gate(), 'data-testid': `disable-${x.id}`,
          onClick: act('principal.disable', `停用 ${x.id}`, (o) => C.principalDisable({ actor: actorOf(o), adminHome: o.workspaceId, targetUid: pr.id, expectedVersion: pr.version }),
            ['停用帳號', `停用 ${x.id} 後，這個帳號無法再使用本網站（資料保留）。確定嗎？`, '確認停用']),
        }, '停用帳號') : '');
      return h('tr', { dataset: { email: x.id } },
        h('td', {}, x.id, protectedAdmin ? h('span', { className: 'tag' }, '平台管理者') : null),
        h('td', {}, x.status === 'active' ? '使用中' : '已撤銷'),
        h('td', { 'data-testid': 'added-at' }, addedDate(x.addedAt)),
        h('td', {}, pr ? (pr.status === 'active' ? '已登入過' : '已停用') : '尚未登入'),
        h('td', {}, x.note ?? ''),
        cell);
    });
    const form = target(h('form', { className: 'form', 'data-testid': 'allowlist-form', novalidate: true }), 'allowlist', sig(a.value));
    const email = h('input', { type: 'email', name: 'email', className: 'input', autocomplete: 'off' });
    const note = textInput('note', '', { maxlength: 200 });
    form.append(field('Google 帳號 email', email), field('備註', note, '最多 200 字'),
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn btn-primary', ...gate() }, '加入白名單')));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const o = begin(form);
      if (!o) return;
      const em = email.value.trim().toLowerCase();
      if (!EMAIL.test(em) || em.length > 254) { form.append(formError('請輸入正確的 email')); return; }
      if (note.value.length > 200) { form.append(formError('備註最多 200 字')); return; }
      const exists = a.value.find((x) => x.id === em);
      if (exists?.status === 'active') { form.append(formError('這個帳號已在白名單中')); return; }
      if (exists?.platformAdmin) { form.append(formError('平台管理者只能用本機管理程式恢復（D-38）')); return; }
      if (sendOp(o, form, 'allowlist.add', `加入 ${em}`, C.allowlistAdd({ actor: actorOf(o), adminHome: o.workspaceId, email: em, note: note.value, expectedVersion: exists?.version ?? 0 }))) form.reset();
    });
    return panel('users', '使用者名單', operationsArea(st),
      h('p', { className: 'hint' }, '這裡只管理誰可以使用本網站；看不到任何老師的班級資料（D-06）。'),
      h('div', { className: 'table-scroll' }, h('table', { className: 'grid', 'data-testid': 'allowlist' },
        h('thead', {}, h('tr', {}, ...['帳號', '白名單', '加入日期', '帳號狀態', '備註', '動作'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, ...rows))),
      h('h2', { className: 'section-title' }, '新增'), form);
  }

  // ───────────── 路由 ─────────────
  /** @returns {{ key: string, node: () => Node }} */
  function view(st, r) {
    const ops = st.operations.map((e) => e.id).join(',');
    const k = (name) => `p:${name}:${JSON.stringify(r)}:${version}:${ops}:${ui.offline}:${st.access?.isAdmin}`;
    // 頁面身分（REV-034）：與重建版本分開；同一個工作階段、同一個空間、同一個完整路由才是同一頁
    const identity = `${name0(r)}|${session.context().epoch}|${W()}|${JSON.stringify(r)}`;
    const rec = (name, build) => ({
      key: k(name),
      identity,
      node: () => {
        recording = new Set();
        try { return build(); } finally { pageDeps = recording; recording = null; }
      },
    });
    switch (r.name) {
      case 'class': return rec('class', () => viewClass(st, r));
      case 'class-settings': return rec('class-settings', () => viewClassSettings(st, r));
      case 'class-new': return rec('class-new', () => viewClassNew(st));
      case 'timetable': return rec('timetable', () => viewTimetable(st, r));
      case 'changes': return rec('changes', () => viewChanges(st, r));
      case 'settings': return rec('settings', () => viewSettings(st, r));
      case 'users': return rec('users', () => viewUsers(st));
      case 'roster': return rec('roster', () => roster.viewRoster(st, r));
      case 'roster-import': return rec('roster-import', () => roster.viewImport(st, r));
      default: return rec('home', () => viewHome(st));
    }
  }

  function name0(r) { return r.name ?? 'home'; }

  /** 帳號列的班級切換：自己空間的班級（讀取中或失敗時為 null） */
  function classList() {
    if (!W()) return null;
    const c = classesData();
    return c.status === 'ok' ? c.value.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')) : null;
  }

  /**
   * 某個操作的重新讀取狀態（送出結果元件用；REV-036、REV-036-R2-C、REV-036-R3-C）。寫入結果（收據、版本）另外顯示；
   * 這裡只回答「命令實際修改的每一個目標是否已重新讀到」（送出結束時快取已清空，之後讀到的才算）：
   *   'ok'：每個目標都讀到；'loading'；'failed'（仍是寫入已完成）；
   *   'elsewhere'：有目標還沒讀到（目前不在那個頁面，或序列跨多個月份只讀到其中一部分）。
   * 不在背景自動讀取其他頁面（Spark 讀取成本）。
   */
  const reread = (opId) => (opTargets.has(opId) ? rereadStatus(opTargets.get(opId), ui.cache) : { state: null, pending: 0, total: 0, href: null });
  const rereadState = (opId) => reread(opId).state;

  roster = createRosterPages({
    session, ui, h, load, bump, classData, heading, panel, operationsArea, viewInaccessible, loading, failed, field, textInput, select, formError,
    begin, alive, actorOf, sendOp, sendSeq, prepare, readAs, readFailed, confirmAs, target, gate, classHref,
  });

  return { view, reset, classList, rereadState, reread, syncSubmit };
}
