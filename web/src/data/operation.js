// 單一凍結操作的狀態（docs/SPEC.md §4.3）。不依賴 Firebase SDK：送出與查詢由呼叫者注入。
//
// - 送出中再按只沿用同一個 promise（連按兩次只送一次；SPEC §5 第 9 項）。
//   先取得執行鎖、再通知 listener（REV-016）：listener 同步重入 send／query 也只沿用同一個 promise。
// - submit／query 同步丟出或 Promise rejection：轉成送出狀態，不中斷（REV-016）。
// - listener 丟出例外：不影響狀態與其他 listener（REV-016）。
// - 已完成、衝突、未獲允許、ERROR：不再送出（衝突與未獲允許需要使用者建立**新**操作）。
// - MISMATCH：不再送出，但**原操作必須保留**，需要明確處理後才能清除（SPEC §4.3：顯示錯誤、保留原操作）。
// - 結果尚未確認（含目前無法存取）：可以「查詢結果」或「重新送出同一操作」；絕不產生新的 operationId。
import { SubmitStatus, classifyError } from './errors.js';
import { immutableCopy } from './values.js';

const FINAL = new Set([SubmitStatus.COMPLETED, SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.MISMATCH, SubmitStatus.ERROR]);
const UNRESOLVED = new Set([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN]);
// 需要使用者明確處理、不能自動丟棄的狀態
const NEEDS_ATTENTION = new Set([...UNRESOLVED, SubmitStatus.MISMATCH]);

export const OperationPhase = Object.freeze({ READY: 'ready', SENDING: 'sending', QUERYING: 'querying' });

/**
 * @param {object} cmd 凍結的命令
 * @param {{ submit: (cmd, opts) => Promise<object>, query: (cmd) => Promise<object>, onListenerError?: (err) => void }} io
 */
export function createOperation(cmd, { submit, query, onListenerError = () => {} }) {
  const command = immutableCopy(cmd);
  let state = immutableCopy({ phase: OperationPhase.READY, status: null, quota: false, receipt: null, everUnknown: false, last: null });
  let inFlight = null;
  const listeners = new Set();

  const set = (patch) => {
    state = immutableCopy({ ...state, ...patch });
    for (const fn of [...listeners]) {
      try {
        fn(state);
      } catch (err) {
        try { onListenerError(err); } catch { /* 忽略 */ }
      }
    }
  };

  const absorb = (result) => {
    const everUnknown = state.everUnknown || UNRESOLVED.has(result.status);
    set({
      phase: OperationPhase.READY,
      status: result.status,
      quota: !!result.quota,
      receipt: result.status === SubmitStatus.COMPLETED ? result.receipt ?? null : state.receipt,
      everUnknown,
      last: result,
    });
    return state;
  };

  // 先建立 inFlight（執行鎖，涵蓋整個流程到狀態更新），再非同步地通知與執行 I/O。
  // 同一個操作的所有呼叫者（包括 listener 重入）都拿到同一個 promise，結果都是更新後的狀態。
  function lock(phase, io, finish) {
    inFlight = (async () => {
      await null; // 讓 inFlight 先被指定，之後的重入都會拿到同一個 promise
      set({ phase });
      let result;
      try {
        result = await io();
      } catch (err) {
        result = classifyError(err, { afterUnknown: state.everUnknown || phase === OperationPhase.QUERYING });
        // query 丟出例外不是「伺服器確認不存在」（REV-018-R2）
        if (phase === OperationPhase.QUERYING) result = { ...result, code: 'query-failed', cause: result.code };
      }
      return finish(result);
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  return {
    command,
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** 已不能再送出（完成、衝突、未獲允許、MISMATCH、ERROR） */
    isResolved: () => FINAL.has(state.status),
    /** 需要使用者明確處理（結果尚未確認、目前無法存取、MISMATCH） */
    needsAttention: () => NEEDS_ATTENTION.has(state.status),
    /** 送出或重新送出同一操作 */
    send() {
      if (inFlight) return inFlight;
      if (!(state.status === null || UNRESOLVED.has(state.status))) return Promise.resolve(state);
      const afterUnknown = state.everUnknown;
      return lock(OperationPhase.SENDING, () => submit(command, { afterUnknown }), absorb);
    },
    /** 查詢結果：只在結果尚未確認時有意義 */
    query() {
      if (inFlight) return inFlight;
      if (!UNRESOLVED.has(state.status)) return Promise.resolve(state);
      return lock(OperationPhase.QUERYING, () => query(command), (r) => {
        if (r.status === SubmitStatus.COMPLETED || r.status === SubmitStatus.MISMATCH) return absorb(r);
        // 查不到或查詢失敗：仍是尚未確認（被拒時為「目前無法存取」）
        return absorb({ ...r, status: r.status === SubmitStatus.UNKNOWN_FORBIDDEN ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN });
      });
    },
  };
}

/**
 * 同一時間只能有一個未解決的操作（SPEC §4.3 第 2 點）。
 * 目前的操作送出中、結果尚未確認或 MISMATCH 時，不能開始另一個操作，也不能直接清除。
 */
export function createOperationSlot() {
  let current = null;
  const blocked = (op) => {
    const s = op.getState();
    return s.phase !== OperationPhase.READY || s.status === null || op.needsAttention();
  };
  return {
    get current() { return current; },
    start(op) {
      if (current && blocked(current)) {
        throw new Error('目前的操作尚未完成、結果尚未確認或需要處理，不能開始新的操作');
      }
      current = op;
      return op;
    },
    /**
     * 清除目前的操作。
     * - 已完成、衝突、未獲允許、ERROR：可以清除。
     * - MISMATCH：需要 acknowledgeMismatch（使用者已看過錯誤）。
     * - 結果尚未確認或送出中：需要 force（只用於登出或換帳號，由 M3 處理；SPEC §4.2 第 5 點）。
     */
    clear({ acknowledgeMismatch = false, force = false } = {}) {
      if (!current || force) { current = null; return; }
      const s = current.getState();
      if (s.status === SubmitStatus.MISMATCH && s.phase === OperationPhase.READY) {
        if (!acknowledgeMismatch) throw new Error('MISMATCH 的操作需要明確處理後才能清除');
        current = null;
        return;
      }
      if (blocked(current)) throw new Error('操作尚未解決');
      current = null;
    },
  };
}
