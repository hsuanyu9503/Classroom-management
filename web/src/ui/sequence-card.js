// 多步受控寫入（序列）的結果（HANDOFF §4.1 REV-012；SPEC §4.3；PR #12 REV-036）：逐步顯示狀態，不得整體顯示成功。
//
// 動作（依步驟狀態；已完成、衝突、未獲允許、不一致、錯誤的步驟一律不重送）：
//   - 有「尚未確認」的步驟：查詢並續傳（先以原 operationId 查收據，查到即完成；確認不存在才自動重送）、
//     重新送出未確認的項目（使用者明確要求，同一個 operationId）；
//   - 有「尚未確認、目前無法存取」的步驟：重新登入（保留原操作與提交歷史）；同一個帳號重新登入恢復後才可查詢；
//   - 有衝突或未獲允許：重新讀取；
//   - 有不一致（MISMATCH）：不提供重試，請重新整理頁面（網站錯誤）；
//   - 沒有未解決的步驟：關閉。
// 寫入結果（每一步）與重新讀取的結果（畫面上的資料）分開顯示。
import { h, replaceChildren } from './dom.js';
import { SubmitStatus } from '../data/errors.js';
import { QUOTA_MESSAGE } from './result-model.js';

const STEP = {
  pending: '… 等待送出',
  not_sent: '尚未送出',
  completed: '✓ 完成',
  conflict: '! 衝突（內容已不是最新，沒有寫入）',
  forbidden: '× 未獲允許（沒有寫入）',
  mismatch: '× 不一致（與先前送出的內容不同，網站錯誤，沒有寫入）',
  error: '× 無法送出（網站錯誤，沒有寫入）',
  unknown: '? 尚未確認',
  unknown_forbidden: '? 尚未確認（目前無法存取）',
  cancelled: '未送出（已結束這次匯入，沒有寫入）',
};
// 送出前檢查的原因（M5 名冊；PR #15 REV-045、REV-050）。只列名冊的檢查碼，其他命令的步驟文字不變
const CODE_TEXT = {
  SEAT_TAKEN: '座號已被其他學生使用',
  NUMBER_TAKEN: '學號已屬於其他學生',
  NUMBER_AMBIGUOUS: '學號在現有資料中屬於多位學生，無法判斷',
  IDENTITY_CHANGED: '名冊已變更：出現新的同名學生或候選學生有變動，需要重新預覽並確認',
};
const TONE = { completed: 'done', cancelled: 'conflict', conflict: 'conflict', forbidden: 'denied', mismatch: 'denied', error: 'denied', unknown: 'unknown', unknown_forbidden: 'unknown' };
const REREAD = {
  loading: '正在重新讀取最新內容…',
  ok: '已重新讀取最新內容，畫面是目前伺服器上的資料。',
  failed: '無法重新讀取最新內容，畫面可能不是最新的。',
  // REV-036-R2-C、R3-C：還有這個操作實際修改的資料沒有重新讀到
  elsewhere: '目前畫面不是這個操作修改的頁面，還沒有重新讀取修改的資料；請到修改的頁面查看最新內容。',
};

/** 卡片的內容（純函式，單元測試用） */
/**
 * 動作矩陣（PR #12 REV-036-R2-B）。「未解決」＝尚未確認、尚未送出或等待送出的步驟。
 *
 * | 步驟狀態的組合                                       | 動作                                             |
 * |------------------------------------------------------|--------------------------------------------------|
 * | 送出中                                               | （無）                                           |
 * | 有 UNKNOWN_FORBIDDEN，尚未以同一個帳號恢復（不論其他）| 重新登入                                         |
 * | 有 UNKNOWN_FORBIDDEN，已恢復                          | 查詢並續傳、重新登入（＋重新讀取，有衝突／未獲允許時）|
 * | 有其他未解決的步驟（含混合 MISMATCH、ERROR、CONFLICT）| 查詢並續傳、重新送出未確認的項目（有 UNKNOWN 時）（＋重新讀取）|
 * | 沒有未解決的步驟，有 MISMATCH                         | （無重試、無關閉，請重新整理頁面）（＋重新讀取）  |
 * | 沒有未解決的步驟，沒有 MISMATCH                       | 關閉（＋重新讀取）                               |
 *
 * 可以結束的序列（abandonable，只有名冊的保守停止；PR #15 REV-046）另外：
 * | 沒有結果不明的步驟、有等待送出／尚未送出的步驟         | ＋結束這次匯入；已有失敗的步驟時不顯示「查詢並續傳」（依序停止，續傳不會送出）|
 * M4 的序列（課表、國定假日）不是 abandonable，動作不變。
 *
 * 實際 I/O 由 M2 sequence.js 決定：已完成、衝突、未獲允許、不一致、錯誤的步驟一律跳過（不重送）；
 * 「查詢並續傳」對尚未確認的步驟先以原 operationId 查詢收據。
 */
