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

// ───────────── 同一 operationId 的嘗試紀錄（REV-013-R2） ─────────────
// 「確定未提交」只在**這個 operationId 只有這一次嘗試、而這次被拒**時成立（被拒的交易不會寫入任何文件）。
// 不以「目前沒有權限」推論先前未寫入。
// 前提（不變條件）：operationId 由命令工廠在這個分頁產生（UUID v4），只存在這個分頁的記憶體中，
// 不會傳給其他分頁、實例或 client（SPEC §4.3 第 5 點：凍結操作只在記憶體中）。
// 因此同一 operationId 的所有嘗試都經過這個模組，這裡的紀錄涵蓋同一分頁中的所有 Firestore 實例。
const attempts = new Map();

function beginAttempt(operationId) {
  const a = attempts.get(operationId) ?? { started: 0, inFlight: 0 };
  a.started += 1;
  a.inFlight += 1;
  attempts.set(operationId, a);
  return a;
}

/** 這個 operationId 至今只有這一次嘗試，且沒有其他嘗試正在進行 */
const isSoleAttempt = (a) => a.started === 1 && a.inFlight === 1;

/** 登出或換帳號時清除（M3）；測試也使用 */
export function resetAttemptRegistry() {
  attempts.clear();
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
  const attempt = beginAttempt(cmd.operationId);
  try {
    if (hooks.beforeSend) await hooks.beforeSend(cmd);
    const result = await runCommandTransaction(db, cmd);
    if (hooks.afterCommit) await hooks.afterCommit(cmd, result);
    return { status: SubmitStatus.COMPLETED, stage: 'submit', receipt: result.receipt, replayed: result.replayed };
  } catch (err) {
    const c = classifyError(err, { afterUnknown });
    if (c.status === SubmitStatus.FORBIDDEN || c.status === SubmitStatus.UNKNOWN_FORBIDDEN) {
      return await confirmAfterDenied(db, cmd, { denied: c, afterUnknown, attempt, hooks });
    }
    return { ...c, stage: 'submit', details: err?.details };
  } finally {
    attempt.inFlight -= 1;
  }
}

/**
 * 一致讀取（唯讀交易）：收據與目標版本在同一個交易中讀取，兩者是同一時間點的內容（REV-013-R2）。
 * bootstrap 先讀自己的 principal（REV-019）：不存在或個人空間不是 ws_{uid} 時不讀收據路徑。
 * hooks.duringConfirm：測試注入點，位於「讀收據」與「讀目標版本」之間。
 */
async function consistentLookup(db, cmd, hooks) {
  let calledHook = false;
  return runTransaction(db, async (tx) => {
    let found = false;
    let receipt = null;
    if (cmd.commandType === 'workspace.bootstrap') {
      const principal = txData(await tx.get(doc(db, principalPath(cmd.principalId))));
      if (principal && principal.homeWorkspaceId === cmd.workspaceId) {
        receipt = txData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
        found = !!receipt;
      }
      // bootstrap 的目標就是 principal
      if (hooks.duringConfirm && !calledHook) { calledHook = true; await hooks.duringConfirm(cmd); }
      return { found, receipt, targetVersion: principal ? principal.version : 0 };
    }
    receipt = txData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
    if (hooks.duringConfirm && !calledHook) { calledHook = true; await hooks.duringConfirm(cmd); }
    const target = txData(await tx.get(doc(db, cmd.targetPath)));
    return { found: !!receipt, receipt, targetVersion: target ? target.version : 0 };
  });
}

/**
 * 送出被拒之後的確認（REV-013、REV-013-R2）。
 * 以一致讀取（唯讀交易）向伺服器讀原 operationId 的收據與目標版本：
 *   - 相同收據 → 已完成；不同收據 → MISMATCH（不論是不是第一次嘗試）。
 *   - 收據不存在：
 *     - 這個 operationId 只有這一次嘗試（isSoleAttempt）且先前沒有結果不明：**確定未提交**
 *       → 目標版本已改變＝衝突，否則＝未獲允許（真正的第一次未獲允許）；
 *     - 否則（先前結果不明、或同一操作有其他嘗試）：無法確認 → 結果尚未確認／目前無法存取。
 *   - 確認讀取失敗：
 *     - 只有這一次嘗試、且確認讀取也被拒：確定未提交，原因是沒有權限 → 未獲允許；
 *     - 其他：無法確認 → 結果尚未確認（被拒時為目前無法存取）。
 * 「確定未提交」的依據是「只有這一次嘗試且這次被拒」，**不是**「目前沒有權限」。
 * 背景：Emulator 的交易用鎖，兩個分頁同時送出時，後送出的一方得到 permission-denied（正式環境為 aborted 後重試）。
 */
async function confirmAfterDenied(db, cmd, { denied, afterUnknown, attempt, hooks }) {
  const unconfirmed = (code, extra = {}) => ({
    status: denied.status === SubmitStatus.UNKNOWN_FORBIDDEN || extra.forbidden ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN,
    quota: !!extra.quota, code, stage: 'confirm', details: { reason: extra.reason },
  });

  let look;
  try {
    if (hooks.beforeDeniedCheck) await hooks.beforeDeniedCheck(cmd);
    look = await consistentLookup(db, cmd, hooks);
  } catch (err) {
    const c = classifyError(err, { afterUnknown: true });
    const definite = !afterUnknown && isSoleAttempt(attempt);
    if (definite && c.status === SubmitStatus.UNKNOWN_FORBIDDEN) return { ...denied, stage: 'submit' };
    return unconfirmed(c.code, { quota: c.quota, forbidden: c.status === SubmitStatus.UNKNOWN_FORBIDDEN, reason: 'confirm-read-failed' });
  }

  if (look.found) {
    const { same, differences } = compareReceipt(look.receipt, cmd);
    if (same) return { status: SubmitStatus.COMPLETED, stage: 'confirm', receipt: look.receipt, replayed: true };
    return { status: SubmitStatus.MISMATCH, quota: false, code: DataErrorCode.OPERATION_REUSE_MISMATCH, stage: 'confirm', details: { differences } };
  }

  if (afterUnknown || !isSoleAttempt(attempt)) {
    // 收據在讀取的時間點不存在，但先前的嘗試結果不明或同一操作有其他嘗試：無法確認
    return unconfirmed(denied.code, { reason: 'other-attempts' });
  }

  // 只有這一次嘗試，這次被拒，收據不存在：確定未提交
  if (look.targetVersion !== cmd.expectedVersion) {
    return {
      status: SubmitStatus.CONFLICT, quota: false, code: DataErrorCode.VERSION_CONFLICT, stage: 'confirm',
      details: { expectedVersion: cmd.expectedVersion, currentVersion: look.targetVersion },
    };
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
