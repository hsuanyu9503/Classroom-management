// 依序送出多個受控寫入（HANDOFF §4.1 REV-010 名冊分批、REV-012 多格課表）。
// 不依賴 Firebase SDK：送出、查詢與凍結由呼叫者注入。
//
// - 每一步的命令只凍結一次（第一次送出前），之後重送與續傳沿用；命令與狀態都是隔離、深度凍結的副本（REV-015）。
// - run() 永遠不丟出例外：每一步記錄階段（stage：freeze／submit／query）、狀態、錯誤碼與 quota（REV-017）。
//   - 凍結前讀取失敗（斷線、權限不足、額度不足）：該步「尚未送出」（not_sent），沒有命令、不查詢收據；再次執行時重新凍結。
//   - 凍結時判定衝突（例如座號被占用）：該步衝突，不送出。
// - 結果不明的步驟續傳時先查詢收據（REV-018）：
//   - 相同收據＝完成；不同收據＝MISMATCH；
//   - 伺服器確認不存在（code 'not-found'）＝以同一命令自動重送；
//   - 查詢失敗或被拒＝保留「結果尚未確認」／「目前無法存取」，**不自動重送**；
//   - 使用者明確要求時（run({ resendUnconfirmed: true })）才以同一命令重送。
// - stopOnFailure：名冊必須停在第一個未完成的步驟（版本串接）；課表格子彼此獨立可繼續。
// - abandon()（PR #15 REV-046，名冊的保守停止）：使用者明確結束時，把**從未凍結**的步驟（等待送出、尚未送出）標為
//   已結束（cancelled），不送出；有結果不明的步驟、執行中、或步驟已有凍結的命令時拒絕（不刪除、不假裝完成）。
import { SubmitStatus, classifyError } from './errors.js';
import { immutableCopy } from './values.js';

export const StepStatus = Object.freeze({ PENDING: 'pending', NOT_SENT: 'not_sent', CANCELLED: 'cancelled', ...SubmitStatus });
const UNRESOLVED = new Set([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN]);
const FAILED = new Set([SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.MISMATCH, SubmitStatus.ERROR]);

/**
 * @param {{ key: string, command?: object, meta?: object }[]} steps
 * @param {{
 *   freeze?: (step, ctx) => Promise<{ command?: object, status?: string, code?: string }>,
 *   submit: (cmd, opts) => Promise<object>,
 *   query: (cmd) => Promise<object>,
 *   stopOnFailure: boolean,
 * }} io
 */