export function sequenceModel(s, { label, restored = false, reread = null, rereadPending = 0, rereadTotal = 0, abandonable = false }) {
  const snap = s.snapshot;
  const sending = s.phase !== 'ready';
  const has = (st) => snap.steps.some((x) => x.status === st);
  const lockedOut = has(SubmitStatus.UNKNOWN_FORBIDDEN);
  const open = snap.unresolved + snap.pending + snap.notSent;
  const title = sending ? `正在送出：${label}（${snap.completed}／${snap.total} 完成）`
    : s.status === SubmitStatus.COMPLETED ? `${label}：全部完成`
      : `${label}：${snap.completed}／${snap.total} 完成，其餘見下方`;
  const actions = [];
  if (!sending) {
    if (lockedOut && !restored) actions.push(['reauth', '重新登入']); // 既有 P4 契約：只有重新登入
    else {
      // 名冊依序停止：前面有失敗的步驟時，續傳不會送出任何批次，所以不提供（REV-046）
      const halted = abandonable && snap.failed > 0 && snap.unresolved === 0;
      if (open > 0) {
        if (!halted) actions.push(['resume', '查詢並續傳']);
        if (snap.unresolved > 0 && !lockedOut) actions.push(['resend-unconfirmed', '重新送出未確認的項目']);
        if (lockedOut) actions.push(['reauth', '重新登入']);
      }
      if (abandonable && snap.unresolved === 0 && snap.pending + snap.notSent > 0) actions.push(['abandon', '結束這次匯入']);
      if (open === 0 && !has(SubmitStatus.MISMATCH)) actions.push(['close', '關閉']);
      if (has(SubmitStatus.CONFLICT) || has(SubmitStatus.FORBIDDEN)) actions.push(['reread', '重新讀取']);
    }
  }
  const body = [];
  if (s.quota) body.push(QUOTA_MESSAGE);
  if (lockedOut && !restored) body.push('有項目的結果尚未確認，而且目前無法存取。請以同一個帳號重新登入；原本的操作與送出紀錄會保留，登入後可以查詢結果。');
  else if (snap.unresolved > 0) body.push('「尚未確認」的項目可能已完成，也可能沒有。請先「查詢並續傳」；查不到時才會重新送出同一操作，不會重複修改。');
  if (snap.failed > 0) body.push('衝突、未獲允許、不一致或錯誤的項目沒有寫入，也不會重送。衝突時請按「重新讀取」看最新內容，再決定是否重新修改。');
  if (!sending && abandonable && snap.pending + snap.notSent > 0) {
    body.push(snap.unresolved > 0
      ? '名冊依序送出：後面的批次要等「尚未確認」的批次查詢到結果後才會送出。'
      : '名冊依序送出：後面的批次已暫停，沒有送出。可以按「結束這次匯入」，再以最新名冊重新匯入剩下的學生；已完成的學生與收據會保留，不會重建。');
  }
  if (snap.cancelled > 0) body.push('這次匯入已結束：未送出的批次沒有寫入。請重新匯入剩下的學生，已完成的學生會顯示為已在名冊。');
  if (has(SubmitStatus.MISMATCH)) {
    body.push(open > 0
      ? '「不一致」是網站的錯誤：不一致的項目不會重送，也不會自動重試；其他尚未確認的項目仍可「查詢並續傳」。處理完後請重新整理頁面；如果持續發生，請聯絡管理者。'
      : '「不一致」是網站的錯誤：不一致的項目不會重送，也不會自動重試。請重新整理頁面後再操作；如果持續發生，請聯絡管理者。');
  }
  const steps = snap.steps.map((x) => {
    const v = x.status === SubmitStatus.COMPLETED ? x.result?.receipt?.currentVersion : null;
    return {
      key: x.key,
      status: x.status,
      text: `${x.meta?.label ?? x.key}：${STEP[x.status] ?? x.status}${v ? `（版本 ${v}）` : ''}${CODE_TEXT[x.code] ? `：${CODE_TEXT[x.code]}` : ''}`,
      small: x.command?.operationId && (x.status === SubmitStatus.COMPLETED || x.status === SubmitStatus.UNKNOWN || x.status === SubmitStatus.UNKNOWN_FORBIDDEN || x.status === SubmitStatus.MISMATCH)
        ? `${x.status === SubmitStatus.COMPLETED ? '收據' : '操作編號'}：${x.command.operationId}` : null,
    };
  });
  // 重新讀取的結果只在寫入有任何完成時顯示（與寫入結果分開）
  let rereadText = !sending && snap.completed > 0 && reread ? REREAD[reread] ?? null : null;
  // 序列跨多個目標（例如多個月份）：只讀到一部分時說明還有幾處沒有讀到（REV-036-R3-C2）
  if (rereadText && reread === 'elsewhere' && rereadTotal > 1) rereadText += `（共 ${rereadTotal} 處，還有 ${rereadPending} 處尚未重新讀取）`;
  return {
    sending,
    tone: sending ? 'sending' : TONE[s.status] ?? 'unknown',
    badge: sending ? '… 送出中' : s.status === SubmitStatus.COMPLETED ? '✓ 完成' : '? 部分完成',
    status: sending ? 'sending' : s.status,
    title, body, steps, actions, rereadText,
  };
}

