// 名冊匯入計畫（HANDOFF §4.1 REV-010；D-40 每批最多 4 人）。不依賴 Firebase SDK。
//
// planRosterImport：確認匯入時一次凍結整個計畫——批次切分、每批 operationId、學生 ID、在籍 ID。
// rosterBatchFreezer：每批送出前讀最新名冊，以最新版本為 expectedVersion，並再檢查座號、學號與身分辨識；
//   座號被別人（不是本計畫已完成的學生）占用、學號已屬於其他學生或有多位擁有者（REV-050）、
//   沒有學號的列的候選人與老師確認時不同（REV-045）：這一批標為衝突，不送出。
import { MAX_ROSTER_BATCH, newOperationId, rosterAdd } from './commands.js';
import { DataError, DataErrorCode, SubmitStatus } from './errors.js';
import { immutableCopy } from './values.js';
import { normalizeNameForMatch } from './names.js';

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
  NEEDS_DECISION: 'NEEDS_DECISION', // 沒有學號，座號或姓名與名冊（或同一份來源前面的列）相同：由老師選「同一人／不同人」
  NAME_TOO_LONG: 'NAME_TOO_LONG', // 姓名超過 50 字（Rules 的上限；PR #15 REV-048）
  // 同一個學號在伺服器上屬於多位不同的學生（既有資料不一致；PR #15 REV-050）：不挑第一位或最後一位、不建立新的學生
  NUMBER_AMBIGUOUS: 'NUMBER_AMBIGUOUS',
  // 送出前的重新辨識（PR #15 REV-045）：沒有學號的列，候選人（同名的學生）與老師確認時不同，需要重新確認
  IDENTITY_CHANGED: 'IDENTITY_CHANGED',
  // 不新增的列（duplicates）
  ALREADY_IN_ROSTER: 'ALREADY_IN_ROSTER', // 同一位學生已在本班、座號相同
  SAME_PERSON_SEAT_DIFFERS: 'SAME_PERSON_SEAT_DIFFERS', // 同一位學生已在本班、座號不同：只列出，不自動調整（D-61）
  EXISTING_STUDENT: 'EXISTING_STUDENT', // 同學號的學生已在空間中（其他班或已停用）：不重複建立（恢復在籍屬 W1-B，D-64）
  SAME_PERSON: 'SAME_PERSON', // 老師選「同一人」：不新增
});

const newId = (prefix) => `${prefix}-${globalThis.crypto.randomUUID()}`;
export const STUDENT_NUMBER = /^[A-Za-z0-9]{1,20}$/; // D-62（與 Rules 的 studentNumberOk 相同）
export const MAX_NAME_LENGTH = 50; // 與 Rules 的 nonBlank(displayName, 50) 相同

/**
 * 身分辨識的候選人鍵（PR #15 REV-045）：學生 ID、在籍狀態與座號。
 * 沒有學號的列，老師的決定只綁定確認時的這一組鍵；送出前重新讀到的鍵不同＝需要重新確認。
 */
export const candidateKey = (e) => `${e.studentId}|${e.status ?? 'active'}|${e.seatNo}`;
const sameKeys = (a, b) => a.length === b.length && [...a].sort().every((x, k) => x === [...b].sort()[k]);

/**
 * 預覽決定的簽章（PR #15 REV-045-R2）：老師在畫面上看到的候選人。既有學生＝`student:studentId|status|seatNo`；
 * 同一份來源中前面的列（還沒有寫入）＝`row:來源列索引`（穩定，不用每次規劃產生的 UUID）。
 * 送出時的候選人鍵（identity）改用實際的 studentId（來源列對應到計畫中那一列的 studentId），兩者一一對應。
 */
const previewKey = (c) => (c.rowIndex !== undefined ? `row:${c.rowIndex}` : `student:${candidateKey(c)}`);
const signatureOf = (candidates) => candidates.map(previewKey).sort().join('\n');

/**
 * 老師的決定（同一人／不同人）綁定當下的候選人。pendingEntry：planRosterImport 回傳的 pending 項目。
 * @returns {{ choice: 'same'|'different', sig: string }}
 */
export function bindDecision(pendingEntry, choice) {
  if (choice !== 'same' && choice !== 'different') throw invalid('choice 必須是 same 或 different');
  if (!pendingEntry || typeof pendingEntry.sig !== 'string') throw invalid('缺少候選人簽章');
  return Object.freeze({ choice, sig: pendingEntry.sig });
}

/** 學號 → 擁有者（學生 ID 的集合）；同一位學生重複出現不算不一致（REV-050） */
function ownersByNumber(lists) {
  const m = new Map();
  for (const list of lists) {
    for (const x of list) {
      if (!x?.studentNumber) continue;
      if (!m.has(x.studentNumber)) m.set(x.studentNumber, new Set());
      m.get(x.studentNumber).add(x.studentId);
    }
  }
  return m;
}