export function createSequence(steps, { freeze, submit, query, stopOnFailure }) {
  const state = steps.map((s) => ({
    key: s.key,
    meta: s.meta ? immutableCopy(s.meta) : null,
    command: s.command ? immutableCopy(s.command) : null,
    status: StepStatus.PENDING,
    stage: null,
    code: null,
    quota: false,
    everUnknown: false,
    result: null,
  }));
  let running = null;

  const record = (s, stage, result) => {
    s.stage = stage;
    s.status = result.status;
    s.code = result.code ?? null;
    s.quota = !!result.quota;
    s.result = immutableCopy(result);
    if (UNRESOLVED.has(result.status)) s.everUnknown = true;
  };

  // 注入的 I/O 丟出例外時轉成送出狀態，不讓 run() 丟出
  const safely = async (fn, afterUnknown) => {
    try {
      return await fn();
    } catch (err) {
      return classifyError(err, { afterUnknown });
    }
  };

  async function freezeStep(s) {
    let frozen;
    try {
      frozen = await freeze(immutableCopy({ key: s.key, meta: s.meta }), { completed: snapshot().steps.filter((x) => x.status === StepStatus.COMPLETED) });
    } catch (err) {
      const c = classifyError(err);
      record(s, 'freeze', { status: StepStatus.NOT_SENT, code: c.code, quota: c.quota });
      return false;
    }
    if (!frozen || !frozen.command) {
      record(s, 'freeze', { status: frozen?.status ?? SubmitStatus.CONFLICT, code: frozen?.code ?? null });
      return false;
    }
    s.command = immutableCopy(frozen.command);
    return true;
  }

  // query 丟出例外：不論錯誤碼為何，都不是「伺服器確認不存在」（REV-018-R2）
  const safeQuery = async (cmd) => {
    try {
      return await query(cmd);
    } catch (err) {
      const c = classifyError(err, { afterUnknown: true });
      return {
        status: c.status === SubmitStatus.UNKNOWN_FORBIDDEN ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN,
        quota: c.quota, code: 'query-failed', cause: c.code,
      };
    }
  };

  async function runStep(s, { resendUnconfirmed }) {
    if (s.status === StepStatus.COMPLETED) return true;
    if (FAILED.has(s.status) || s.status === StepStatus.CANCELLED) return false;

    if (UNRESOLVED.has(s.status)) {
      const q = await safeQuery(s.command);
      if (q.status === SubmitStatus.COMPLETED || q.status === SubmitStatus.MISMATCH) {
        record(s, 'query', q);
        return q.status === SubmitStatus.COMPLETED;
      }
      const confirmedAbsent = q.code === 'not-found';
      if (!confirmedAbsent && !resendUnconfirmed) {
        // 查詢失敗或被拒：無法確認，保留結果尚未確認，不自動重送
        record(s, 'query', { ...q, status: q.status === SubmitStatus.UNKNOWN_FORBIDDEN ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN });
        return false;
      }
      const r = await safely(() => submit(s.command, { afterUnknown: true }), true);
      record(s, 'submit', r);
      return r.status === SubmitStatus.COMPLETED;
    }

    // PENDING 或 NOT_SENT：尚未送出過
    if (!s.command && !(await freezeStep(s))) return false;
    const r = await safely(() => submit(s.command, { afterUnknown: s.everUnknown }), s.everUnknown);
    record(s, 'submit', r);
    return r.status === SubmitStatus.COMPLETED;
  }

  async function runAll(options) {
    for (const s of state) {
      const ok = await runStep(s, options);
      if (!ok && stopOnFailure) break;
    }
    return snapshot();
  }

  function snapshot() {
    const steps = state.map((s) => ({ ...s }));
    const count = (st) => steps.filter((x) => x.status === st).length;
    return immutableCopy({
      steps,
      total: steps.length,
      completed: count(StepStatus.COMPLETED),
      pending: count(StepStatus.PENDING),
      notSent: count(StepStatus.NOT_SENT),
      cancelled: count(StepStatus.CANCELLED),
      unresolved: steps.filter((x) => UNRESOLVED.has(x.status)).length,
      failed: steps.filter((x) => FAILED.has(x.status)).length,
      done: steps.every((x) => x.status === StepStatus.COMPLETED),
    });
  }

  return {
    /**
     * 執行或續傳；執行中再呼叫只沿用同一個 promise。永遠不丟出例外。
     * @param {{ resendUnconfirmed?: boolean }} [options] resendUnconfirmed：使用者明確要求重新送出同一操作
     */
    run(options = {}) {
      if (!running) {
        const opts = { resendUnconfirmed: options.resendUnconfirmed === true };
        // 先建立執行鎖，再於下一個 microtask 執行（REV-016-R2）：freeze／submit／query 同步重入都拿到同一個 promise
        running = (async () => {
          await null;
          return runAll(opts);
        })().finally(() => { running = null; });
      }
      return running;
    },
    getState: snapshot,
    /**
     * 結束這個序列（REV-046）：還沒凍結的步驟不再送出。只在沒有執行中、沒有結果不明的步驟時允許；
     * 已完成、失敗的步驟與它們的命令、收據保持不變。
     * @returns {boolean} 是否有步驟被結束
     */
    abandon() {
      if (running) return false;
      if (state.some((s) => UNRESOLVED.has(s.status))) return false;
      const open = state.filter((s) => s.status === StepStatus.PENDING || s.status === StepStatus.NOT_SENT);
      if (!open.length || open.some((s) => s.command)) return false;
      for (const s of open) { s.status = StepStatus.CANCELLED; s.stage = 'abandon'; s.code = null; s.quota = false; s.result = null; }
      return true;
    },
  };
}
