// 多步受控寫入（序列）的結果（HANDOFF §4.1 REV-012；SPEC §4.3）：逐步顯示狀態，不得整體顯示成功。
// 動作：續傳（未確認的步驟先查詢收據、查到即完成；確認不存在才自動重送）、重新送出未確認的步驟（使用者明確要求）、關閉。
import { h, replaceChildren } from './dom.js';
import { SubmitStatus } from '../data/errors.js';
import { QUOTA_MESSAGE } from './result-model.js';

const STEP = {
  pending: '… 等待送出',
  not_sent: '尚未送出',
  completed: '✓ 完成',
  conflict: '! 衝突（內容已不是最新，沒有寫入）',
  forbidden: '× 未獲允許（沒有寫入）',
  mismatch: '× 錯誤',
  error: '× 錯誤',
  unknown: '? 尚未確認',
  unknown_forbidden: '? 尚未確認（目前無法存取）',
};
const TONE = { completed: 'done', conflict: 'conflict', forbidden: 'denied', mismatch: 'denied', error: 'denied', unknown: 'unknown', unknown_forbidden: 'unknown' };

export function createSequenceCard(entry, { offline, onAction }) {
  const root = h('section', { className: 'result-card', 'aria-live': 'polite', 'aria-labelledby': `seq-title-${entry.id}`, tabindex: '-1', dataset: { operationId: entry.id, kind: 'sequence' } });
  let lastKey = null;
  let lastPhase = null;
  function render() {
    const s = entry.op.getState();
    const snap = s.snapshot;
    const sending = s.phase !== 'ready';
    const done = snap.completed;
    const title = sending ? `正在送出：${entry.label}（${done}／${snap.total} 完成）`
      : s.status === SubmitStatus.COMPLETED ? `${entry.label}：全部完成`
        : `${entry.label}：${done}／${snap.total} 完成，其餘見下方`;
    const tone = sending ? 'sending' : TONE[s.status] ?? 'unknown';
    const actions = [];
    if (!sending && snap.unresolved + snap.pending + snap.notSent > 0) {
      actions.push(['resume', '查詢並續傳']);
      if (snap.unresolved > 0) actions.push(['resend-unconfirmed', '重新送出未確認的項目']);
    }
    if (!sending && snap.unresolved + snap.pending + snap.notSent === 0 && !snap.steps.some((x) => x.status === 'mismatch')) actions.push(['close', '關閉']);
    if (!sending && snap.failed > 0) actions.push(['reread', '重新讀取']);
    const key = JSON.stringify({ title, tone, steps: snap.steps.map((x) => x.status), actions, off: offline(), q: s.quota });
    if (key === lastKey) return;
    lastKey = key;
    const focusedAction = root.contains(document.activeElement) ? document.activeElement?.dataset?.action : null;
    root.dataset.tone = tone;
    root.dataset.status = sending ? 'sending' : s.status;
    replaceChildren(root,
      h('p', { className: 'result-badge' }, sending ? '… 送出中' : s.status === SubmitStatus.COMPLETED ? '✓ 完成' : '? 部分完成'),
      h('h2', { className: 'result-title', id: `seq-title-${entry.id}` }, title),
      s.quota ? h('p', { className: 'result-body' }, QUOTA_MESSAGE) : null,
      snap.unresolved > 0 ? h('p', { className: 'result-body' }, '「尚未確認」的項目可能已完成，也可能沒有。請先「查詢並續傳」；查不到時才會重新送出同一操作，不會重複修改。') : null,
      snap.failed > 0 ? h('p', { className: 'result-body' }, '衝突或未獲允許的項目沒有寫入。請按「重新讀取」看最新內容，再決定是否重新修改。') : null,
      h('ol', { className: 'step-list' }, ...snap.steps.map((x) => h('li', { dataset: { step: x.key, status: x.status }, className: `step step-${TONE[x.status] ?? 'sending'}` },
        `${x.meta?.label ?? x.key}：${STEP[x.status] ?? x.status}`))),
      actions.length ? h('div', { className: 'actions' }, ...actions.map(([id, label]) => h('button', {
        type: 'button', className: id === 'resume' ? 'btn btn-primary' : 'btn', dataset: { action: id },
        disabled: offline() && id !== 'close', onClick: () => onAction(id, entry),
      }, label))) : null);
    if (focusedAction) (root.querySelector(`[data-action="${focusedAction}"]:not([disabled])`) ?? root).focus();
    else if (lastPhase === 'sending' && !sending && root.isConnected) { root.focus({ preventScroll: true }); root.scrollIntoView({ block: 'nearest' }); }
    lastPhase = sending ? 'sending' : 'ready';
  }
  const off = entry.op.subscribe(() => render());
  render();
  return { el: root, render, destroy: off };
}