/**
 * 匯入計畫（REV-010、REV-020、D-44、D-61、D-62）。確認時一次凍結：批次切分、每批 operationId、學生與在籍 ID。
 * @param {{
 *   rows: { seatNo: number, displayName: string, studentNumber?: string|null }[],
 *   existing: { seatNo: number, displayName: string, studentId: string, studentNumber?: string|null, status?: string }[],
 *   knownNumbers?: { studentNumber: string, studentId: string }[],
 *   decisions?: Record<number, { choice: 'same'|'different', sig: string }>,
 *   batchSize?: number, idFactory?: (prefix: string) => string, opIdFactory?: () => string }} input
 *   existing：本班的在籍（含停用；status 省略＝active）與學生的姓名、學號，以伺服器讀取取得
 *   knownNumbers：空間中已有這些學號的學生（任何班、任何狀態），以伺服器讀取取得（D-62）
 *   decisions：沒有學號、座號或姓名與名冊相同的列，老師的選擇（以 rows 的索引為鍵；bindDecision 綁定候選人）。
 *   候選人與綁定時不同（前面的列改變、預覽資料更新）＝決定失效，該列回到 pending（stale: true）；
 *   沒有綁定的決定（例如只有文字）不接受。不再需要決定的列（沒有候選人）不使用決定。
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
  const byNumber = ownersByNumber([existing, knownNumbers]);
  const seenSeats = new Map();
  const seenNumbers = new Map();

  rows.forEach((row, index) => {
    const name = typeof row.displayName === 'string' ? row.displayName.trim() : row.displayName;
    // 同名的比對以比對表示（D-65）；儲存的姓名是 name（原始文字）
    const key = isBlank(name) ? '' : normalizeNameForMatch(name);
    const sameName = (n) => key !== '' && normalizeNameForMatch(n) === key;
    const number = row.studentNumber ?? null;
    if (isBlank(name)) errors.push({ index, code: RosterIssue.BLANK_NAME });
    else if (name.length > MAX_NAME_LENGTH) { errors.push({ index, code: RosterIssue.NAME_TOO_LONG }); return; }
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
      const owners = byNumber.get(number);
      if (owners && owners.size > 1) {
        // 既有資料中同一個學號屬於多位學生：不能判斷是誰，擋下（REV-050）
        errors.push({ index, code: RosterIssue.NUMBER_AMBIGUOUS, studentIds: [...owners].sort() });
        return;
      }
      const sid = owners ? [...owners][0] : null;
      if (sid) {
        const here = activeStudents.get(sid);
        if (here && here.seatNo === row.seatNo) duplicates.push({ index, code: RosterIssue.ALREADY_IN_ROSTER, studentId: sid });
        else if (here) duplicates.push({ index, code: RosterIssue.SAME_PERSON_SEAT_DIFFERS, studentId: sid, currentSeatNo: here.seatNo });
        else duplicates.push({ index, code: RosterIssue.EXISTING_STUDENT, studentId: sid });
        return;
      }
    } else {
      // 沒有學號：座號或姓名與本班名冊相同（含停用的學生）→ 逐筆由老師決定，不自動推定（D-44）。
      // 同一份來源前面已排入新增的同名列也是候選人（REV-045：不忽略、也不自動當成同一人）
      const candidates = [
        ...existing.filter((e) => (isActive(e) && e.seatNo === row.seatNo) || sameName(e.displayName)),
        ...(isBlank(name) ? [] : items.filter((x) => sameName(x.displayName)).map((x) => ({ studentId: x.studentId, seatNo: x.seatNo, displayName: x.displayName, status: 'active', rowIndex: x.rowIndex }))),
      ];
      if (candidates.length) {
        const shown = candidates.map((e) => ({ studentId: e.studentId, seatNo: e.seatNo, displayName: e.displayName, status: e.status ?? 'active', ...(e.rowIndex !== undefined ? { rowIndex: e.rowIndex } : {}) }));
        const sig = signatureOf(shown);
        const given = decisions[index];
        const valid = given && typeof given === 'object' && (given.choice === 'same' || given.choice === 'different') && given.sig === sig;
        if (!valid) {
          // 沒有決定，或決定時的候選人與現在不同（REV-045-R2）：需要老師（重新）確認
          pending.push({ index, code: RosterIssue.NEEDS_DECISION, candidates: shown, sig, stale: !!(given && typeof given === 'object' && given.sig !== sig) });
          return;
        }
        const d = given.choice;
        if (d === 'same') {
          duplicates.push({ index, code: RosterIssue.SAME_PERSON, studentId: candidates[0].studentId });
          return;
        }
      }
    }
    const occupant = seatOwner.get(row.seatNo);
    if (occupant) { errors.push({ index, code: RosterIssue.SEAT_TAKEN, studentId: occupant.studentId }); return; }
    if (isBlank(name)) return;
    // 沒有學號的列：記錄確認時的候選人（本班未結束的同名在籍＋同一份來源前面的同名列；REV-045）
    const identity = number === null
      ? [...existing.filter((e) => sameName(e.displayName)), ...items.filter((x) => sameName(x.displayName))].map(candidateKey).sort()
      : null;
    items.push({ studentId: idFactory('S'), enrollmentId: idFactory('E'), seatNo: row.seatNo, displayName: name, studentNumber: number, identity, rowIndex: index });
  });

  const batches = [];
  if (errors.length === 0 && pending.length === 0) {
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push({ key: `batch-${batches.length + 1}`, operationId: opIdFactory(), items: items.slice(i, i + batchSize).map(({ rowIndex, ...x }) => x) });
    }
  }
  // 整份計畫與呼叫者隔離並深度凍結：批次切分、operationId、學生與在籍 ID、姓名、座號、學號確認後都不能修改（REV-015）
  return immutableCopy({ errors, pending, duplicates, items: items.map(({ rowIndex, ...x }) => x), batches });
}

/**
 * 產生 createSequence 的 freeze：每批送出前讀最新名冊。
 * @param {{ actor, workspaceId, classId, source, readRoster: (step, ctx) => Promise<{ version: number, active: { seatNo: number, studentId: string }[],
 *   numbers?: { studentNumber: string, studentId: string }[], named?: { studentId: string, seatNo: number, status: string, displayName: string }[] }> }} ctx
 *   readRoster(step, ctx)：伺服器讀取最新名冊版本、本班在籍座號、這一批學號在空間中的擁有者（numbers），
 *   以及本班未結束、與這一批姓名相同的在籍（named；REV-045）。ctx.read 是序列所屬工作階段的讀取（REV-044）
 */
