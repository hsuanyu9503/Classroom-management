// 名冊匯入計畫（HANDOFF §4.1 REV-010；D-40 每批最多 4 人）。不依賴 Firebase SDK。
//
// planRosterImport：確認匯入時一次凍結整個計畫——批次切分、每批 operationId、學生 ID、在籍 ID。
// rosterBatchFreezer：每批送出前讀最新名冊，以最新版本為 expectedVersion，並再檢查座號；
//   座號被別人（不是本計畫已完成的學生）占用時，這一批標為衝突，不送出。
import { MAX_ROSTER_BATCH, newOperationId, rosterAdd } from './commands.js';
import { DataError, DataErrorCode, SubmitStatus } from './errors.js';
import { immutableCopy } from './values.js';

const invalid = (message) => new DataError(DataErrorCode.INVALID_COMMAND, message);
const SOURCES = ['import', 'paste', 'manual'];

const isBlank = (s) => typeof s !== 'string' || s.trim() === '';

export const RosterIssue = Object.freeze({
  BLANK_NAME: 'BLANK_NAME',
  INVALID_SEAT: 'INVALID_SEAT',
  DUPLICATE_SEAT_IN_SOURCE: 'DUPLICATE_SEAT_IN_SOURCE',
  SEAT_TAKEN: 'SEAT_TAKEN',
  // D-44、D-62（M5）
  INVALID_NUMBER: 'INVALID_NUMBER',
  DUPLICATE_NUMBER_IN_SOURCE: 'DUPLICATE_NUMBER_IN_SOURCE',
  NUMBER_TAKEN: 'NUMBER_TAKEN', // 送出前的伺服器讀取：學號已屬於其他學生
  NEEDS_DECISION: 'NEEDS_DECISION', // 沒有學號，座號或姓名與名冊相同：由老師選「同一人／不同人」
  // 不新增的列（duplicates）
  ALREADY_IN_ROSTER: 'ALREADY_IN_ROSTER', // 同一位學生已在本班、座號相同
  SAME_PERSON_SEAT_DIFFERS: 'SAME_PERSON_SEAT_DIFFERS', // 同一位學生已在本班、座號不同：只列出，不自動調整（D-61）
  EXISTING_STUDENT: 'EXISTING_STUDENT', // 同學號的學生已在空間中（其他班或已停用）：不重複建立（恢復在籍屬 W1-B，D-64）
  SAME_PERSON: 'SAME_PERSON', // 老師選「同一人」：不新增
});

const newId = (prefix) => `${prefix}-${globalThis.crypto.randomUUID()}`;
export const STUDENT_NUMBER = /^[A-Za-z0-9]{1,20}$/; // D-62（與 Rules 的 studentNumberOk 相同）

/**
 * 匯入計畫（REV-010、REV-020、D-44、D-61、D-62）。確認時一次凍結：批次切分、每批 operationId、學生與在籍 ID。
 * @param {{
 *   rows: { seatNo: number, displayName: string, studentNumber?: string|null }[],
 *   existing: { seatNo: number, displayName: string, studentId: string, studentNumber?: string|null, status?: string }[],
 *   knownNumbers?: { studentNumber: string, studentId: string }[],
 *   decisions?: Record<number, 'same'|'different'>,
 *   batchSize?: number, idFactory?: (prefix: string) => string, opIdFactory?: () => string }} input
 *   existing：本班的在籍（含停用；status 省略＝active）與學生的姓名、學號，以伺服器讀取取得
 *   knownNumbers：空間中已有這些學號的學生（任何班、任何狀態），以伺服器讀取取得（D-62）
 *   decisions：沒有學號、座號或姓名與名冊相同的列，老師的選擇（以 rows 的索引為鍵）
 * @returns {{ errors: object[], pending: object[], duplicates: object[], items: object[], batches: object[] }}
 *   有 errors 或 pending（還沒有選擇的列）時不分批
 */
