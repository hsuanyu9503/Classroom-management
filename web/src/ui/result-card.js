// P4 送出結果元件（SPEC §4.3、DESIGN §4）。結果區 aria-live="polite"；狀態改變時焦點移到結果區並捲到可見。
import { h, replaceChildren } from './dom.js';
import { resultModel } from './result-model.js';

/**
 * @param {{ id: string, label: string, op: object }} entry
 * @param {{ offline: () => boolean, reread: () => (string|null), onAction: (id: string, entry: object) => void }} o
 */
export function createResultCard(entry, { offline, reread, onAction }) {
  const root = h('section', {
    className: 'result-card',
    'aria-live': 'polite',
    'aria-labelledby': `result-title-${entry.id}`,
    tabindex: '-1',
    dataset: { operationId: entry.id },
  });
  let lastKey = null;
  let lastStatus;

  function render() {
    const s = entry.op.getState();
    const m = resultModel(s, { label: entry.label, operationId: entry.id, offline: offline(), reread: reread(), restored: !!entry.restored, rereadWhat: entry.kind === 'bootstrap' ? '帳號資料' : undefined });
    const key = JSON.stringify(m);
    if (key === lastKey) return;
    lastKey = key;
    const focusedAction = root.contains(document.activeElement) ? document.activeElement?.dataset?.action : null;
    root.dataset.tone = m.tone;
    root.dataset.status = s.status ?? 'sending';
    replaceChildren(
      root,
      h('p', { className: 'result-badge' }, m.badge),
      h('h2', { className: 'result-title', id: `result-title-${entry.id}` }, m.title),
      ...m.body.map((t) => h('p', { className: 'result-body' }, t)),
      m.small ? h('p', { className: 'result-small' }, m.small) : null,
      m.actions.length
        ? h('div', { className: 'actions' },
          ...m.actions.map((a) => h('button', {
            type: 'button',
            className: a.id === 'query' || a.id === 'reread' || a.id === 'reauth' ? 'btn btn-primary' : 'btn',
            dataset: { action: a.id },
            disabled: a.disabled,
            onClick: () => onAction(a.id, entry),
          }, a.label)))
        : null,
    );
    const statusChanged = lastStatus !== undefined && lastStatus !== (s.status ?? 'sending');
    lastStatus = s.status ?? 'sending';
    if (focusedAction) {
      const again = root.querySelector(`[data-action="${focusedAction}"]:not([disabled])`);
      (again ?? root).focus({ preventScroll: false });
    } else if (statusChanged && root.isConnected) {
      root.focus({ preventScroll: true });
      root.scrollIntoView({ block: 'nearest' });
    }
  }

  const off = entry.op.subscribe(() => render());
  render();
  return { el: root, render, destroy: off };
}
