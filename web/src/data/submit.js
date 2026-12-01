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

// ───────────── 同一 operationId 的嘗試紀錄（REV-013-R2、R3） ─────────────
// 前提（不變條件）：operationId 由命令工廠在這個分頁產生（UUID v4），只存在這個分頁的記憶體中，
// 不會傳給其他分頁、實例或 client（SPEC §4.3 第 5 點）。因此同一 operationId 的所有嘗試都經過這個模組，
// 這裡的紀錄涵蓋同一分頁中所有 Firestore 實例。
//
// 每個 operationId 記錄：
//   started：submitCommand 呼叫次數；inFlight：進行中的呼叫數；
//   reachedCommit：是否曾有任何一次交易 callback 走到提交階段（產生寫入並交給 SDK 提交）。
//   SDK（@firebase/firestore 4.20.0 TransactionRunner）在提交錯誤可重試時會重新執行 callback；
//   第一次提交可能已在伺服器套用、只是回應遺失，所以 callback 走到提交階段之後，就不能再以
//   「這次被拒」推論未提交（REV-013-R3 A）。
// 清除紀錄（換帳號、登出）時，已知的 operationId 轉為「已退役」，之後不能再送出（REV-013-R3 C）。
const attempts = new Map();
const retired = new Set();

function beginAttempt(operationId) {
  const a = attempts.get(operationId) ?? { started: 0, inFlight: 0, reachedCommit: false };
  a.started += 1;
  a.inFlight += 1;
  attempts.set(operationId, a);
  return a;
}

/**
 * 清除嘗試紀錄（M3：換帳號或登出時呼叫；同帳號重新登入、仍保留未確認操作時**不得**呼叫）。
 * - 有操作執行中時拒絕（除非 force，只供測試）。
 * - 已知的 operationId 轉為已退役：之後送出一律回 ERROR（OPERATION_RETIRED），不會被誤認為全新的首次操作。
 */
export function resetAttemptRegistry({ force = false } = {}) {
  const running = [...attempts.values()].some((a) => a.inFlight > 0);
  if (running && !force) throw new Error('有操作執行中，不能清除嘗試紀錄');
  for (const op of attempts.keys()) retired.add(op);
  attempts.clear();
  if (force) retired.clear();
}

/**
 * 主交易。callback 的結果：
 *   { kind: 'committed' }：產生寫入，交給 SDK 提交（標記 reachedCommit）；
 *   { kind: 'replay' }：收據已存在且命令相同；
 *   { kind: 'conflict' }／{ kind: 'already' }：沒有寫入，**由 SDK 提交驗證**讀過的文件
 *     （REV-013-R3 B：不在 callback 內丟出例外提前結案）。SDK 對讀過但沒有寫的文件附上驗證前提，
 *     若收據在讀取後被建立或目標版本又改變，提交失敗並重新執行 callback；提交成功表示
 *     「收據不存在、目標版本不符」在提交的時間點同時成立。
 *   收據已存在但命令不同：丟出 OPERATION_REUSE_MISMATCH（收據建立後不會改變，可以直接結案）。
 */
async function runCommandTransaction(db, cmd, entry, hooks = {}) {
  let calledHook = false;
  return runTransaction(db, async (tx) => {
    // 第 1 步：是否已提交
    if (cmd.commandType === 'workspace.bootstrap') {
      const principal = txData(await tx.get(doc(db, principalPath(cmd.principalId))));
      if (principal) {
        // 已經有 principal：只有「本操作建立的」才算已完成，以收據判斷（principal 之後可能被管理者更新）。
        // 個人空間不是 ws_{uid}（例如 seed 帳號）時，不可能是本操作建立的，不讀收據路徑。
        if (principal.homeWorkspaceId !== cmd.workspaceId) return { kind: 'already' };
        const receipt = txData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
        if (!receipt) return { kind: 'already' };
        assertSameCommand(receipt, cmd);
        return { kind: 'replay', receipt };
      }
    } else {
      const receipt = txData(await tx.get(doc(db, receiptPath(cmd.workspaceId, cmd.operationId))));
      if (receipt) {
        assertSameCommand(receipt, cmd);
        return { kind: 'replay', receipt };
      }
    }
    // 測試注入點：「讀收據」與「讀目標版本」之間（只由測試傳入）
    if (hooks.duringTransaction && !calledHook) { calledHook = true; await hooks.duringTransaction(cmd); }

    // 第 2 步：目標與附帶文件，檢查版本
    const before = txData(await tx.get(doc(db, cmd.targetPath)));
    const currentVersion = before ? before.version : 0;
    if (currentVersion !== cmd.expectedVersion) return { kind: 'conflict', currentVersion };
    const reads = {};
    for (const p of cmd.reads) reads[p] = txData(await tx.get(doc(db, p)));
    const writes = buildWrites(cmd, { before, reads });

    // 第 3 步：寫入（之後由 SDK 提交；從這裡開始，這個 operationId 可能已經寫入）
    for (const { path, data } of writes) tx.set(doc(db, path), materialize(data, serverTimestamp));
    entry.reachedCommit = true;
    const receipt = writes.find((x) => x.path === receiptPath(cmd.workspaceId, cmd.operationId)).data;
    return { kind: 'committed', receipt: { ...receipt, committedAt: null } };
  });
}

/**
 * 送出凍結命令，回傳送出結果（不丟出例外）。
 * @param {import('firebase/firestore').Firestore} db
 * @param {object} cmd 凍結的命令（commands.js）
 * @param {{ afterUnknown?: boolean, hooks?: { beforeSend?: Function, afterCommit?: Function, beforeDeniedCheck?: Function, duringConfirm?: Function } }} [options]
 *   afterUnknown：這個操作先前已經「結果尚未確認」（SPEC §4.3：之後重送被拒＝結果仍未確認，目前無法存取）
 * @returns {Promise<{ status: string, quota?: boolean, code?: string, stage?: string, receipt?: object, replayed?: boolean, details?: unknown }>}
 */
