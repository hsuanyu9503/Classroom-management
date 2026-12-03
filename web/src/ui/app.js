// 畫面：A1 登入、A2 帳號列、A3 尚未開通、A4 第一次登入、E1 無法存取、E2 離線、E3 額度用完、P4 送出結果（M3）；
// 登入後的頁面（M1 使用者名單、C1～C3、S1～S3）在 pages.js（M4）。
import { Notice, Phase } from '../app/session.js';
import { signInErrorMessage } from '../app/auth-messages.js';
import { ReadFailure } from '../data/account.js';
import { todayInTaipei } from '../data/calendar.js';
import { QUOTA_MESSAGE } from './result-model.js';
import { createResultCard } from './result-card.js';
import { createSequenceCard } from './sequence-card.js';
import { createPages } from './pages.js';
import { draftDecision, samePageIdentity } from './drafts.js';
import { h, replaceChildren } from './dom.js';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 路由：#/ 首頁（C1）、#/classes/new（C2）、#/classes/{w}/{c}（班級）、#/classes/{w}/{c}/settings（C3）、
 * #/timetable[/{termId}]（S1）、#/changes[/{date}]（S2）、#/settings[/{YYYY-MM}]（S3）、#/admin/users（M1）；其他一律首頁
 */
export function parseRoute(hash) {
  const parts = (hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map((p) => {
    try { return decodeURIComponent(p); } catch { return '\u0000'; }
  });
  if (parts[0] === 'classes' && parts.length === 2 && parts[1] === 'new') return { name: 'class-new' };
  if (parts[0] === 'classes' && (parts.length === 3 || (parts.length === 4 && ['settings', 'roster'].includes(parts[3]))
    || (parts.length === 5 && parts[3] === 'roster' && parts[4] === 'import'))) {
    // 不合法的 ID 也走班級頁，顯示與「沒有權限」相同的無法存取（SPEC §5 第 12 項）
    const name = parts.length === 3 ? 'class' : parts[3] === 'settings' ? 'class-settings' : parts.length === 5 ? 'roster-import' : 'roster';
    return { name, workspaceId: parts[1], classId: parts[2], valid: ID.test(parts[1]) && ID.test(parts[2]) };
  }
  if (parts[0] === 'timetable' && parts.length <= 2) return parts[1] ? { name: 'timetable', termId: parts[1] } : { name: 'timetable' };
  if (parts[0] === 'changes' && parts.length <= 2) return parts[1] ? { name: 'changes', date: parts[1] } : { name: 'changes' };
  if (parts[0] === 'settings' && parts.length <= 2) return parts[1] ? { name: 'settings', month: parts[1] } : { name: 'settings' };
  if (parts[0] === 'admin' && parts[1] === 'users' && parts.length === 2) return { name: 'users' };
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
export function mountApp({ session, win = window, afterReload = false, today = () => todayInTaipei(), holidays }) {
  const doc = win.document;
  const main = doc.getElementById('main');
  const accountSlot = doc.getElementById('account-slot');
  const bannerSlot = doc.getElementById('banners');

  const ui = {
    route: parseRoute(win.location.hash),
    offline: !win.navigator.onLine,
    recovered: false,
    epoch: null,
    rememberDevice: false, // D-43：每個新的登入工作階段都預設不勾（REV-025）
    lastPhase: null,
    afterReload, // 重新整理後的說明（關閉後不再顯示）
    pendingMark: hadPendingBeforeReload(win),
  };
  const cards = new Map(); // operationId → card
  let screenKey = null;
  let screenIdentity = null; // 目前畫面的頁面身分（REV-034）
  let logoutDialog = null; // { close: () => void }

  // ───────────── 讀取（只屬於目前的工作階段；pages.js 的快取） ─────────────
  let pages = null;
  function resetData() { pages?.reset(); }

  function rereadAll() {
    ui.recovered = false;
    const st = session.getState();
    if (st.phase === Phase.CHECK_FAILED) { session.retryCheck(); return; }
    resetData();
    render();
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
    else if (id === 'reread') { if (entry.kind === 'bootstrap') session.retryCheck(); else rereadAll(); }
    else if (id === 'resume') entry.run();
    else if (id === 'resend-unconfirmed') entry.run({ resendUnconfirmed: true });
    else if (id === 'abandon') void abandonSequence(entry);
    else if (id === 'close') {
      if (session.dismissOperation(entry.id)) { cards.get(entry.id)?.destroy(); cards.delete(entry.id); render(); main.focus(); }
    }
  }

  /** 結束名冊匯入（PR #15 REV-046）：老師確認後，未送出的批次不再送出；已完成的保留 */
  async function abandonSequence(entry) {
    const s = entry.op.getState().snapshot;
    const ok = await confirmDialog('結束這次匯入',
      `已完成 ${s.completed} 批，會保留（含收據）。還沒送出的 ${s.pending + s.notSent} 批不會送出，也沒有寫入。結束後請以最新名冊重新匯入剩下的學生。確定結束嗎？`,
      '確認結束', { danger: false });
    if (ok && entry.abandon()) render();
  }

  /** 確認對話框（Escape／返回＝取消，焦點回到原按鈕；帳號改變時自動取消） */
  function confirmDialog(title, text, okLabel, { danger = true, cancelLabel = '返回' } = {}) {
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
      const dlg = h('dialog', { className: 'dialog', 'aria-labelledby': 'confirm-title', 'aria-describedby': 'confirm-desc' },
        h('h2', { id: 'confirm-title' }, title),
        h('p', { id: 'confirm-desc' }, text),
        h('div', { className: 'actions' },
          h('button', { type: 'button', className: 'btn', onClick: () => done(false) }, cancelLabel),
          h('button', { type: 'button', className: danger ? 'btn btn-danger' : 'btn btn-primary', onClick: () => done(true) }, okLabel)));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      doc.body.append(dlg);
      logoutDialog = { close: () => done(false) };
      dlg.showModal();
      dlg.querySelector('button').focus();
    });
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
    const classList = st.phase === Phase.READY ? pages?.classList() : null;
    if (classList?.length) {
      const current = ['class', 'class-settings', 'roster', 'roster-import'].includes(ui.route.name) && ui.route.workspaceId === st.workspaceId ? ui.route.classId : '';
      switcher = h('label', { className: 'class-switch' }, '目前班級',
        h('select', {
          onChange: (e) => { win.location.hash = e.target.value ? classHref(st.workspaceId, e.target.value) : '#/'; },
        },
        h('option', { value: '', selected: !current }, '（我的班級）'),
        ...classList.map((c) => h('option', { value: c.classId, selected: c.classId === current }, `${c.name}（${c.termId}）`))));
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
        card = e.seq ? createSequenceCard(e, {
          offline: () => ui.offline, onAction: onResultAction,
          reread: () => pages.reread(e.id),
        }) : createResultCard(e, {
          offline: () => ui.offline,
          reread: () => (e.kind === 'bootstrap' ? bootstrapReread() : pages.rereadState(e.id)),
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

  function failureText(f) {
    if (f === ReadFailure.QUOTA) return QUOTA_MESSAGE;
    if (f === ReadFailure.OFFLINE) return '目前無法讀取（可能離線）。恢復連線後請按「重新讀取」。';
    if (f === ReadFailure.DENIED) return '權限已變更，正在重新確認帳號。';
    return '讀取失敗，請按「重新讀取」再試一次。';
  }

  function viewInaccessible() {
    return h('section', { className: 'panel', 'data-testid': 'inaccessible' },
      heading('無法存取'),
      h('p', {}, '這個頁面不存在，或你沒有權限查看。'),
      h('p', {}, h('a', { href: '#/' }, '回到我的班級')));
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
        const v = pages.view(st, ui.route);
        return { key: `${v.key}:${st.justActivated}`, node: v.node, identity: v.identity };
      }
      default: return { key: st.phase, node: () => h('p', {}, '') };
    }
  }

  // ───────────── 重建畫面時沿用表單草稿（D-5、D-53；REV-034，判斷見 drafts.js） ─────────────
  const CONTROLS = 'form[data-testid] input, form[data-testid] select, form[data-testid] textarea';
  const formOf = (el) => el?.closest?.('form[data-testid]') ?? null;
  function controlId(el) {
    const form = formOf(el);
    if (!form || !form.dataset.target || !el.matches('input, select, textarea')) return null;
    const tag = el.dataset.slot ?? el.dataset.subject ?? '';
    const which = el.dataset.slot !== undefined ? 'slot' : el.dataset.subject !== undefined ? 'subject' : '';
    const opt = el.type === 'radio' || el.type === 'checkbox' ? el.value : '';
    return `${form.dataset.testid}|${form.dataset.target}|${el.name}|${which}:${tag}|${opt}`;
  }
  const formDesc = (form) => ({ form: form.dataset.testid, target: form.dataset.target, version: form.dataset.version });
  const isCheck = (el) => el.type === 'radio' || el.type === 'checkbox';
  const edited = (el) => (isCheck(el) ? el.checked !== el.defaultChecked
    : el.tagName === 'SELECT' ? [...el.options].some((o) => o.selected !== o.defaultSelected)
      : el.value !== el.defaultValue);
  function typedValues(root) {
    const m = new Map();
    for (const el of root.querySelectorAll(CONTROLS)) {
      const id = controlId(el);
      if (id && edited(el)) m.set(id, { value: isCheck(el) ? el.checked : el.value, desc: formDesc(formOf(el)) });
    }
    return m;
  }
  function restoreValues(root, typed, focusedId) {
    const dropped = new Set();
    for (const el of root.querySelectorAll(CONTROLS)) {
      const id = controlId(el);
      if (!id) continue;
      const saved = typed.get(id);
      const decision = saved ? draftDecision(saved.desc, formDesc(formOf(el))) : 'none';
      if (decision === 'restore') {
        if (isCheck(el)) el.checked = saved.value; else el.value = saved.value;
      } else if (decision === 'drop') dropped.add(formOf(el));
      if (id === focusedId && decision !== 'drop') el.focus({ preventScroll: true });
    }
    for (const form of dropped) {
      form.prepend(h('p', { className: 'notice notice-unknown', role: 'status', 'data-testid': 'draft-dropped' },
        '這份資料已有更新，畫面顯示的是最新內容；你先前還沒送出的內容沒有套用，請確認後重新填寫。'));
    }
  }

  function render() {
    const st = session.getState();
    // 送出結束或工作階段改變後的重建不沿用表單內容：畫面一律依重新讀取的實際結果（SPEC §4.3）
    let keepTyped = true;
    if (ui.epoch !== session.context().epoch) {
      keepTyped = false;
      ui.opPhase.clear(); // 前一個工作階段的操作不再追蹤（REV-042）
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
    // 受控寫入結束（送出或查詢回來）：頁面資料重新讀取（SPEC §4.3：依重新讀取的實際結果顯示）
    let finished = false;
    for (const e of st.operations) {
      const phase = e.op.getState().phase;
      if (ui.opPhase.get(e.id) && ui.opPhase.get(e.id) !== 'ready' && phase === 'ready' && e.kind !== 'bootstrap') finished = true;
      ui.opPhase.set(e.id, phase);
    }
    for (const id of [...ui.opPhase.keys()]) if (!st.operations.some((e) => e.id === id)) ui.opPhase.delete(id); // 已移除的操作不累積（REV-042）
    if (finished && st.phase === Phase.READY) { resetData(); keepTyped = false; }
    // D-43：回到登入頁（登出、被動結束、換帳號）時「常用裝置」一律重設為不勾（REV-025）
    const signInPhase = st.phase === Phase.SIGNED_OUT || st.phase === Phase.SIGNING_IN;
    if (signInPhase && ui.lastPhase !== null && ui.lastPhase !== Phase.SIGNED_OUT && ui.lastPhase !== Phase.SIGNING_IN) ui.rememberDevice = false;
    ui.lastPhase = st.phase;
    // 重新整理前的提示標記：只有一個布林值（REV-030、D-50）。一律依「目前的歷史項目」同步（REV-037）：
    // 換頁產生的新項目、上一頁／下一頁回到的舊項目，都改成目前的狀態；不保存命令、操作編號、帳號或任何資料
    const pending = session.hasPendingWork();
    ui.pendingMark = pending;
    if (win.history.state?.[PENDING_MARK] !== pending) {
      win.history.replaceState({ ...(win.history.state ?? {}), [PENDING_MARK]: pending }, '', win.location.href);
    }
    renderAccountBar(st);
    renderBanners(st);
    const v = mainView(st);
    if (v.key !== screenKey) {
      const hadFocusInMain = main.contains(doc.activeElement) && doc.activeElement !== main;
      const focusedCard = [...cards.values()].find((c) => c.el.contains(doc.activeElement));
      const samePage = samePageIdentity(screenIdentity, v.identity);
      const firstScreen = screenKey === null || screenKey === 'starting';
      screenKey = v.key;
      screenIdentity = v.identity ?? null;
      const typed = samePage && keepTyped ? typedValues(main) : null;
      const focusedId = samePage ? controlId(doc.activeElement) : null;
      replaceChildren(main, v.node());
      // 同一頁因資料讀完而重建：老師已經填、還沒送出的內容沿用到新的表單（只在畫面上，不寫入任何儲存空間）
      if (typed?.size) restoreValues(main, typed, focusedId);
      if (focusedCard?.el.isConnected) {
        focusedCard.el.focus({ preventScroll: true }); // 結果區的焦點保留（DESIGN §4）
      } else if (!samePage) {
        // 換頁時焦點移到頁面標題（鍵盤與螢幕報讀）；首次載入、同一頁重新讀取資料時不搶焦點
        const title = main.querySelector('.page-title');
        if (title && !firstScreen && (hadFocusInMain || doc.activeElement === doc.body || doc.activeElement === main)) title.focus();
      }
    }
    // 結果元件一律依最新狀態更新（例如離線時停用送出；畫面重建時沿用的元件也要更新）
    for (const card of cards.values()) card.render();
    // 新送出入口的停用狀態即時更新（送出中、準備中、登出中；REV-040-R2）
    if (st.phase === Phase.READY) pages.syncSubmit(main);
  }

  // ───────────── 事件 ─────────────
  session.subscribe(() => render());
  win.addEventListener('hashchange', () => {
    ui.route = parseRoute(win.location.hash);
    render();
  });
  win.addEventListener('offline', () => { ui.offline = true; ui.recovered = false; session.setOnline(false); render(); });
  win.addEventListener('online', () => { ui.offline = false; ui.recovered = true; session.setOnline(true); render(); });
  win.addEventListener('beforeunload', (e) => {
    if (session.hasPendingWork()) { e.preventDefault(); e.returnValue = ''; }
  });

  ui.opPhase = new Map();
  pages = createPages({
    session, win, ui, today, ...(holidays ? { holidays } : {}),
    shell: { heading, operationsArea, failureText, viewInaccessible, render: () => render(), confirm: confirmDialog },
  });
  render();
  return { render, ui };
}