export function createSequenceCard(entry, { offline, onAction, reread = () => null }) {
  const root = h('section', { className: 'result-card', 'aria-live': 'polite', 'aria-labelledby': `seq-title-${entry.id}`, tabindex: '-1', dataset: { operationId: entry.id, kind: 'sequence' } });
  let lastKey = null;
  let lastPhase = null;
  function render() {
    // reread()：{ state, pending, total, href }（pages.reread；由命令的實際目標判斷）
    const info = reread() ?? {};
    const r = typeof info === 'string' ? { state: info } : info;
    const m = sequenceModel(entry.op.getState(), { label: entry.label, restored: entry.restored, reread: r.state ?? null, rereadPending: r.pending ?? 0, rereadTotal: r.total ?? 0, abandonable: !!entry.abandonable });
    const back = m.rereadText && r.state === 'elsewhere' && r.href
      ? { href: r.href, text: r.pending < r.total ? '前往尚未重新讀取的頁面' : '回到原頁面' } : null;
    const key = JSON.stringify({ ...m, off: offline(), back });
    if (key === lastKey) return;
    lastKey = key;
    const focusedAction = root.contains(document.activeElement) ? document.activeElement?.dataset?.action : null;
    root.dataset.tone = m.tone;
    root.dataset.status = m.status;
    replaceChildren(root,
      h('p', { className: 'result-badge' }, m.badge),
      h('h2', { className: 'result-title', id: `seq-title-${entry.id}` }, m.title),
      ...m.body.map((t) => h('p', { className: 'result-body' }, t)),
      h('h3', { className: 'result-subtitle' }, '寫入結果'),
      h('ol', { className: 'step-list' }, ...m.steps.map((x) => h('li', { dataset: { step: x.key, status: x.status }, className: `step step-${TONE[x.status] ?? 'sending'}` },
        x.text, x.small ? h('small', { className: 'result-small' }, ` ${x.small}`) : null))),
      m.rereadText ? h('p', { className: 'result-body', 'data-testid': 'seq-reread' }, `畫面資料：${m.rereadText}`,
        back ? [' ', h('a', { href: back.href }, back.text)] : null) : null,
      m.actions.length ? h('div', { className: 'actions' }, ...m.actions.map(([id, label]) => h('button', {
        type: 'button', className: id === 'resume' || id === 'reauth' ? 'btn btn-primary' : 'btn', dataset: { action: id },
        disabled: offline() && id !== 'close' && id !== 'reauth', onClick: () => onAction(id, entry),
      }, label))) : null);
    if (focusedAction) (root.querySelector(`[data-action="${focusedAction}"]:not([disabled])`) ?? root).focus();
    else if (lastPhase === 'sending' && !m.sending && root.isConnected) { root.focus({ preventScroll: true }); root.scrollIntoView({ block: 'nearest' }); }
    lastPhase = m.sending ? 'sending' : 'ready';
  }
  const off = entry.op.subscribe(() => render());
  render();
  return { el: root, render, destroy: off };
}
