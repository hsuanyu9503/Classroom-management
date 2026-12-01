// 資料層的錯誤與送出狀態（docs/SPEC.md §4.3、docs/ARCHITECTURE.md §6「錯誤對應」）。
// 不依賴 Firebase SDK：只讀錯誤的 `code`。

/** 送出結果的狀態（對應 SPEC §4.3 的畫面狀態） */
export const SubmitStatus = Object.freeze({
  COMPLETED: 'completed', // 已完成（含重送後確認）
  CONFLICT: 'conflict', // 衝突：確定未寫入；重新讀取後由使用者建立新操作
  MISMATCH: 'mismatch', // OPERATION_REUSE_MISMATCH：前端缺陷；保留原操作，不自動重試
  FORBIDDEN: 'forbidden', // 第一次送出就未獲允許：確定未寫入
  UNKNOWN: 'unknown', // 結果尚未確認
  UNKNOWN_FORBIDDEN: 'unknown_forbidden', // 結果不明之後重送或查詢被拒：仍未確認，目前無法存取
  ERROR: 'error', // 請求在送出前就被拒（例如參數錯誤）：確定未寫入，屬於前端缺陷
});

/** 資料層自己丟出的錯誤碼 */
export const DataErrorCode = Object.freeze({
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  OPERATION_REUSE_MISMATCH: 'OPERATION_REUSE_MISMATCH',
  ALREADY_BOOTSTRAPPED: 'ALREADY_BOOTSTRAPPED',
  INVALID_COMMAND: 'INVALID_COMMAND',
  STALE_READ: 'STALE_READ', // 讀到快取或本機待寫入，不能作為確認依據（REV-014）
});

export class DataError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'DataError';
    this.code = code;
    this.details = details;
  }
}

// 回應可能在交易完成之後才遺失的錯誤：一律視為「結果尚未確認」（SPEC §4.3 前提）
const UNKNOWN_CODES = new Set([
  'unavailable',
  'deadline-exceeded',
  'aborted',
  'cancelled',
  'internal',
  'unknown',
  'data-loss',
  'resource-exhausted',
  DataErrorCode.STALE_READ,
]);

const DENIED_CODES = new Set(['permission-denied', 'unauthenticated']);

/**
 * 把送出或查詢時的錯誤轉成送出狀態。
 * @param {unknown} err
 * @param {{ afterUnknown?: boolean }} [options] afterUnknown：這個操作先前已經「結果尚未確認」
 * @returns {{ status: string, quota: boolean, code: string }}
 */
export function classifyError(err, { afterUnknown = false } = {}) {
  const code = typeof err?.code === 'string' ? err.code : 'unknown';
  if (code === DataErrorCode.VERSION_CONFLICT || code === DataErrorCode.ALREADY_BOOTSTRAPPED) {
    return { status: SubmitStatus.CONFLICT, quota: false, code };
  }
  if (code === DataErrorCode.OPERATION_REUSE_MISMATCH) {
    return { status: SubmitStatus.MISMATCH, quota: false, code };
  }
  if (DENIED_CODES.has(code)) {
    return { status: afterUnknown ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.FORBIDDEN, quota: false, code };
  }
  if (UNKNOWN_CODES.has(code)) {
    return { status: SubmitStatus.UNKNOWN, quota: code === 'resource-exhausted', code };
  }
  if (code === 'invalid-argument' || code === DataErrorCode.INVALID_COMMAND) {
    // 結果不明之後就不能斷定「未寫入」
    return { status: afterUnknown ? SubmitStatus.UNKNOWN : SubmitStatus.ERROR, quota: false, code };
  }
  // 其他未知錯誤（包括沒有 code 的網路錯誤）：不能斷定未寫入
  return { status: SubmitStatus.UNKNOWN, quota: false, code };
}
