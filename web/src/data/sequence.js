// 依序送出多個受控寫入（HANDOFF §4.1 REV-010 名冊分批、REV-012 多格課表）。
// 不依賴 Firebase SDK：送出、查詢與凍結由呼叫者注入。
//
// - 每一步的命令只凍結一次（第一次送出前），之後重送與續傳沿用。
// - 逐步記錄狀態：pending／completed／conflict／forbidden／mismatch／error／unknown／unknown_forbidden。
// - 結果不明的步驟：續傳時先查詢收據；查不到才以同一命令重新送出（受控寫入先讀收據，不會重複修改）。
// - stopOnFailure：名冊必須停在第一個未完成的批次（版本串接）；課表格子彼此獨立可繼續。
import { SubmitStatus } from './errors.js';

export const StepStatus = Object.freeze({ PENDING: 'pending', ...SubmitStatus });
const UNRESOLVED = new Set([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN]);

/**
 * @param {{ key: string, command?: object }[]} steps
 * @param {{
 *   freeze?: (step, ctx) => Promise<{ command?: object, status?: string, code?: string }>,
 *   submit: (cmd, opts) => Promise<object>,
 *   query: (cmd) => Promise<object>,
 *   stopOnFailure: boolean,
 * }} io
 */
export function createSequence(steps, { freeze, submit, query, stopOnFailure }) {
  const state = steps.map((s) => ({ key: s.key, command: s.command ?? null, status: StepStatus.PENDING, everUnknown: false, result: null, meta: s.meta ?? null }));
  let running = null;

  const snapshot = () => Object.freeze(state.map((s) => Object.freeze({ ...s })));

  async function runStep(s, index) {
    if (s.status === StepStatus.COMPLETED) return true;
    if ([SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.MISMATCH, SubmitStatus.ERROR].includes(s.status)) return false;

    let result;
    if (UNRESOLVED.has(s.status)) {
      result = await query(s.command);
      if (result.status !== SubmitStatus.COMPLETED && result.status !== SubmitStatus.MISMATCH) {
        result = await submit(s.command, { afterUnknown: true });
      }
    } else {
      if (!s.command) {
        const frozen = await freeze(state[index], { completed: state.filter((x) => x.status === StepStatus.COMPLETED) });
        if (!frozen.command) {
          s.status = frozen.status ?? SubmitStatus.CONFLICT;
          s.result = { status: s.status, code: frozen.code };
          return false;
        }
        s.command = frozen.command;
      }
      result = await submit(s.command, { afterUnknown: s.everUnknown });
    }
    s.result = result;
    s.status = result.status;
    if (UNRESOLVED.has(result.status)) s.everUnknown = true;
    return result.status === SubmitStatus.COMPLETED;
  }

  async function runAll() {
    for (let i = 0; i < state.length; i++) {
      const ok = await runStep(state[i], i);
      if (!ok && stopOnFailure) break;
    }
    return summarize();
  }

  function summarize() {
    const s = snapshot();
    const count = (st) => s.filter((x) => x.status === st).length;
    return Object.freeze({
      steps: s,
      total: s.length,
      completed: count(StepStatus.COMPLETED),
      pending: count(StepStatus.PENDING),
      unresolved: s.filter((x) => UNRESOLVED.has(x.status)).length,
      failed: s.filter((x) => [SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.MISMATCH, SubmitStatus.ERROR].includes(x.status)).length,
      done: s.every((x) => x.status === StepStatus.COMPLETED),
    });
  }

  return {
    /** 執行或續傳；執行中再呼叫只沿用同一個 promise */
    run() {
      if (!running) running = runAll().finally(() => { running = null; });
      return running;
    },
    getState: summarize,
  };
}
