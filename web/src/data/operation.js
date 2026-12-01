// 單一凍結操作的狀態（docs/SPEC.md §4.3）。不依賴 Firebase SDK：送出與查詢由呼叫者注入。
//
// - 送出中再按只沿用同一個 promise（連按兩次只送一次；SPEC §5 第 9 項）。
// - 已完成、衝突、未獲允許、MISMATCH、ERROR：不再送出（衝突與未獲允許需要使用者建立**新**操作；MISMATCH 不自動重試）。
// - 結果尚未確認（含目前無法存取）：可以「查詢結果」或「重新送出同一操作」；絕不產生新的 operationId。
import { SubmitStatus } from './errors.js';

const FINAL = new Set([SubmitStatus.COMPLETED, SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.MISMATCH, SubmitStatus.ERROR]);
const UNRESOLVED = new Set([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN]);

export const OperationPhase = Object.freeze({ READY: 'ready', SENDING: 'sending', QUERYING: 'querying' });

/**
 * @param {object} cmd 凍結的命令
 * @param {{ submit: (cmd, opts) => Promise<object>, query: (cmd) => Promise<object> }} io
 */
export function createOperation(cmd, { submit, query }) {
  let state = Object.freeze({ phase: OperationPhase.READY, status: null, quota: false, receipt: null, everUnknown: false, last: null });
  let inFlight = null;
  const listeners = new Set();

  const set = (patch) => {
    state = Object.freeze({ ...state, ...patch });
    for (const fn of listeners) fn(state);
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

  function canSend() {
    return state.status === null || UNRESOLVED.has(state.status);
  }

  return {
    command: cmd,
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    isResolved: () => FINAL.has(state.status),
    /** 送出或重新送出同一操作 */
    send() {
      if (inFlight) return inFlight;
      if (!canSend()) return Promise.resolve(state);
      set({ phase: OperationPhase.SENDING });
      inFlight = submit(cmd, { afterUnknown: state.everUnknown })
        .then(absorb)
        .finally(() => { inFlight = null; });
      return inFlight;
    },
    /** 查詢結果：只在結果尚未確認時有意義 */
    query() {
      if (inFlight) return inFlight;
      if (!UNRESOLVED.has(state.status)) return Promise.resolve(state);
      set({ phase: OperationPhase.QUERYING });
      inFlight = query(cmd)
        .then((r) => {
          if (r.status === SubmitStatus.COMPLETED || r.status === SubmitStatus.MISMATCH) return absorb(r);
          // 查不到或查詢失敗：仍是尚未確認（被拒時為「目前無法存取」）
          return absorb({ ...r, status: r.status === SubmitStatus.UNKNOWN_FORBIDDEN ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN });
        })
        .finally(() => { inFlight = null; });
      return inFlight;
    },
  };
}

/**
 * 同一時間只能有一個未解決的操作（SPEC §4.3 第 2 點）。
 * 目前的操作送出中或結果尚未確認時，不能開始另一個操作。
 */
export function createOperationSlot() {
  let current = null;
  return {
    get current() { return current; },
    start(op) {
      if (current) {
        const s = current.getState();
        if (s.phase !== OperationPhase.READY || s.status === null || UNRESOLVED.has(s.status)) {
          throw new Error('目前的操作尚未完成或結果尚未確認，不能開始新的操作');
        }
      }
      current = op;
      return op;
    },
    /** 已解決（完成、衝突、未獲允許等）後清除；登出或換帳號時由 M3 清除 */
    clear({ force = false } = {}) {
      if (!force && current && !current.isResolved()) throw new Error('操作尚未解決');
      current = null;
    },
  };
}
