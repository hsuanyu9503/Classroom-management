// M4 的頁面讀取：自己空間的班級、節次、學期、日曆、課表、調課；平台管理者的使用者名單。
// 一律向伺服器讀取（REV-014），讀到快取或本機待寫入＝讀取失敗；讀取失敗丟出 ReadError（見 account.js）。
// hooks.beforeRead(kind)、hooks.afterRead(kind)：測試注入點，只由測試建置傳入（afterRead＝伺服器已回應、結果延後交給畫面）。
import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from 'firebase/firestore';
import { DataError, DataErrorCode } from './errors.js';
import { normalizeNameForMatch } from './names.js';
import { ReadError, ReadFailure } from './account.js';
import { calendarDayPath, classPath, rosterPath, schedulePath, termsPath } from './paths.js';
import { serverSnapshotData } from './submit.js';

// hooks.countReads(kind, n)：測試用的讀取計量（M5：實測 30 人匯入的讀取次數）；以 Firestore 的計費方式計算：
// 讀一份文件＝1；查詢＝傳回的文件數，至少 1。正式建置不傳入，沒有任何作用。
async function guarded(kind, hooks, fn) {
  try {
    if (hooks?.beforeRead) await hooks.beforeRead(kind);
    const meter = typeof hooks?.countReads === 'function' ? (n) => hooks.countReads(kind, n) : null;
    const value = await fn(meter);
    if (hooks?.afterRead) await hooks.afterRead(kind);
    return value;
  } catch (err) {
    throw err instanceof ReadError ? err : new ReadError(err);
  }
}
const one = async (db, path, meter) => { const v = serverSnapshotData(await getDocFromServer(doc(db, path))); meter?.(1); return v; };
async function many(db, q, meter) {
  const snap = await getDocsFromServer(q);
  if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) throw new DataError(DataErrorCode.STALE_READ, '讀到的不是伺服器的最新內容');
  meter?.(Math.max(1, snap.docs.length));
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

// ───────────── 名冊（M5；REV-010、REV-020、D-44、D-62） ─────────────

const chunks = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
/** 依某欄位查詢多個值（Firestore 的 in 一次最多 30 個值） */
async function byValues(db, w, coll, field, values, meter, check = () => {}) {
  const out = [];
  for (const part of chunks([...new Set(values)], 30)) {
    check(); // 每一段查詢開始前（PR #15 REV-044-R2）
    out.push(...await many(db, query(collection(db, `workspaces/${w}/${coll}`), where(field, 'in', part)), meter));
  }
  return out;
}

/**
 * 一個班的完整名冊（名冊頁與匯入預覽；完整名冊的重新讀取目標，前置文件 §12）：
 * 名冊版本、本班全部在籍（含停用與已結束）、這些在籍的學生（姓名、學號）。
 * @returns {{ version: number, enrollments: object[], students: Record<string, object> }}
 */
export const readRosterFull = (db, w, c, { hooks } = {}) => guarded('roster', hooks, async (m) => {
  const meta = await one(db, rosterPath(w, c), m);
  const enrollments = await many(db, query(collection(db, `workspaces/${w}/enrollments`), where('classId', '==', c)), m);
  const students = enrollments.length ? await byValues(db, w, 'students', 'studentId', enrollments.map((e) => e.studentId), m) : [];
  return { version: meta?.version ?? 0, enrollments, students: Object.fromEntries(students.map((x) => [x.studentId, x])) };
});

/** 空間中已有這些學號的學生（任何班、任何狀態；D-62 的唯一性以伺服器讀取檢查） */
export const findStudentsByNumber = (db, w, numbers, { hooks } = {}) => guarded('studentNumbers', hooks, async (m) => {
  const list = numbers.filter((x) => typeof x === 'string' && x);
  return list.length ? byValues(db, w, 'students', 'studentNumber', list, m) : [];
});

