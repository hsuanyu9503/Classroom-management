// 測試注入點（ARCHITECTURE §6 注意事項）。只供單元測試、資料層整合測試與 E2E 測試建置使用；
// 正式網頁不得匯入本檔（scripts/check-bundle.mjs 以下面的標記檢查 dist/）。
export const FAULT_INJECTION_MARKER = '__CM_TEST_FAULT_INJECTION__';

const fault = (code, message) => Object.assign(new Error(`${FAULT_INJECTION_MARKER} ${message}`), { code });

/** 交易已提交，但回應遺失（SPEC §5 第 10 項） */
export function loseResponse({ times = 1 } = {}) {
  let left = times;
  return {
    afterCommit() {
      if (left > 0) {
        left -= 1;
        throw fault('unavailable', '模擬回應遺失');
      }
    },
  };
}

/** 免費額度用完（SPEC §5 第 15 項）：送出前就失敗 */
export function quotaExhausted({ times = 1 } = {}) {
  let left = times;
  return {
    beforeSend() {
      if (left > 0) {
        left -= 1;
        throw fault('resource-exhausted', '模擬免費額度用完');
      }
    },
  };
}

/** 查詢時網路中斷 */
export function queryUnavailable({ times = 1 } = {}) {
  let left = times;
  return {
    beforeQuery() {
      if (left > 0) {
        left -= 1;
        throw fault('unavailable', '模擬查詢失敗');
      }
    },
  };
}

/** 讀取失敗（頁面讀取與帳號確認；例如 resource-exhausted＝E3） */
export function readFault(code, { times = 1 } = {}) {
  let left = times;
  return {
    beforeRead() {
      if (left > 0) {
        left -= 1;
        throw fault(code, `模擬讀取失敗（${code}）`);
      }
    },
  };
}

/** 查詢前暫停，直到 release()（測試「查詢中換帳號」） */
export function holdQuery() {
  let release;
  const gate = new Promise((r) => { release = r; });
  let used = false;
  return {
    release: () => release(),
    beforeQuery() {
      if (used) return undefined;
      used = true;
      return gate;
    },
  };
}

/** 送出前暫停，直到 release()（測試「送出中登出」） */
export function holdSubmit() {
  let release;
  const gate = new Promise((r) => { release = r; });
  let used = false;
  return {
    release: () => release(),
    beforeSend() {
      if (used) return undefined;
      used = true;
      return gate;
    },
  };
}
