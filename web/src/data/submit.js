// 受控寫入的送出與收據查詢（docs/ARCHITECTURE.md §6「網頁端流程」「錯誤對應」「查詢結果」）。
//
// 送出一個凍結命令＝一個 Firestore 交易：
//   1. 讀收據：存在且命令相同 → 已完成（重送不重複）；存在但不同 → OPERATION_REUSE_MISMATCH；不存在 → 繼續
//      例外：workspace.bootstrap 時個人空間還不存在，不能讀收據（D-37），改讀自己的 principal。
//   2. 讀目標（與命令需要的附帶文件）：版本 ≠ expectedVersion → VERSION_CONFLICT
//   3. 寫入樣板的全部文件。交易競爭時 SDK 自動重試，重試會重新執行第 1、2 步。
//
// hooks：測試注入點（ARCHITECTURE §6 注意事項）。正式程式不傳入；注入用的實作只在
// web/src/data/testing/ 中，正式網頁不匯入（scripts/check-bundle.mjs 檢查）。
import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { DataError, DataErrorCode, SubmitStatus, classifyError } from './errors.js';
import { principalPath, receiptPath } from './paths.js';
import { assertSameCommand, buildWrites, compareReceipt } from './template.js';
import { materialize } from './values.js';

const snapData = (snap) => (snap.exists() ? snap.data() : null);

async function runCommandTransaction(db, cmd) {
  return runTransaction(db, async (tx) => {
    // 第 1 步：是否已提交
    if (cmd.commandType === 'workspace.bootstrap') {
      const principal = snapData(await tx.get(doc(db, principalPath(cmd.principalId))));
      if (principal) {
        // 已經有 principal：只有「本操作建立的」才算已完成，以收據判斷（principal 之後可能被管理者更新）。
        // 個人空間不是 ws_{uid}（例如 seed 帳號）時，不可能是本操作建立的。
        if (principal.homeWorkspaceId !== cmd.workspaceId) {
          throw new DataError(DataErrorCode.ALREADY_BOOTSTRAPPED, '這個帳號已經建立個人空間');
        }
        const receipt = snapData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
        if (!receipt) throw new DataError(DataErrorCode.ALREADY_BOOTSTRAPPED, '這個帳號已經建立個人空間');
        assertSameCommand(receipt, cmd);
        return { receipt, replayed: true };
      }
    } else {
      const receipt = snapData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
      if (receipt) {
        assertSameCommand(receipt, cmd);
        return { receipt, replayed: true };
      }
    }

    // 第 2 步：目標與附帶文件，檢查版本
    const before = snapData(await tx.get(doc(db, cmd.targetPath)));
    const reads = {};
    for (const p of cmd.reads) reads[p] = snapData(await tx.get(doc(db, p)));
    const writes = buildWrites(cmd, { before, reads });

    // 第 3 步：寫入
    for (const { path, data } of writes) tx.set(doc(db, path), materialize(data, serverTimestamp));
    const receipt = writes.find((x) => x.path === receiptPath(cmd.workspaceId, cmd.operationId)).data;
    return { receipt: { ...receipt, committedAt: null }, replayed: false };
  });
}

/**
 * 送出凍結命令，回傳送出結果（不丟出例外）。
 * @param {import('firebase/firestore').Firestore} db
 * @param {object} cmd 凍結的命令（commands.js）
 * @param {{ afterUnknown?: boolean, hooks?: { beforeSend?: Function, afterCommit?: Function } }} [options]
 *   afterUnknown：這個操作先前已經「結果尚未確認」（影響 permission-denied 的解讀；SPEC §4.3）
 * @returns {Promise<{ status: string, quota?: boolean, code?: string, receipt?: object, replayed?: boolean, details?: unknown }>}
 */
export async function submitCommand(db, cmd, { afterUnknown = false, hooks = {} } = {}) {
  try {
    if (hooks.beforeSend) await hooks.beforeSend(cmd);
    const result = await runCommandTransaction(db, cmd);
    if (hooks.afterCommit) await hooks.afterCommit(cmd, result);
    return { status: SubmitStatus.COMPLETED, receipt: result.receipt, replayed: result.replayed };
  } catch (err) {
    const c = classifyError(err, { afterUnknown });
    if (c.status === SubmitStatus.FORBIDDEN) {
      const conflict = await deniedBecauseOfNewerVersion(db, cmd);
      if (conflict) return conflict;
    }
    return { ...c, details: err?.details };
  }
}

/**
 * 第一次送出被拒時，確認是否其實是版本衝突（確定未寫入）。
 * Emulator 的交易用鎖：另一個分頁先提交時，本交易以舊內容送出，Rules 以目前狀態評估而拒絕（permission-denied），
 * 正式環境則是 aborted 後由 SDK 重試、在第 2 步得到 VERSION_CONFLICT。
 * 讀得到目標而且版本已經不是 expectedVersion，就回報衝突；讀不到（沒有權限）或版本沒變，維持「未獲允許」。
 */
async function deniedBecauseOfNewerVersion(db, cmd) {
  try {
    const snap = await getDoc(doc(db, cmd.targetPath));
    const currentVersion = snap.exists() ? snap.data().version : 0;
    if (currentVersion !== cmd.expectedVersion) {
      return { status: SubmitStatus.CONFLICT, quota: false, code: DataErrorCode.VERSION_CONFLICT, details: { expectedVersion: cmd.expectedVersion, currentVersion, viaDenied: true } };
    }
  } catch {
    // 讀不到：確實沒有權限
  }
  return null;
}

/**
 * 查詢結果：以原 operationId 讀收據（SPEC §4.3 第 4 點）。
 * 查到且命令相同＝已完成；查到但不同＝MISMATCH；查不到或查詢失敗＝仍是「結果尚未確認」。
 */
export async function queryReceipt(db, cmd, { hooks = {} } = {}) {
  try {
    if (hooks.beforeQuery) await hooks.beforeQuery(cmd);
    const receipt = snapData(await getDoc(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
    if (!receipt) return { status: SubmitStatus.UNKNOWN, quota: false, code: 'not-found' };
    const { same, differences } = compareReceipt(receipt, cmd);
    if (!same) return { status: SubmitStatus.MISMATCH, quota: false, code: DataErrorCode.OPERATION_REUSE_MISMATCH, details: { differences } };
    return { status: SubmitStatus.COMPLETED, receipt, replayed: true };
  } catch (err) {
    // 查詢失敗（含權限被拒）仍是「尚未確認」；被拒時表示「目前無法存取」
    const c = classifyError(err, { afterUnknown: true });
    return { ...c, status: c.status === SubmitStatus.UNKNOWN_FORBIDDEN ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN };
  }
}
