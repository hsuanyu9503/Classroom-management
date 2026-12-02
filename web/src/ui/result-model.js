// P4 送出結果元件的內容（SPEC §4.3、DESIGN §4「送出結果」）。純函式：依操作狀態產生標籤、標題、說明與動作。
// 「尚未確認」不得使用「完成」「未修改」字眼，也不得與「已完成」同樣式（DESIGN §4）。
import { OperationPhase } from '../data/operation.js';
import { SubmitStatus } from '../data/errors.js';

export const QUOTA_MESSAGE = '今日免費用量已用完，請於台灣時間下午 4 點後再試';

/**
 * @param {object} s 操作狀態（operation.js getState()）
 * @param {{ label: string, operationId: string, offline?: boolean, reread?: 'loading'|'ok'|'failed'|null, restored?: boolean }} o
 *   label：這個操作的名稱（例如「建立個人空間」）
 *   restored：同一個帳號重新登入後恢復的操作（SPEC §4.3 第 6 點：可以查詢結果）
 *   rereadWhat：完成後重新讀取的對象（例如「帳號資料」；REV-032）
 * @returns {{ tone: string, badge: string, title: string, body: string[], small: string|null,
 *            actions: { id: string, label: string, disabled: boolean }[] }}
 */
export function resultModel(s, { label, operationId, offline = false, reread = null, restored = false, rereadWhat = '最新內容' }) {
  const opNo = `操作編號：${operationId}`;
  if (s.phase === OperationPhase.SENDING || s.phase === OperationPhase.QUERYING || s.status === null) {
    return {
      tone: 'sending',
      badge: '… 送出中',
      title: s.phase === OperationPhase.QUERYING ? '正在查詢結果' : `正在送出：${label}`,
      body: ['請稍候，不要關閉頁面。'],
      small: null,
      actions: [],
    };
  }
  const quota = s.quota ? [QUOTA_MESSAGE] : [];
  switch (s.status) {
    case SubmitStatus.COMPLETED: {
      const version = s.receipt?.currentVersion;
      const after = {
        loading: `正在重新讀取${rereadWhat}…`,
        ok: `已重新讀取${rereadWhat}，畫面是最新的內容。`,
        failed: `${label}已完成，但無法重新讀取${rereadWhat}，畫面可能不是最新內容。`,
        // 還沒有重新讀到這個操作實際修改的資料（REV-036-R2-C、R3-C）：寫入已確認
        elsewhere: `${label}已完成（寫入已確認）。目前畫面不是這個操作修改的頁面，還沒有重新讀取修改的資料；請到修改的頁面查看最新內容。`,
      }[reread] ?? null;
      return {
        tone: 'done',
        badge: '✓ 完成',
        title: version ? `${label}已完成（版本 ${version}）` : `${label}已完成`,
        body: after ? [after] : [],
        small: `收據：${operationId}`,
        actions: [{ id: 'close', label: '關閉', disabled: false }],
      };
    }
    case SubmitStatus.CONFLICT:
      return {
        tone: 'conflict',
        badge: '! 衝突',
        title: '資料已被其他裝置更新',
        body: [`這次的${label}沒有寫入。請按「重新讀取」看最新內容，再決定是否需要重新操作。`],
        small: null,
        actions: [{ id: 'reread', label: '重新讀取', disabled: offline }],
      };
    case SubmitStatus.UNKNOWN:
      return {
        tone: 'unknown',
        badge: '? 尚未確認',
        title: '送出結果尚未確認',
        body: [...quota, '修改可能已完成，也可能沒有。請先「查詢結果」；查不到時可「重新送出同一操作」，不會重複修改。'],
        small: opNo,
        actions: [
          { id: 'query', label: '查詢結果', disabled: offline },
          { id: 'resend', label: '重新送出同一操作', disabled: offline },
        ],
      };
    case SubmitStatus.UNKNOWN_FORBIDDEN:
      if (restored) {
        return {
          tone: 'unknown',
          badge: '? 尚未確認',
          title: '先前的送出結果尚未確認',
          body: [...quota, '你已重新登入同一個帳號。請按「查詢結果」確認先前的送出是否已完成；仍然無法存取時，請聯絡管理者。'],
          small: opNo,
          actions: [
            { id: 'query', label: '查詢結果', disabled: offline },
            { id: 'reauth', label: '重新登入', disabled: false },
          ],
        };
      }
      return {
        tone: 'unknown',
        badge: '? 尚未確認',
        title: '先前的送出結果尚未確認，目前無法存取',
        body: [...quota, '結果仍然不明。請重新登入同一個帳號後再查詢。'],
        small: opNo,
        actions: [{ id: 'reauth', label: '重新登入', disabled: false }],
      };
    case SubmitStatus.FORBIDDEN:
      return {
        tone: 'denied',
        badge: '× 無法存取',
        title: '無法存取',
        body: [`這次${label}未獲允許，沒有修改資料。`],
        small: null,
        actions: [{ id: 'close', label: '關閉', disabled: false }],
      };
    case SubmitStatus.MISMATCH:
      return {
        tone: 'denied',
        badge: '× 錯誤',
        title: '操作內容與先前送出的不一致',
        body: ['這是網站的錯誤，不會自動重試。請重新整理頁面後再操作；如果持續發生，請聯絡管理者。'],
        small: opNo,
        actions: [],
      };
    default:
      return {
        tone: 'denied',
        badge: '× 錯誤',
        title: '無法送出',
        body: [`這次${label}沒有送出（${s.last?.code ?? '未知錯誤'}）。`],
        small: null,
        actions: [{ id: 'close', label: '關閉', disabled: false }],
      };
  }
}