export function rosterBatchFreezer({ actor, workspaceId, classId, source, readRoster }) {
  if (!actor || typeof actor.uid !== 'string' || !actor.uid) throw invalid('缺少操作者');
  if (typeof workspaceId !== 'string' || !workspaceId) throw invalid('缺少 workspaceId');
  if (typeof classId !== 'string' || !classId) throw invalid('缺少 classId');
  if (!SOURCES.includes(source)) throw invalid('source 不在清單中');
  if (typeof readRoster !== 'function') throw invalid('缺少 readRoster');
  const scope = immutableCopy({ actor: { uid: actor.uid, email: actor.email ?? null }, workspaceId, classId, source });
  return async (step, ctx) => {
    const latest = await readRoster(step, ctx);
    const needsNames = step.meta.items.some((x) => Array.isArray(x.identity));
    if (!latest || !Number.isInteger(latest.version) || latest.version < 0 || !Array.isArray(latest.active)
      || (needsNames && !Array.isArray(latest.named))) {
      throw invalid('最新名冊格式錯誤');
    }
    const seatOwner = new Map(latest.active.map((e) => [e.seatNo, e.studentId]));
    const numberOwners = ownersByNumber([latest.numbers ?? []]);
    const items = step.meta.items;
    for (const [k, item] of items.entries()) {
      const owner = seatOwner.get(item.seatNo);
      if (owner && owner !== item.studentId) return { status: SubmitStatus.CONFLICT, code: RosterIssue.SEAT_TAKEN };
      // 學號在預覽之後被其他學生使用（其他分頁、其他班的匯入）：這一批不送出，避免重複的學生身分（D-44、D-62）；
      // 有多位擁有者（不論其中是否包括這一列）＝不一致，不送出（REV-050）
      const owners = item.studentNumber ? numberOwners.get(item.studentNumber) : null;
      if (owners && owners.size > 1) return { status: SubmitStatus.CONFLICT, code: RosterIssue.NUMBER_AMBIGUOUS };
      if (owners && !owners.has(item.studentId)) return { status: SubmitStatus.CONFLICT, code: RosterIssue.NUMBER_TAKEN };
      // 沒有學號：以最新名冊重新找候選人（本班未結束的同名在籍＋這一批前面的同名列），與確認時不同＝需要重新確認（REV-045）
      if (Array.isArray(item.identity)) {
        const key = normalizeNameForMatch(item.displayName);
        const same = (n) => normalizeNameForMatch(n) === key;
        const now = [
          ...latest.named.filter((e) => same(e.displayName) && e.status !== 'ended' && e.studentId !== item.studentId),
          ...items.slice(0, k).filter((x) => same(x.displayName)),
        ].map(candidateKey);
        if (!sameKeys(now, item.identity)) return { status: SubmitStatus.CONFLICT, code: RosterIssue.IDENTITY_CHANGED };
      }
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
