// 受控寫入的送出與收據查詢（docs/ARCHITECTURE.md §6「網頁端流程」「錯誤對應」「查詢結果」、§6.2）。
//
// 送出一個凍結命令＝一個 Firestore 交易：
//   1. 讀收據：存在且命令相同 → 已完成（重送不重複）；存在但不同 → OPERATION_REUSE_MISMATCH；不存在 → 繼續
//      例外：workspace.bootstrap 時個人空間還不存在，不能讀收據（D-37），改讀自己的 principal。
//   2. 讀目標（與命令需要的附帶文件）：版本 ≠ expectedVersion → VERSION_CONFLICT
//   3. 寫入樣板的全部文件。交易競爭時 SDK 自動重試，重試會重新執行第 1、2 步。
//
// 交易外的確認讀取（查詢結果、被拒後確認）一律向伺服器讀取（REV-014）：
//   使用 getDocFromServer，並拒絕 fromCache 或帶本機待寫入的快照；讀取失敗不等於「不存在」。
//
// hooks：測試注入點（ARCHITECTURE §6 注意事項）。正式程式不傳入；注入用的實作只在
// web/src/data/testing/ 中，正式網頁不匯入（scripts/check-bundle.mjs 檢查）。
import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import { DataError, DataErrorCode, SubmitStatus, classifyError } from './errors.js';
import { principalPath, receiptPath } from './paths.js';
import { assertSameCommand, buildWrites, compareReceipt } from './template.js';
import { materialize } from './values.js';

const txData = (snap) => (snap.exists() ? snap.data() : null);

/** 只接受伺服器的最新內容；快取或本機待寫入一律視為讀取失敗 */
export function serverSnapshotData(snap) {
  if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
    throw new DataError(DataErrorCode.STALE_READ, '讀到的不是伺服器的最新內容');
  }
  return snap.exists() ? snap.data() : null;
}

async function readFromServer(db, path) {
  return serverSnapshotData(await getDocFromServer(doc(db, path)));
}

/**
 * 向伺服器確認本操作的收據（REV-019：bootstrap 先讀 principal）。
 * @returns {Promise<{ found: false } | { found: true, receipt: object }>}  讀取失敗時丟出例外（不等於不存在）
 */
async function lookupReceipt(db, cmd) {
  if (cmd.commandType === 'workspace.bootstrap') {
    const principal = await readFromServer(db, principalPath(cmd.principalId));
    // principal 不存在，或個人空間不是 ws_{uid}：本操作確定尚未提交；不讀收據路徑（沒有權限，且會讓 SDK 記住被拒）
    if (!principal || principal.homeWorkspaceId !== cmd.workspaceId) return { found: false };
  }
  const receipt = await readFromServer(db, receiptPath(cmd.workspaceId, cmd.operationId));
  return receipt ? { found: true, receipt } : { found: false };
}

