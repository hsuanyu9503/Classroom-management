// 登入後的帳號確認與頁面讀取（M3；SPEC §4.1 A3、A4、E1，§4.2）。
//
// - 一律向伺服器讀取（REV-014），讀到快取或本機待寫入＝讀取失敗，不當成「不存在」。
// - 「沒有權限」與「不存在」回傳相同結果（SPEC §5 第 12 項）：{ kind: 'inaccessible' }。
// - hooks.beforeRead(kind)：測試注入點，只由測試建置傳入。
import { collection, doc, getDocFromServer, getDocsFromServer } from 'firebase/firestore';
import { DataError, DataErrorCode } from './errors.js';
import { allowlistPath, classPath, principalPath } from './paths.js';
import { serverSnapshotData } from './submit.js';

/** 讀取錯誤的分類（畫面用） */
export const ReadFailure = Object.freeze({
  DENIED: 'denied', // permission-denied／unauthenticated
  QUOTA: 'quota', // resource-exhausted：E3
  OFFLINE: 'offline', // unavailable 等：可能是離線
  ERROR: 'error',
});

export function classifyReadError(err) {
  const code = typeof err?.code === 'string' ? err.code : 'unknown';
  if (code === 'permission-denied' || code === 'unauthenticated') return { failure: ReadFailure.DENIED, code };
  if (code === 'resource-exhausted') return { failure: ReadFailure.QUOTA, code };
  if (code === 'unavailable' || code === 'deadline-exceeded' || code === DataErrorCode.STALE_READ) {
    return { failure: ReadFailure.OFFLINE, code };
  }
  return { failure: ReadFailure.ERROR, code };
}

/** 讀取失敗（帶分類）；畫面依 failure 顯示 E2／E3 或一般錯誤 */
export class ReadError extends Error {
  constructor(err) {
    const c = classifyReadError(err);
    super(`讀取失敗（${c.code}）`);
    this.name = 'ReadError';
    this.failure = c.failure;
    this.code = c.code;
  }
}

async function guarded(kind, hooks, fn) {
  try {
    if (hooks?.beforeRead) await hooks.beforeRead(kind);
    return await fn();
  } catch (err) {
    throw err instanceof ReadError ? err : new ReadError(err);
  }
}

const serverDoc = async (db, path) => serverSnapshotData(await getDocFromServer(doc(db, path)));

export const AccessKind = Object.freeze({
  NOT_ACTIVATED: 'not-activated', // A3：不在白名單、白名單已撤銷、email 未驗證、不是 Google 登入
  DISABLED: 'disabled', // 帳號已停用（principals.status == disabled）
  NEEDS_BOOTSTRAP: 'needs-bootstrap', // A4：白名單內、第一次登入
  READY: 'ready',
});

/**
 * 登入後的帳號確認：Google 登入且 email 已驗證 → 自己的白名單項目 → 自己的 principal。
 * 只讀 Rules 允許本人讀取的文件（allowlist/{自己的 email}、principals/{自己的 uid}），
 * 不在權限確定前讀其他文件（ARCHITECTURE §6.1 已知 SDK 行為）。
 * @param {{ uid: string, email: string|null, emailVerified: boolean, providerIds: string[] }} user
 * @returns {Promise<{ kind: string, principal?: object, workspaceId?: string, reason?: string }>}  讀取失敗時丟出 ReadError
 */
export async function checkAccess(db, user, { hooks } = {}) {
  if (!user.email || !user.emailVerified || !user.providerIds.includes('google.com')) {
    return { kind: AccessKind.NOT_ACTIVATED, reason: 'unverified' };
  }
  const email = user.email.toLowerCase();
  const entry = await guarded('allowlist', hooks, () => serverDoc(db, allowlistPath(email)));
  if (!entry || entry.status !== 'active') {
    return { kind: AccessKind.NOT_ACTIVATED, reason: entry ? 'revoked' : 'not-listed' };
  }
  const principal = await guarded('principal', hooks, () => serverDoc(db, principalPath(user.uid)));
  if (!principal) return { kind: AccessKind.NEEDS_BOOTSTRAP };
  if (principal.status !== 'active') return { kind: AccessKind.DISABLED };
  // 平台管理者（D-38）：platformAdmins/{自己的 uid} 存在，且自己的白名單項目標記 platformAdmin（Rules 允許本人讀取兩者）。
  // 只用來決定是否顯示「使用者名單」；權限仍由 Rules 決定（SPEC §3 第 4 點）
  let isAdmin = false;
  if (entry.platformAdmin === true) {
    const admin = await guarded('platformAdmin', hooks, () => getDocFromServer(doc(db, `platformAdmins/${user.uid}`)));
    if (admin.metadata?.fromCache || admin.metadata?.hasPendingWrites) throw new ReadError({ code: DataErrorCode.STALE_READ });
    isAdmin = admin.exists();
  }
  return {
    kind: AccessKind.READY,
    workspaceId: principal.homeWorkspaceId,
    isAdmin,
    principal: { displayName: principal.displayName, email: principal.email, homeWorkspaceId: principal.homeWorkspaceId },
  };
}

const classSummary = (c) => ({
  classId: c.classId,
  name: c.name,
  termId: c.termId,
  teachingRole: c.teachingRole,
  subject: c.subject ?? null,
  status: c.status,
});

/** 自己空間的班級（帳號列的班級切換與首頁清單）；讀取失敗時丟出 ReadError */
export async function listClasses(db, workspaceId, { hooks } = {}) {
  return guarded('classes', hooks, async () => {
    const snap = await getDocsFromServer(collection(db, `workspaces/${workspaceId}/classes`));
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
      throw new DataError(DataErrorCode.STALE_READ, '讀到的不是伺服器的最新內容');
    }
    return snap.docs.map((d) => classSummary(d.data())).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  });
}

/**
 * 單一班級。「沒有權限」與「不存在」回傳相同結果 { kind: 'inaccessible' }（SPEC §4.1 E1、§5 第 12 項）。
 * onDenied：被拒時另外通知（例如自己空間的班級被拒＝權限可能已變更）；回傳值不受影響。
 * 其他讀取失敗（離線、額度用完）丟出 ReadError。
 */
export async function readClass(db, workspaceId, classId, { hooks, onDenied } = {}) {
  try {
    const c = await guarded('class', hooks, () => serverDoc(db, classPath(workspaceId, classId)));
    return c ? { kind: 'class', class: classSummary(c) } : { kind: 'inaccessible' };
  } catch (err) {
    if (err instanceof ReadError && err.failure === ReadFailure.DENIED) {
      // 回傳與「不存在」相同；被拒的事實只交給呼叫者獨立確認帳號（REV-026），不改變回傳內容
      if (onDenied) onDenied();
      return { kind: 'inaccessible' };
    }
    throw err;
  }
}
