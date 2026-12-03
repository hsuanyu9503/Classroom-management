// 測試用：依計畫的 pending 逐列做決定，每一個決定綁定當下的候選人（PR #15 REV-045-R2 之後，決定必須以 bindDecision 綁定）。
import { bindDecision, planRosterImport } from '../../../web/src/data/roster.js';

/** @returns {Record<number, { choice, sig }>} input：planRosterImport 的輸入（不含 decisions）；choices：{ index: 'same'|'different' } */
export function decisionsFor(input, choices) {
  let decisions = {};
  for (let guard = 0; guard < 50; guard++) {
    const p = planRosterImport({ ...input, decisions });
    const next = p.pending.find((x) => choices[x.index]);
    if (!next) return decisions;
    decisions = { ...decisions, [next.index]: bindDecision(next, choices[next.index]) };
  }
  throw new Error('decisionsFor 沒有收斂');
}