async function runCommandTransaction(db, cmd) {
  return runTransaction(db, async (tx) => {
    // 第 1 步：是否已提交
    if (cmd.commandType === 'workspace.bootstrap') {
      const principal = txData(await tx.get(doc(db, principalPath(cmd.principalId))));
      if (principal) {
        // 已經有 principal：只有「本操作建立的」才算已完成，以收據判斷（principal 之後可能被管理者更新）。
        // 個人空間不是 ws_{uid}（例如 seed 帳號）時，不可能是本操作建立的。
        if (principal.homeWorkspaceId !== cmd.workspaceId) {
          throw new DataError(DataErrorCode.ALREADY_BOOTSTRAPPED, '這個帳號已經建立個人空間');
        }
        const receipt = txData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
        if (!receipt) throw new DataError(DataErrorCode.ALREADY_BOOTSTRAPPED, '這個帳號已經建立個人空間');
        assertSameCommand(receipt, cmd);
        return { receipt, replayed: true };
      }
    } else {
      const receipt = txData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
      if (receipt) {
        assertSameCommand(receipt, cmd);
        return { receipt, replayed: true };
      }
    }

    // 第 2 步：目標與附帶文件，檢查版本
    const before = txData(await tx.get(doc(db, cmd.targetPath)));
    const reads = {};
    for (const p of cmd.reads) reads[p] = txData(await tx.get(doc(db, p)));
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
 * @param {{ afterUnknown?: boolean, hooks?: { beforeSend?: Function, afterCommit?: Function, beforeDeniedCheck?: Function } }} [options]
 *   afterUnknown：這個操作先前已經「結果尚未確認」（影響 permission-denied 的解讀；SPEC §4.3）
 * @returns {Promise<{ status: string, quota?: boolean, code?: string, stage?: string, receipt?: object, replayed?: boolean, details?: unknown }>}
 */
export async function submitCommand(db, cmd, { afterUnknown = false, hooks = {} } = {}) {
  try {
    if (hooks.beforeSend) await hooks.beforeSend(cmd);
    const result = await runCommandTransaction(db, cmd);
    if (hooks.afterCommit) await hooks.afterCommit(cmd, result);
    return { status: SubmitStatus.COMPLETED, stage: 'submit', receipt: result.receipt, replayed: result.replayed };
  } catch (err) {
    const c = classifyError(err, { afterUnknown });
    if (c.status === SubmitStatus.FORBIDDEN) return confirmAfterDenied(db, cmd, c, hooks);
    return { ...c, stage: 'submit', details: err?.details };
  }
}

/**
 * 第一次送出被拒之後的確認（REV-013）。
 * 先以原 operationId 向伺服器查收據：
 *   - 相同收據 → 已完成（例如同一操作的另一次提交先完成）；不同收據 → MISMATCH；
 *   - 伺服器確認不存在 → 本次確定未寫入：目標版本已改變 → 衝突，否則 → 未獲允許；
 *   - 收據讀取被拒 → 這個帳號沒有這個空間的權限（收據只有主人能讀、也只有主人能建立）→ 維持未獲允許；
 *   - 收據讀取因其他原因失敗 → 無法確認 → 結果尚未確認。
 * 不以「版本改變」推定原 operationId 未提交；只在確認收據不存在之後才看版本。
 * Emulator 的交易用鎖：兩個分頁同時送出時，後送出的一方會得到 permission-denied（正式環境為 aborted 後重試）。
 */
async function confirmAfterDenied(db, cmd, denied, hooks) {
  let look;
  try {
    if (hooks.beforeDeniedCheck) await hooks.beforeDeniedCheck(cmd);
    look = await lookupReceipt(db, cmd);
  } catch (err) {
    const c = classifyError(err, { afterUnknown: true });
    if (c.status === SubmitStatus.UNKNOWN_FORBIDDEN) return { ...denied, stage: 'submit' };
    return { status: SubmitStatus.UNKNOWN, quota: c.quota, code: c.code, stage: 'confirm' };
  }
  if (look.found) {
    const { same, differences } = compareReceipt(look.receipt, cmd);
    if (same) return { status: SubmitStatus.COMPLETED, stage: 'confirm', receipt: look.receipt, replayed: true };
    return { status: SubmitStatus.MISMATCH, quota: false, code: DataErrorCode.OPERATION_REUSE_MISMATCH, stage: 'confirm', details: { differences } };
  }
  // 伺服器確認收據不存在：本次確定未寫入。目標版本已改變 → 衝突。
  try {
    const target = await readFromServer(db, cmd.targetPath);
    const currentVersion = target ? target.version : 0;
    if (currentVersion !== cmd.expectedVersion) {
      return {
        status: SubmitStatus.CONFLICT, quota: false, code: DataErrorCode.VERSION_CONFLICT, stage: 'confirm',
        details: { expectedVersion: cmd.expectedVersion, currentVersion },
      };
    }
  } catch {
    // 讀不到目標：仍確定未寫入（收據不存在），維持未獲允許
  }
  return { ...denied, stage: 'submit' };
}

/**
 * 查詢結果：以原 operationId 向伺服器讀收據（SPEC §4.3 第 4 點；REV-014、REV-019）。
 * 查到且命令相同＝已完成；查到但不同＝MISMATCH；
 * 伺服器確認不存在＝仍是「結果尚未確認」（code 'not-found'，可以重送同一操作）；
 * 查詢失敗＝仍是「結果尚未確認」（被拒時為「目前無法存取」），**不等於**不存在。
 */
export async function queryReceipt(db, cmd, { hooks = {} } = {}) {
  try {
    if (hooks.beforeQuery) await hooks.beforeQuery(cmd);
    const look = await lookupReceipt(db, cmd);
    if (!look.found) return { status: SubmitStatus.UNKNOWN, quota: false, code: 'not-found', stage: 'query' };
    const { same, differences } = compareReceipt(look.receipt, cmd);
    if (!same) {
      return { status: SubmitStatus.MISMATCH, quota: false, code: DataErrorCode.OPERATION_REUSE_MISMATCH, stage: 'query', details: { differences } };
    }
    return { status: SubmitStatus.COMPLETED, stage: 'query', receipt: look.receipt, replayed: true };
  } catch (err) {
    const c = classifyError(err, { afterUnknown: true });
    const status = c.status === SubmitStatus.UNKNOWN_FORBIDDEN ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN;
    return { status, quota: c.quota, code: c.code === 'not-found' ? 'query-failed' : c.code, stage: 'query' };
  }
}
