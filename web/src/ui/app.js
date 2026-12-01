// 畫面（M3）：A1 登入、A2 帳號列、A3 尚未開通、A4 第一次登入、E1 無法存取、E2 離線、E3 額度用完、P4 送出結果。
// 班級清單與班級摘要只供帳號列切換與帳號隔離驗收（SPEC §5 第 13 項）；建班與名冊等功能在 M4、M5。
import { Notice, Phase } from '../app/session.js';
import { signInErrorMessage } from '../app/auth-messages.js';
import { ReadError, ReadFailure, listClasses, readClass } from '../data/account.js';
import { QUOTA_MESSAGE } from './result-model.js';
import { createResultCard } from './result-card.js';
import { h, replaceChildren } from './dom.js';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const ROLE = { homeroom_teacher: '導師班', subject_teacher: '科任班' };

/** 路由：#/ 首頁、#/classes/{workspaceId}/{classId} 班級；其他一律首頁 */
export function parseRoute(hash) {
  const parts = (hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map((p) => {
    try { return decodeURIComponent(p); } catch { return '\u0000'; }
  });
  if (parts[0] === 'classes' && parts.length === 3) {
    // 不合法的 ID 也走班級頁，顯示與「沒有權限」相同的無法存取（SPEC §5 第 12 項）
    return { name: 'class', workspaceId: parts[1], classId: parts[2], valid: ID.test(parts[1]) && ID.test(parts[2]) };
  }
  return { name: 'home' };
}

export const classHref = (w, c) => `#/classes/${encodeURIComponent(w)}/${encodeURIComponent(c)}`;

/** 重新整理前是否有進行中或未確認的操作（只存一個布林值在 history.state；不寫 storage、不含任何資料或 ID） */
export const PENDING_MARK = 'cmPendingAtUnload';
export function hadPendingBeforeReload(win = window) {
  return win.history.state?.[PENDING_MARK] === true;
}

/**
 * @param {{ session: ReturnType<import('../app/session.js').createSession>, win?: Window, afterReload?: boolean }} o
 *   afterReload：重新整理前有未確認或進行中的操作（SPEC §4.3 第 5 點：說明先前的結果無法自動確認）
 */
export function mountApp({ session, win = window, afterReload = false }) {
  const doc = win.document;
  const main = doc.getElementById('main');
  const accountSlot = doc.getElementById('account-slot');
  const bannerSlot = doc.getElementById('banners');

  const ui = {
    route: parseRoute(win.location.hash),
    offline: !win.navigator.onLine,
    recovered: false,
    epoch: null,
    classes: { status: 'idle', items: [], failure: null },
    classView: { key: null, status: 'idle', data: null, failure: null },
    rememberDevice: false, // D-43：每個新的登入工作階段都預設不勾（REV-025）
    lastPhase: null,
    afterReload, // 重新整理後的說明（關閉後不再顯示）
    pendingMark: hadPendingBeforeReload(win),
  };
  const cards = new Map(); // operationId → card
  let screenKey = null;
  let logoutDialog = null; // { close: () => void }

  // ───────────── 讀取（只屬於目前的工作階段） ─────────────
  function resetData() {
    ui.classes = { status: 'idle', items: [], failure: null };
    ui.classView = { key: null, status: 'idle', data: null, failure: null };
  }

  function handleReadFailure(err) {
    const e = err instanceof ReadError ? err : new ReadError(err);
    if (e.failure === ReadFailure.QUOTA) session.reportQuota();
    if (e.failure === ReadFailure.DENIED) session.permissionChanged();
    return e.failure;
  }

  async function loadClasses() {
    const { db, epoch, hooks } = session.context();
    const st = session.getState();
    if (!db || !st.workspaceId) return;
    ui.classes = { status: 'loading', items: [], failure: null };
    render();
    try {
      const items = await listClasses(db, st.workspaceId, { hooks });
      if (!session.isCurrent(epoch)) return;
      ui.classes = { status: 'ok', items, failure: null };
      session.clearQuota();
    } catch (err) {
      if (!session.isCurrent(epoch)) return;
      ui.classes = { status: 'error', items: [], failure: handleReadFailure(err) };
    }
    render();
  }

  async function loadClassView() {
    const r = ui.route;
    const key = `${r.workspaceId}/${r.classId}`;
    const { db, epoch, hooks } = session.context();
    if (!db) return;
    if (!r.valid) {
      ui.classView = { key, status: 'ok', data: { kind: 'inaccessible' }, failure: null };
      return render();
    }
    ui.classView = { key, status: 'loading', data: null, failure: null };
    render();
    try {
      // 自己空間的班級被拒：畫面仍是相同的「無法存取」，另外獨立確認自己的帳號（REV-026）
      const own = r.workspaceId === session.getState().workspaceId;
      const data = await readClass(db, r.workspaceId, r.classId, { hooks, onDenied: own ? () => session.permissionChanged() : null });
      if (!session.isCurrent(epoch)) return;
      ui.classView = { key, status: 'ok', data, failure: null };
    } catch (err) {
      if (!session.isCurrent(epoch)) return;
      ui.classView = { key, status: 'error', data: null, failure: handleReadFailure(err) };
    }
    render();
  }

  function ensureData() {
    const st = session.getState();
    if (st.phase !== Phase.READY) return;
    if (ui.classes.status === 'idle') loadClasses();
    if (ui.route.name === 'class' && ui.classView.key !== `${ui.route.workspaceId}/${ui.route.classId}`) loadClassView();
  }

  function rereadAll() {
    ui.recovered = false;
    const st = session.getState();
    if (st.phase === Phase.CHECK_FAILED) { session.retryCheck(); return; }
    resetData();
    render();
    ensureData();
  }

  // 建立個人空間完成後重新讀取帳號資料（SPEC §4.3：依重新讀取的實際結果顯示）
  function bootstrapReread() {
    const p = session.getState().phase;
    if (p === Phase.CHECKING) return 'loading';
    if (p === Phase.CHECK_FAILED) return 'failed';
    if (p === Phase.READY) return 'ok';
    return null;
  }

  // ───────────── 動作 ─────────────
  function onResultAction(id, entry) {
    if (id === 'query') entry.op.query();
    else if (id === 'resend') entry.op.send();
    else if (id === 'reauth') session.reauth();
    else if (id === 'reread') session.retryCheck();
    else if (id === 'close') {
      if (session.dismissOperation(entry.id)) { cards.get(entry.id)?.destroy(); cards.delete(entry.id); render(); main.focus(); }
    }
  }

  function confirmLogout(n) {
    return new Promise((resolve) => {
      const opener = doc.activeElement;
      let settled = false;
      const done = (v) => {
        if (settled) return;
        settled = true;
        if (dlg.open) dlg.close();
        dlg.remove();
        logoutDialog = null;
        if (opener?.isConnected) opener.focus();
        resolve(v);
      };
      const dlg = h('dialog', { className: 'dialog', 'aria-labelledby': 'logout-title', 'aria-describedby': 'logout-desc' },
        h('h2', { id: 'logout-title' }, '還有結果尚未確認的操作'),
        h('p', { id: 'logout-desc' }, `有 ${n} 個操作的送出結果尚未確認。登出後將無法再查詢這些操作的結果，修改可能已完成，也可能沒有。`),
        h('div', { className: 'actions' },
          h('button', { type: 'button', className: 'btn', onClick: () => done(false) }, '返回'),
          h('button', { type: 'button', className: 'btn btn-danger', onClick: () => done(true) }, '仍要登出')));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      doc.body.append(dlg);
      logoutDialog = { close: () => done(false) };
      dlg.showModal();
      dlg.querySelector('button').focus();
    });
  }

  const logout = () => session.logout({ confirm: confirmLogout });

  // ───────────── 帳號列（A2） ─────────────
  function renderAccountBar(st) {
    if (!st.user) { replaceChildren(accountSlot); return; }
    const name = st.principal?.displayName ?? st.user.displayName ?? st.user.email;
    let switcher = null;
    if (st.phase === Phase.READY && ui.classes.status === 'ok' && ui.classes.items.length) {
      const current = ui.route.name === 'class' && ui.route.workspaceId === st.workspaceId ? ui.route.classId : '';
      switcher = h('label', { className: 'class-switch' }, '目前班級',
        h('select', {
          onChange: (e) => { win.location.hash = e.target.value ? classHref(st.workspaceId, e.target.value) : '#/'; },
        },
        h('option', { value: '', selected: !current }, '（我的班級）'),
        ...ui.classes.items.map((c) => h('option', { value: c.classId, selected: c.classId === current }, `${c.name}（${c.termId}）`))));
    }
    const loggingOut = st.loggingOut;
    replaceChildren(accountSlot,
      switcher,
      h('span', { className: 'account-who', 'data-testid': 'account' },
        h('span', { className: 'account-name' }, name),
        h('span', { className: 'account-email' }, st.user.email ?? '')),
      h('button', { type: 'button', className: 'btn btn-on-primary', 'data-testid': 'logout', disabled: loggingOut, onClick: logout },
        loggingOut ? '登出中…' : '登出'));
  }

  // ───────────── 橫幅（E2、E3、提示） ─────────────
  function renderBanners(st) {
    const items = [];
    if (ui.afterReload) {
      items.push(h('div', { className: 'banner banner-info', role: 'status', 'data-testid': 'after-reload' },
        '先前的送出結果無法自動確認，請以目前內容判斷。',
        h('button', { type: 'button', className: 'btn', onClick: () => { ui.afterReload = false; render(); } }, '知道了')));
    }
    if (ui.offline) {
      items.push(h('div', { className: 'banner banner-offline', role: 'status', 'data-testid': 'offline-banner' }, '目前離線，無法送出修改'));
    } else if (ui.recovered) {
      items.push(h('div', { className: 'banner banner-info', role: 'status', 'data-testid': 'recovered-banner' },
        '已恢復連線，請重新讀取',
        h('button', { type: 'button', className: 'btn', onClick: rereadAll }, '重新讀取')));
    }
    if (st.quota) {
      items.push(h('div', { className: 'banner banner-quota', role: 'alert', 'data-testid': 'quota-banner' }, QUOTA_MESSAGE));
    }
    if (st.notice?.type === Notice.PERMISSION_CHANGED) {
      items.push(h('div', { className: 'banner banner-warn', role: 'alert' }, '權限已變更，已重新確認你的帳號。'));
    }
    if (st.notice?.type === Notice.ACCOUNT_SWITCHED) {
      items.push(h('div', { className: 'banner banner-info', role: 'status' }, '已切換帳號：先前帳號的資料與尚未確認的操作已清除。'));
    }
    replaceChildren(bannerSlot, ...items);
  }

  // ───────────── 主畫面 ─────────────
  function heading(text) {
    return h('h1', { className: 'page-title', tabindex: '-1' }, text);
  }

  function signInNotice(st) {
    const n = st.notice;
    const held = session.heldFor();
    // email 已遮蔽（REV-032）：只提示「同一個帳號」，不向下一位使用者揭露完整 email
    if (held && (n?.type === Notice.REAUTH || n?.type === Notice.SESSION_ENDED)) {
      return h('div', { className: 'notice notice-unknown', role: 'status' },
        n.type === Notice.REAUTH ? '請重新登入同一個帳號' : '登入已結束',
        h('p', {}, `以同一個帳號（${held.email}）重新登入後，可以查詢先前尚未確認的操作。改用其他帳號登入時，這些操作會被清除。`));
    }
    if (n?.type === Notice.SESSION_ENDED || n?.type === Notice.REAUTH) return h('div', { className: 'notice', role: 'status' }, '登入已結束，請重新登入。');
    if (n?.type === Notice.SIGNED_OUT) return h('div', { className: 'notice', role: 'status' }, '已登出。');
    return null;
  }

  function viewSignIn(st) {
    const busy = st.phase === Phase.SIGNING_IN;
    const err = st.signInError ? signInErrorMessage(st.signInError.code) : null;
    return h('section', { className: 'panel signin' },
      heading('Classroom Management'),
      h('p', {}, '老師用的班級管理網站。請以學校或個人的 Google 帳號登入。'),
      signInNotice(st),
      err ? h('div', { className: 'notice notice-denied', role: 'alert', 'data-testid': 'signin-error' },
        h('strong', {}, err.title), h('p', {}, err.detail)) : null,
      h('div', { className: 'field-check' },
        h('input', {
          type: 'checkbox', id: 'remember-device', checked: ui.rememberDevice, disabled: busy,
          onChange: (e) => { ui.rememberDevice = e.target.checked; },
        }),
        h('label', { for: 'remember-device' }, '這是我的常用裝置'),
        h('p', { className: 'hint', id: 'remember-hint' },
          '勾選後，關閉瀏覽器仍會保持登入。共用或公用電腦請不要勾選：不勾選時，關閉分頁就會登出。')),
      h('button', {
        type: 'button', className: 'btn btn-primary btn-large', 'data-testid': 'signin', disabled: busy || ui.offline,
        'aria-describedby': 'remember-hint',
        onClick: () => session.signIn({ rememberDevice: ui.rememberDevice }),
      }, busy ? '登入中…' : '使用 Google 帳號登入'),
      ui.offline ? h('p', { className: 'hint' }, '目前離線，恢復連線後才能登入。') : null);
  }

  const TRANSITION_TEXT = {
    switch: '正在切換帳號：先清除前一個帳號的資料與操作…',
    'sign-out': '正在登出…',
    reauth: '正在登出，請稍候再以同一個帳號登入…',
    'session-ended': '登入已結束，正在清除資料…',
  };

  function viewTransition(st) {
    const t = st.transition ?? {};
    return h('section', { className: 'panel', 'data-testid': 'transition' },
      heading('請稍候'),
      h('p', { role: 'status' }, TRANSITION_TEXT[t.kind] ?? '請稍候…'),
      t.failed ? h('div', { className: 'notice notice-denied', role: 'alert', 'data-testid': 'transition-failed' },
        h('strong', {}, '前一個登入工作階段沒有正常結束'),
        h('p', {}, `為了安全，下一個帳號不會啟用（${t.code ?? '未知錯誤'}）。請按「再試一次」；如果仍然失敗，請重新整理頁面（重新整理後，先前的送出結果無法自動確認）。`),
        h('div', { className: 'actions' },
          h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'retry-cleanup', onClick: () => session.retryCleanup() }, '再試一次'),
          h('button', { type: 'button', className: 'btn', onClick: () => win.location.reload() }, '重新整理頁面'))) : null,
      t.stuck && !t.failed ? h('div', { className: 'notice notice-unknown', role: 'alert', 'data-testid': 'transition-stuck' },
        h('strong', {}, '前一個帳號的送出還沒有結束'),
        h('p', {}, '為了安全，要等它結束才能繼續。如果一直沒有結束，請重新整理頁面；重新整理後，先前的送出結果無法自動確認，請以重新讀取的內容判斷。'),
        h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn', onClick: () => win.location.reload() }, '重新整理頁面'))) : null);
  }

  function viewSignOutFailed(st) {
    return h('section', { className: 'panel', 'data-testid': 'sign-out-failed' },
      heading('登出沒有完成'),
      h('div', { className: 'notice notice-denied', role: 'alert' },
        h('strong', {}, '畫面上的資料已清除，但瀏覽器中的登入還沒有移除。'),
        h('p', {}, `請按「再試一次」（${st.signOutError?.code ?? '未知錯誤'}）。持續失敗時，請關閉這個瀏覽器的所有分頁。`)),
      h('div', { className: 'actions' },
        h('button', { type: 'button', className: 'btn btn-primary', 'data-testid': 'retry-sign-out', onClick: () => session.retrySignOut() }, '再試一次')));
  }

  function viewChecking() {
    return h('section', { className: 'panel' }, heading('正在確認帳號'), h('p', { role: 'status' }, '正在確認帳號…'));
  }

  function viewCheckFailed(st) {
    const f = st.checkError?.failure;
    const text = f === ReadFailure.QUOTA ? QUOTA_MESSAGE
      : f === ReadFailure.OFFLINE ? '目前無法連線，無法確認你的帳號。恢復連線後請按「重新讀取」。'
        : `無法確認你的帳號（${st.checkError?.code ?? '未知錯誤'}）。請按「重新讀取」再試一次。`;
    return h('section', { className: 'panel' },
      heading('無法確認帳號'),
      h('div', { className: 'notice notice-denied', role: 'alert' }, text),
      operationsArea(st),
      h('div', { className: 'actions' },
        h('button', { type: 'button', className: 'btn btn-primary', disabled: ui.offline, onClick: () => session.retryCheck() }, '重新讀取'),
        h('button', { type: 'button', className: 'btn', onClick: logout }, '登出')));
  }

  function viewNotActivated(st, disabled) {
    return h('section', { className: 'panel', 'data-testid': disabled ? 'disabled' : 'not-activated' },
      heading(disabled ? '帳號已停用' : '尚未開通'),
      h('p', {}, disabled
        ? `這個帳號（${st.user.email}）已停用，請聯絡管理者。`
        : `這個帳號（${st.user.email}）尚未開通，請聯絡管理者。`),
      operationsArea(st),
      h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn btn-primary', onClick: logout }, '登出')));
  }

  function operationsArea(st) {
    const area = h('div', { className: 'operations', 'data-testid': 'operations' });
    for (const e of st.operations) {
      let card = cards.get(e.id);
      if (!card || card.entry !== e) {
        card?.destroy();
        card = createResultCard(e, {
          offline: () => ui.offline,
          reread: () => (e.kind === 'bootstrap' ? bootstrapReread() : null),
          onAction: onResultAction,
        });
        card.entry = e;
        cards.set(e.id, card);
      }
      area.append(card.el);
    }
    for (const [id, card] of cards) {
      if (!st.operations.some((e) => e.id === id)) { card.destroy(); cards.delete(id); }
    }
    return st.operations.length ? area : null;
  }

  function viewBootstrap(st) {
    const b = st.bootstrap;
    let body = null;
    if (!st.operations.length && b?.waiting === 'offline') {
      body = h('div', { className: 'notice', role: 'status', 'data-testid': 'bootstrap-offline' }, '目前離線。恢復連線後會自動建立個人空間。');
    } else if (!st.operations.length && b?.waiting === 'manual') {
      body = h('div', { className: 'notice', role: 'status', 'data-testid': 'bootstrap-manual' },
        '你的個人空間還沒有建立。請以目前的內容判斷，按「建立個人空間」開始。',
        h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn btn-primary', disabled: ui.offline, onClick: () => session.startBootstrap() }, '建立個人空間')));
    } else if (!st.operations.length && b?.blocked) {
      body = h('div', { className: 'notice notice-denied', role: 'status', 'data-testid': 'bootstrap-blocked' },
        '個人空間沒有建立（確定沒有寫入）。可以再試一次；如果一直無法建立，請聯絡管理者。',
        h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn btn-primary', disabled: ui.offline, onClick: () => session.startBootstrap() }, '再試一次')));
    }
    return h('section', { className: 'panel' },
      heading('第一次登入'),
      h('p', {}, st.operations.length
        ? `歡迎，${st.user.email}。第一次登入時會建立你的個人空間（送出結果見下方）。`
        : `歡迎，${st.user.email}。第一次登入時會建立你的個人空間。`),
      body,
      operationsArea(st));
  }

  function classCard(w, c) {
    return h('li', {},
      h('a', { className: 'class-card', href: classHref(w, c.classId) },
        h('span', { className: 'class-name' }, c.name),
        h('span', { className: 'class-meta' }, `${c.termId}｜${ROLE[c.teachingRole] ?? c.teachingRole}${c.subject ? `｜${c.subject}` : ''}`),
        c.status === 'archived' ? h('span', { className: 'tag' }, '已封存') : null));
  }

  function failureText(f) {
    if (f === ReadFailure.QUOTA) return QUOTA_MESSAGE;
    if (f === ReadFailure.OFFLINE) return '目前無法讀取（可能離線）。恢復連線後請按「重新讀取」。';
    if (f === ReadFailure.DENIED) return '權限已變更，正在重新確認帳號。';
    return '讀取失敗，請按「重新讀取」再試一次。';
  }

  function viewHome(st) {
    const c = ui.classes;
    let body;
    if (c.status === 'loading' || c.status === 'idle') body = h('p', { role: 'status' }, '班級載入中…');
    else if (c.status === 'error') {
      body = h('div', { className: 'notice notice-denied', role: 'alert' }, failureText(c.failure),
        h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn', disabled: ui.offline, onClick: rereadAll }, '重新讀取')));
    } else if (!c.items.length) body = h('p', { className: 'empty', 'data-testid': 'no-classes' }, '目前沒有班級。');
    else body = h('ul', { className: 'class-list', 'data-testid': 'class-list' }, ...c.items.map((x) => classCard(st.workspaceId, x)));
    return h('section', { className: 'panel' },
      heading('我的班級'),
      st.justActivated ? h('div', { className: 'notice notice-done', role: 'status', 'data-testid': 'activated' }, '已開通，現在可以建立班級。') : null,
      operationsArea(st),
      body,
      h('p', { className: 'hint' }, '建立班級、名冊、課表等功能尚未提供（下一階段）。'));
  }

  function viewInaccessible() {
    return h('section', { className: 'panel', 'data-testid': 'inaccessible' },
      heading('無法存取'),
      h('p', {}, '這個頁面不存在，或你沒有權限查看。'),
      h('p', {}, h('a', { href: '#/' }, '回到我的班級')));
  }

  function viewClass(st) {
    const v = ui.classView;
    if (v.status === 'loading' || v.status === 'idle') return h('section', { className: 'panel' }, heading('班級'), h('p', { role: 'status' }, '班級載入中…'));
    if (v.status === 'error') {
      return h('section', { className: 'panel' }, heading('班級'),
        h('div', { className: 'notice notice-denied', role: 'alert' }, failureText(v.failure),
          h('div', { className: 'actions' }, h('button', { type: 'button', className: 'btn', disabled: ui.offline, onClick: rereadAll }, '重新讀取'))));
    }
    if (v.data.kind !== 'class') return viewInaccessible();
    const c = v.data.class;
    return h('section', { className: 'panel', 'data-testid': 'class-view' },
      heading(c.name),
      operationsArea(st),
      h('dl', { className: 'facts' },
        h('dt', {}, '學期'), h('dd', {}, c.termId),
        h('dt', {}, '我的角色'), h('dd', {}, ROLE[c.teachingRole] ?? c.teachingRole),
        c.subject ? [h('dt', {}, '科目'), h('dd', {}, c.subject)] : null,
        h('dt', {}, '狀態'), h('dd', {}, c.status === 'archived' ? '已封存' : '使用中')),
      h('p', {}, h('a', { href: '#/' }, '回到我的班級')),
      h('p', { className: 'hint' }, '名冊、課表等功能尚未提供（下一階段）。'));
  }

  const opsKey = (st) => st.operations.map((e) => e.id).join(',');

  function mainView(st) {
    switch (st.phase) {
      case Phase.STARTING: return { key: 'starting', node: () => h('p', { className: 'app-status', role: 'status' }, '載入中…') };
      case Phase.SIGNED_OUT:
      case Phase.SIGNING_IN: return { key: `signin:${st.phase}:${st.signInError?.code}:${st.notice?.type}:${ui.offline}`, node: () => viewSignIn(st) };
      case Phase.TRANSITION: return { key: `transition:${st.transition?.kind}:${st.transition?.stuck}:${st.transition?.failed}`, node: () => viewTransition(st) };
      case Phase.SIGN_OUT_FAILED: return { key: `sign-out-failed:${st.signOutError?.code}`, node: () => viewSignOutFailed(st) };
      case Phase.CHECKING: return { key: 'checking', node: viewChecking };
      case Phase.CHECK_FAILED: return { key: `check-failed:${st.checkError?.failure}:${ui.offline}:${opsKey(st)}`, node: () => viewCheckFailed(st) };
      case Phase.NOT_ACTIVATED: return { key: `not-activated:${opsKey(st)}`, node: () => viewNotActivated(st, false) };
      case Phase.DISABLED: return { key: `disabled:${opsKey(st)}`, node: () => viewNotActivated(st, true) };
      case Phase.BOOTSTRAP: {
        // 送出狀態不放進畫面的鍵：狀態改變只更新結果元件，不重建畫面（焦點留在結果區）
        const b = st.bootstrap ?? {};
        return { key: `bootstrap:${opsKey(st)}:${b.waiting}:${b.blocked}:${ui.offline}`, node: () => viewBootstrap(st) };
      }
      case Phase.READY: {
        const ops = st.operations.map((e) => e.id).join(',');
        if (ui.route.name === 'class') {
          const v = ui.classView;
          return { key: `class:${v.key}:${v.status}:${v.failure}:${v.data?.kind}:${ops}:${ui.offline}`, node: () => viewClass(st) };
        }
        const c = ui.classes;
        return { key: `home:${c.status}:${c.failure}:${c.items.length}:${st.justActivated}:${ops}:${ui.offline}`, node: () => viewHome(st) };
      }
      default: return { key: st.phase, node: () => h('p', {}, '') };
    }
  }

  function render() {
    const st = session.getState();
    if (ui.epoch !== session.context().epoch) {
      // 工作階段改變（隔離或開始）：畫面資料全部清空（SPEC §4.2 第 5 點）
      const ended = ui.epoch !== null && !st.user;
      ui.epoch = session.context().epoch;
      if (ended && win.location.hash && win.location.hash !== '#/') {
        // 網址列目前這一筆改回 #/（replaceState 只取代目前的瀏覽紀錄項目；更早的項目仍可能留有前一個帳號的空間與班級 ID，
        // 但它們不含資料，重新開啟時一律重新登入並由 Rules 檢查）
        win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}#/`);
        ui.route = parseRoute('#/');
      }
      resetData();
      for (const card of cards.values()) card.destroy();
      cards.clear();
      if (logoutDialog) logoutDialog.close(); // 帳號改變：確認視窗的結果不再生效（REV-022）
    }
    if (st.phase !== Phase.READY) resetData(); // 不再有權限的班級資料不保留（REV-026）
    // D-43：回到登入頁（登出、被動結束、換帳號）時「常用裝置」一律重設為不勾（REV-025）
    const signInPhase = st.phase === Phase.SIGNED_OUT || st.phase === Phase.SIGNING_IN;
    if (signInPhase && ui.lastPhase !== null && ui.lastPhase !== Phase.SIGNED_OUT && ui.lastPhase !== Phase.SIGNING_IN) ui.rememberDevice = false;
    ui.lastPhase = st.phase;
    // 重新整理前的提示標記：只有一個布林值（REV-030）
    const pending = session.hasPendingWork();
    if (pending !== ui.pendingMark) {
      ui.pendingMark = pending;
      win.history.replaceState({ ...(win.history.state ?? {}), [PENDING_MARK]: pending }, '', win.location.href);
    }
    renderAccountBar(st);
    renderBanners(st);
    const v = mainView(st);
    if (v.key !== screenKey) {
      const hadFocusInMain = main.contains(doc.activeElement) && doc.activeElement !== main;
      const firstScreen = screenKey === null || screenKey === 'starting';
      screenKey = v.key;
      replaceChildren(main, v.node());
      // 換頁時焦點移到頁面標題（鍵盤與螢幕報讀）；首次載入不搶焦點
      const title = main.querySelector('.page-title');
      if (title && !firstScreen && (hadFocusInMain || doc.activeElement === doc.body || doc.activeElement === main)) title.focus();
    }
    // 結果元件一律依最新狀態更新（例如離線時停用送出；畫面重建時沿用的元件也要更新）
    for (const card of cards.values()) card.render();
    ensureData();
  }

  // ───────────── 事件 ─────────────
  session.subscribe(() => render());
  win.addEventListener('hashchange', () => {
    ui.route = parseRoute(win.location.hash);
    if (ui.route.name !== 'class') ui.classView = { key: null, status: 'idle', data: null, failure: null };
    render();
  });
  win.addEventListener('offline', () => { ui.offline = true; ui.recovered = false; session.setOnline(false); render(); });
  win.addEventListener('online', () => { ui.offline = false; ui.recovered = true; session.setOnline(true); render(); });
  win.addEventListener('beforeunload', (e) => {
    if (session.hasPendingWork()) { e.preventDefault(); e.returnValue = ''; }
  });

  render();
  return { render, ui };
}
