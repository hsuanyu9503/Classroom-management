// M4 的頁面讀取：自己空間的班級、節次、學期、日曆、課表、調課；平台管理者的使用者名單。
// 一律向伺服器讀取（REV-014），讀到快取或本機待寫入＝讀取失敗；讀取失敗丟出 ReadError（見 account.js）。
// hooks.beforeRead(kind)、hooks.afterRead(kind)：測試注入點，只由測試建置傳入（afterRead＝伺服器已回應、結果延後交給畫面）。
import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from 'firebase/firestore';
import { DataError, DataErrorCode } from './errors.js';
import { ReadError, ReadFailure } from './account.js';
import { calendarDayPath, classPath, schedulePath, termsPath } from './paths.js';
import { serverSnapshotData } from './submit.js';

async function guarded(kind, hooks, fn) {
  try {
    if (hooks?.beforeRead) await hooks.beforeRead(kind);
    const value = await fn();
    if (hooks?.afterRead) await hooks.afterRead(kind);
    return value;
  } catch (err) {
    throw err instanceof ReadError ? err : new ReadError(err);
  }
}
const one = async (db, path) => serverSnapshotData(await getDocFromServer(doc(db, path)));
async function many(db, q) {
  const snap = await getDocsFromServer(q);
  if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) throw new DataError(DataErrorCode.STALE_READ, '讀到的不是伺服器的最新內容');
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** 自己空間的全部班級（含 version，供班級設定的 expectedVersion） */
export const listClassDocs = (db, w, { hooks } = {}) =>
  guarded('classes', hooks, () => many(db, collection(db, `workspaces/${w}/classes`)));

/** 單一班級（含 version）；沒有權限與不存在相同（E1） */
export async function readClassDoc(db, w, c, { hooks, onDenied } = {}) {
  try {
    const data = await guarded('class', hooks, () => one(db, classPath(w, c)));
    return data ? { kind: 'class', class: data } : { kind: 'inaccessible' };
  } catch (err) {
    if (err instanceof ReadError && err.failure === ReadFailure.DENIED) {
      if (onDenied) onDenied();
      return { kind: 'inaccessible' };
    }
    throw err;
  }
}

export const readSchedule = (db, w, { hooks } = {}) => guarded('schedule', hooks, () => one(db, schedulePath(w)));
export const readTerms = (db, w, { hooks } = {}) => guarded('terms', hooks, () => one(db, termsPath(w)));
export const readCalendarDay = (db, w, date, { hooks } = {}) => guarded('calendarDay', hooks, () => one(db, calendarDayPath(w, date)));

/** 日期區間（含開始、不含結束）的例外日 */
export const listCalendarDays = (db, w, from, toExclusive, { hooks } = {}) =>
  guarded('calendarDays', hooks, () => many(db, query(collection(db, `workspaces/${w}/calendarDays`), where('date', '>=', from), where('date', '<', toExclusive))));

/** 某學期的全部課表格子 */
export const listSlots = (db, w, termId, { hooks } = {}) =>
  guarded('slots', hooks, () => many(db, collection(db, `workspaces/${w}/timetables/${termId}/slots`)));

/** 某一天的全部調課 */
export const listChanges = (db, w, date, { hooks } = {}) =>
  guarded('changes', hooks, () => many(db, collection(db, `workspaces/${w}/timetableChanges/${date}/periods`)));

/** 平台管理者：白名單與人員（Rules 只允許平台管理者 list；不含任何班級資料，D-06） */
export const listAllowlist = (db, { hooks } = {}) => guarded('allowlist', hooks, () => many(db, collection(db, 'allowlist')));
export const listPrincipals = (db, { hooks } = {}) => guarded('principals', hooks, () => many(db, collection(db, 'principals')));