export async function submitCommand(db, cmd, { afterUnknown = false, hooks = {} } = {}) {
  if (retired.has(cmd.operationId)) {
    // 換帳號後的舊操作：不送出（REV-013-R3 C）
    return { status: SubmitStatus.ERROR, quota: false, code: 'OPERATION_RETIRED', stage: 'submit' };
  }
  const entry = beginAttempt(cmd.operationId);
  try {
    if (hooks.beforeSend) await hooks.beforeSend(cmd);
    const out = await runCommandTransaction(db, cmd, entry, hooks);
    if (out.kind === 'conflict' || out.kind === 'already') {
      // 提交驗證成功：收據不存在、目標版本不符同時成立。
      // 沒有其他同一操作的嘗試在進行中 → 這個 operationId 確定未提交（先前的嘗試都已結束且沒有留下收據）。
      const code = out.kind === 'conflict' ? DataErrorCode.VERSION_CONFLICT : DataErrorCode.ALREADY_BOOTSTRAPPED;
      if (entry.inFlight === 1) {
        return { status: SubmitStatus.CONFLICT, quota: false, code, stage: 'submit', details: { expectedVersion: cmd.expectedVersion, currentVersion: out.currentVersion } };
      }
      return { status: SubmitStatus.UNKNOWN, quota: false, code, stage: 'submit', details: { reason: 'other-attempts' } };
    }
    if (hooks.afterCommit) await hooks.afterCommit(cmd, out);
    return { status: SubmitStatus.COMPLETED, stage: 'submit', receipt: out.receipt, replayed: out.kind === 'replay' };
  } catch (err) {
    const c = classifyError(err, { afterUnknown });
    if (c.status === SubmitStatus.FORBIDDEN || c.status === SubmitStatus.UNKNOWN_FORBIDDEN) {
      return await confirmAfterDenied(db, cmd, { denied: c, afterUnknown, entry, hooks });
    }
    return { ...c, stage: 'submit', details: err?.details };
  } finally {
    entry.inFlight -= 1;
  }
}

/**
 * 一致讀取（唯讀交易）：收據與目標版本在同一個交易中讀取，提交時由 SDK 驗證，兩者是同一時間點的內容。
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
 * 送出被拒之後的確認（REV-013、R2、R3）。「確定未提交」只採用兩種可靠證據：
 *   (1) 從未寫入：這個 operationId 從來沒有任何一次交易 callback 走到提交階段（reachedCommit 為 false），
 *       而且沒有其他嘗試在進行中——沒有任何寫入曾經送往伺服器；
 *   (2) 伺服器驗證：一致讀取（唯讀交易，提交時驗證）確認收據不存在，而且沒有其他嘗試在進行中。
 * 判定：
 *   - 相同收據＝已完成；不同收據＝MISMATCH；
 *   - 收據不存在（證據 2）：先前結果不明＝目前無法存取（SPEC §4.3）；否則版本已改變＝衝突、未改變＝未獲允許；
 *   - 確認讀取失敗：證據 1 成立＝未獲允許；否則＝結果尚未確認（被拒時為目前無法存取）；
 *   - 同一操作有其他嘗試在進行中＝結果尚未確認。
 * 不以「目前沒有權限」推論先前未寫入。
 */
async function confirmAfterDenied(db, cmd, { denied, afterUnknown, entry, hooks }) {
  const unconfirmed = (code, { quota = false, forbidden = false, reason } = {}) => ({
    status: afterUnknown || forbidden ? SubmitStatus.UNKNOWN_FORBIDDEN : SubmitStatus.UNKNOWN,
    quota, code, stage: 'confirm', details: { reason },
  });
  const forbiddenResult = { status: SubmitStatus.FORBIDDEN, quota: false, code: denied.code, stage: 'submit' };

  let look;
  try {
    if (hooks.beforeDeniedCheck) await hooks.beforeDeniedCheck(cmd);
    look = await consistentLookup(db, cmd, hooks);
  } catch (err) {
    const c = classifyError(err, { afterUnknown: true });
    const neverWrote = !entry.reachedCommit && entry.inFlight === 1;
    if (neverWrote && !afterUnknown) return forbiddenResult;
    return unconfirmed(c.code, { quota: c.quota, forbidden: c.status === SubmitStatus.UNKNOWN_FORBIDDEN, reason: 'confirm-read-failed' });
  }

  if (look.found) {
    const { same, differences } = compareReceipt(look.receipt, cmd);
    if (same) return { status: SubmitStatus.COMPLETED, stage: 'confirm', receipt: look.receipt, replayed: true };
    return { status: SubmitStatus.MISMATCH, quota: false, code: DataErrorCode.OPERATION_REUSE_MISMATCH, stage: 'confirm', details: { differences } };
  }

  if (entry.inFlight !== 1) return unconfirmed(denied.code, { reason: 'other-attempts' });
  if (afterUnknown) return unconfirmed(denied.code, { forbidden: true, reason: 'after-unknown' });

  // 伺服器驗證收據不存在、沒有其他嘗試：確定未提交
  if (look.targetVersion !== cmd.expectedVersion) {
    return {
      status: SubmitStatus.CONFLICT, quota: false, code: DataErrorCode.VERSION_CONFLICT, stage: 'confirm',
      details: { expectedVersion: cmd.expectedVersion, currentVersion: look.targetVersion },
    };
  }
  return forbiddenResult;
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