/**
 * 每批送出前的最新名冊（REV-010、REV-020；PR #15 REV-045、REV-050）：名冊版本、本班在籍座號、這一批學號在空間中的
 * 全部擁有者（不去除重複，同一個學號有多位擁有者時由呼叫者擋下），以及本班未結束、與 names 同名的在籍（重新辨識用）。
 * 同名以比對表示判斷（D-65）：讀本班未結束在籍的學生資料（依 studentId），在記憶體中比對；在籍缺學生資料＝失敗（fail closed）。
 * alive（選填）：每一段查詢開始前檢查來源仍有效（PR #15 REV-044-R2）。
 * @param {string[]} numbers  這一批的學號
 * @param {string[]} [names]  這一批沒有學號的列的姓名（空陣列＝不查詢）
 * @returns {{ version: number, active: { seatNo: number, studentId: string }[], numbers: { studentNumber: string, studentId: string }[],
 *   named: { studentId: string, seatNo: number, status: string, displayName: string }[] }}
 */
export const readRosterForBatch = (db, w, c, numbers, names = [], { hooks, alive } = {}) => guarded('rosterBatch', hooks, async (m) => {
  // 計量（只在測試）：學號查詢與同名查詢另外分類，合計＝這一批的讀取
  const sub = (k) => (m && typeof hooks?.countReads === 'function' ? (n) => hooks.countReads(`rosterBatch.${k}`, n) : null);
  // alive：呼叫者（序列所屬的工作階段）提供的有效性檢查；失效後不發出後面的查詢（PR #15 REV-044-R2）
  const check = () => {
    if (typeof alive === 'function' && !alive()) throw new DataError('SESSION_CLOSED', '操作不屬於目前的登入工作階段');
  };
  check();
  const meta = await one(db, rosterPath(w, c), m);
  check();
  // 比對表示（D-65）：伺服器上存的是原始文字，不能以 displayName 的精確查詢找同名，改讀本班學生後在記憶體中比對
  const nameKeys = new Set(names.map(normalizeNameForMatch).filter(Boolean));
  const nameList = [...nameKeys];
  // 有姓名要比對時讀本班全部在籍（含停用：停用的同名學生也是候選人）；否則只讀在籍中的
  const enrollments = await many(db, nameList.length
    ? query(collection(db, `workspaces/${w}/enrollments`), where('classId', '==', c))
    : query(collection(db, `workspaces/${w}/enrollments`), where('classId', '==', c), where('status', '==', 'active')), m);
  const list = numbers.filter((x) => typeof x === 'string' && x);
  const owners = list.length ? await byValues(db, w, 'students', 'studentNumber', list, sub('numbers'), check) : [];
  // 同名候選：本班未結束的在籍（含停用）→ 依 studentId 讀學生資料（每 30 個一段）；只限本班，不掃描整個空間
  const open = nameList.length ? enrollments.filter((e) => e.status !== 'ended') : [];
  const classStudents = open.length ? await byValues(db, w, 'students', 'studentId', open.map((e) => e.studentId), sub('names'), check) : [];
  const nameOf = new Map(classStudents.map((x) => [x.studentId, x.displayName]));
  // 在籍找不到學生資料＝無法判斷是否同名：fail closed（不當成沒有候選）
  if (open.some((e) => !nameOf.has(e.studentId))) throw new DataError('ROSTER_INCOMPLETE', '名冊中有在籍找不到學生資料，無法辨識同名學生');
  return {
    version: meta?.version ?? 0,
    active: enrollments.filter((e) => e.status === 'active').map((e) => ({ seatNo: e.seatNo, studentId: e.studentId })),
    numbers: owners.map((x) => ({ studentNumber: x.studentNumber, studentId: x.studentId })),
    named: open.filter((e) => nameKeys.has(normalizeNameForMatch(nameOf.get(e.studentId))))
      .map((e) => ({ studentId: e.studentId, seatNo: e.seatNo, status: e.status, displayName: nameOf.get(e.studentId) })),
  };
});
