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
  ALREADY_IN_ROSTER: 'ALREADY_IN_ROSTER',
});

const newId = (prefix) => `${prefix}-${globalThis.crypto.randomUUID()}`;

/**
 * @param {{ rows: { seatNo: number, displayName: string }[], existing: { seatNo: number, displayName: string, studentId: string }[],
 *           batchSize?: number, idFactory?: (prefix: string) => string, opIdFactory?: () => string }} input
 *   existing：目前在籍（status == 'active'）的名冊
 * @returns {{ errors: object[], duplicates: object[], items: object[], batches: { key: string, operationId: string, items: object[] }[] }}
 */
export function planRosterImport({ rows, existing, batchSize = MAX_ROSTER_BATCH, idFactory = newId, opIdFactory = newOperationId }) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_ROSTER_BATCH) throw invalid(`批次大小必須是 1–${MAX_ROSTER_BATCH} 的整數`);
  if (!Array.isArray(rows)) throw invalid('rows 必須是陣列');
  if (!Array.isArray(existing)) throw invalid('existing 必須是陣列');
  const errors = [];
  const duplicates = [];
  const items = [];
  const bySeat = new Map(existing.map((e) => [e.seatNo, e]));
  const seenSeats = new Map();

  rows.forEach((row, index) => {
    const name = typeof row.displayName === 'string' ? row.displayName.trim() : row.displayName;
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
    const current = bySeat.get(row.seatNo);
    if (current) {
      // 同座號同姓名＝重新匯入相同資料：提示重複、不重建（SPEC §5 第 5 項）
      if (current.displayName === name) duplicates.push({ index, code: RosterIssue.ALREADY_IN_ROSTER, studentId: current.studentId });
      else errors.push({ index, code: RosterIssue.SEAT_TAKEN, studentId: current.studentId });
      return;
    }
    if (!isBlank(name)) items.push({ studentId: idFactory('S'), enrollmentId: idFactory('E'), seatNo: row.seatNo, displayName: name });
  });

  const batches = [];
  if (errors.length === 0) {
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push({ key: `batch-${batches.length + 1}`, operationId: opIdFactory(), items: items.slice(i, i + batchSize) });
    }
  }
  // 整份計畫與呼叫者隔離並深度凍結：批次切分、operationId、學生與在籍 ID、姓名、座號確認後都不能修改（REV-015）
  return immutableCopy({ errors, duplicates, items, batches });
}

/**
 * 產生 createSequence 的 freeze：每批送出前讀最新名冊。
 * @param {{ actor, workspaceId, classId, source, readRoster: () => Promise<{ version: number, active: { seatNo: number, studentId: string }[] }> }} ctx
 */
export function rosterBatchFreezer({ actor, workspaceId, classId, source, readRoster }) {
  if (!actor || typeof actor.uid !== 'string' || !actor.uid) throw invalid('缺少操作者');
  if (typeof workspaceId !== 'string' || !workspaceId) throw invalid('缺少 workspaceId');
  if (typeof classId !== 'string' || !classId) throw invalid('缺少 classId');
  if (!SOURCES.includes(source)) throw invalid('source 不在清單中');
  if (typeof readRoster !== 'function') throw invalid('缺少 readRoster');
  const scope = immutableCopy({ actor: { uid: actor.uid, email: actor.email ?? null }, workspaceId, classId, source });
  return async (step) => {
    const latest = await readRoster();
    if (!latest || !Number.isInteger(latest.version) || latest.version < 0 || !Array.isArray(latest.active)) {
      throw invalid('最新名冊格式錯誤');
    }
    const seatOwner = new Map(latest.active.map((e) => [e.seatNo, e.studentId]));
    for (const item of step.meta.items) {
      const owner = seatOwner.get(item.seatNo);
      if (owner && owner !== item.studentId) return { status: SubmitStatus.CONFLICT, code: RosterIssue.SEAT_TAKEN };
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