export function planRosterImport({ rows, existing, knownNumbers = [], decisions = {}, batchSize = MAX_ROSTER_BATCH, idFactory = newId, opIdFactory = newOperationId }) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_ROSTER_BATCH) throw invalid(`批次大小必須是 1–${MAX_ROSTER_BATCH} 的整數`);
  if (!Array.isArray(rows)) throw invalid('rows 必須是陣列');
  if (!Array.isArray(existing)) throw invalid('existing 必須是陣列');
  if (!Array.isArray(knownNumbers)) throw invalid('knownNumbers 必須是陣列');
  const errors = [];
  const pending = [];
  const duplicates = [];
  const items = [];
  const isActive = (e) => (e.status ?? 'active') === 'active';
  const seatOwner = new Map(existing.filter(isActive).map((e) => [e.seatNo, e]));
  const activeStudents = new Map(existing.filter(isActive).map((e) => [e.studentId, e]));
  const byNumber = new Map();
  for (const e of existing) if (e.studentNumber) byNumber.set(e.studentNumber, e.studentId);
  for (const k of knownNumbers) if (k.studentNumber) byNumber.set(k.studentNumber, k.studentId);
  const seenSeats = new Map();
  const seenNumbers = new Map();

  rows.forEach((row, index) => {
    const name = typeof row.displayName === 'string' ? row.displayName.trim() : row.displayName;
    const number = row.studentNumber ?? null;
    if (isBlank(name)) errors.push({ index, code: RosterIssue.BLANK_NAME });
    if (!Number.isInteger(row.seatNo) || row.seatNo < 1 || row.seatNo > 999) {
      errors.push({ index, code: RosterIssue.INVALID_SEAT });
      return;
    }
    if (seenSeats.has(row.seatNo)) {
      errors.push({ index, code: RosterIssue.DUPLICATE_SEAT_IN_SOURCE, otherIndex: seenSeats.get(row.seatNo) });
      return;
    }
    seenSeats.set(row.seatNo, index);
    if (number !== null) {
      if (typeof number !== 'string' || !STUDENT_NUMBER.test(number)) { errors.push({ index, code: RosterIssue.INVALID_NUMBER }); return; }
      if (seenNumbers.has(number)) { errors.push({ index, code: RosterIssue.DUPLICATE_NUMBER_IN_SOURCE, otherIndex: seenNumbers.get(number) }); return; }
      seenNumbers.set(number, index);
      // 有學號：同學號＝同一位學生（D-44）；不重複建立
      const sid = byNumber.get(number);
      if (sid) {
        const here = activeStudents.get(sid);
        if (here && here.seatNo === row.seatNo) duplicates.push({ index, code: RosterIssue.ALREADY_IN_ROSTER, studentId: sid });
        else if (here) duplicates.push({ index, code: RosterIssue.SAME_PERSON_SEAT_DIFFERS, studentId: sid, currentSeatNo: here.seatNo });
        else duplicates.push({ index, code: RosterIssue.EXISTING_STUDENT, studentId: sid });
        return;
      }
    } else {
      // 沒有學號：座號或姓名與本班名冊相同（含停用的學生）→ 逐筆由老師決定，不自動推定（D-44）
      const candidates = existing.filter((e) => (isActive(e) && e.seatNo === row.seatNo) || (!isBlank(name) && e.displayName === name));
      if (candidates.length) {
        const d = decisions[index];
        if (d !== 'same' && d !== 'different') {
          pending.push({ index, code: RosterIssue.NEEDS_DECISION, candidates: candidates.map((e) => ({ studentId: e.studentId, seatNo: e.seatNo, displayName: e.displayName, status: e.status ?? 'active' })) });
          return;
        }
        if (d === 'same') {
          duplicates.push({ index, code: RosterIssue.SAME_PERSON, studentId: candidates[0].studentId });
          return;
        }
      }
    }
    const occupant = seatOwner.get(row.seatNo);
    if (occupant) { errors.push({ index, code: RosterIssue.SEAT_TAKEN, studentId: occupant.studentId }); return; }
    if (!isBlank(name)) items.push({ studentId: idFactory('S'), enrollmentId: idFactory('E'), seatNo: row.seatNo, displayName: name, studentNumber: number });
  });

  const batches = [];
  if (errors.length === 0 && pending.length === 0) {
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push({ key: `batch-${batches.length + 1}`, operationId: opIdFactory(), items: items.slice(i, i + batchSize) });
    }
  }
  // 整份計畫與呼叫者隔離並深度凍結：批次切分、operationId、學生與在籍 ID、姓名、座號、學號確認後都不能修改（REV-015）
  return immutableCopy({ errors, pending, duplicates, items, batches });
}

/**
 * 產生 createSequence 的 freeze：每批送出前讀最新名冊。
 * @param {{ actor, workspaceId, classId, source, readRoster: (step) => Promise<{ version: number, active: { seatNo: number, studentId: string }[], numbers?: { studentNumber: string, studentId: string }[] }> }} ctx
 *   readRoster(step)：伺服器讀取最新名冊版本、本班在籍座號，以及這一批學號在空間中的擁有者（numbers）
 */
export function rosterBatchFreezer({ actor, workspaceId, classId, source, readRoster }) {
  if (!actor || typeof actor.uid !== 'string' || !actor.uid) throw invalid('缺少操作者');
  if (typeof workspaceId !== 'string' || !workspaceId) throw invalid('缺少 workspaceId');
  if (typeof classId !== 'string' || !classId) throw invalid('缺少 classId');
  if (!SOURCES.includes(source)) throw invalid('source 不在清單中');
  if (typeof readRoster !== 'function') throw invalid('缺少 readRoster');
  const scope = immutableCopy({ actor: { uid: actor.uid, email: actor.email ?? null }, workspaceId, classId, source });
  return async (step) => {
    const latest = await readRoster(step);
    if (!latest || !Number.isInteger(latest.version) || latest.version < 0 || !Array.isArray(latest.active)) {
      throw invalid('最新名冊格式錯誤');
    }
    const seatOwner = new Map(latest.active.map((e) => [e.seatNo, e.studentId]));
    const numberOwner = new Map((latest.numbers ?? []).map((x) => [x.studentNumber, x.studentId]));
    for (const item of step.meta.items) {
      const owner = seatOwner.get(item.seatNo);
      if (owner && owner !== item.studentId) return { status: SubmitStatus.CONFLICT, code: RosterIssue.SEAT_TAKEN };
      // 學號在預覽之後被其他學生使用（其他分頁、其他班的匯入）：這一批不送出，避免重複的學生身分（D-44、D-62）
      const numOwner = item.studentNumber ? numberOwner.get(item.studentNumber) : null;
      if (numOwner && numOwner !== item.studentId) return { status: SubmitStatus.CONFLICT, code: RosterIssue.NUMBER_TAKEN };
    }
    // expectedVersion 在第一次送出前取得（D-40），命令凍結後不再改變
    return {
      command: rosterAdd({
        actor: scope.actor, workspaceId: scope.workspaceId, classId: scope.classId, source: scope.source,
        items: step.meta.items, expectedVersion: latest.version, operationId: step.meta.operationId,
      }),
    };
  };
}

/** 計畫的 batches → createSequence 的 steps */
export function rosterSteps(plan) {
  return immutableCopy(plan.batches.map((b) => ({ key: b.key, meta: { operationId: b.operationId, items: b.items } })));
}
