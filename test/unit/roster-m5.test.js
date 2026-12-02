// M5 名冊（單元）：來源解析（D-59、D-60、D-62）、D-44 比對與計畫、名冊重新讀取的目標判斷（前置文件 §12）。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as C from '../../web/src/data/commands.js';
import { RosterIssue, planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import {
  MAX_ROWS, ParseIssue, checkFile, decodeText, detectColumns, parseCsv, parsePasted, parseSeat, parseStudentNumber, toRosterRows,
} from '../../web/src/data/roster-parse.js';
import { rereadStatus, targetsOf, targetsOfAll } from '../../web/src/ui/reread-targets.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { decisionsFor } from './support/roster-decide.js';

const actor = { uid: 'uid-a', email: 'a@example.test' };

describe('來源解析', () => {
  it('貼上：Tab、逗號、空白分隔；空白列略過', () => {
    assert.deepEqual(parsePasted('1\t王小明\t0012\n\n2,李小華\n3 陳小美 A01'), [['1', '王小明', '0012'], [], ['2', '李小華'], ['3', '陳小美', 'A01']]);
  });
  it('CSV：雙引號、跳脫、欄內逗號與換行、CRLF', () => {
    assert.deepEqual(parseCsv('座號,姓名\r\n1,"王,小明"\r\n2,"李""小""華"\n3,"陳\n小美"'), [['座號', '姓名'], ['1', '王,小明'], ['2', '李"小"華'], ['3', '陳\n小美']]);
  });
  it('D-59：UTF-8（含 BOM）優先；不是合法 UTF-8 時改用 Big5', () => {
    const utf8 = new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode('座號,姓名')]);
    assert.deepEqual(decodeText(utf8), { text: '座號,姓名', encoding: 'utf-8' });
    const big5 = new Uint8Array([0xAE, 0x79, 0xB8, 0xB9, 0x2C, 0xA9, 0x6D, 0xA6, 0x57]); // 「座號,姓名」的 Big5
    assert.deepEqual(decodeText(big5), { text: '座號,姓名', encoding: 'big5' });
  });
  it('欄位對應：依標題（任意順序）；沒有標題時依位置', () => {
    assert.deepEqual(detectColumns([['姓名', '學號', '座號'], ['王', '1', '2']]), { hasHeader: true, seat: 2, name: 0, number: 1 });
    assert.deepEqual(detectColumns([['1', '王小明'], ['2', '李']]), { hasHeader: false, seat: 0, name: 1, number: null });
    assert.deepEqual(detectColumns([['1', '王小明', '0012']]), { hasHeader: false, seat: 0, name: 1, number: 2 });
  });
  it('座號：全形數字轉半形；非 1–999 的整數＝NaN', () => {
    assert.equal(parseSeat('０７'), 7);
    assert.equal(parseSeat(' 12 '), 12);
    assert.ok(Number.isNaN(parseSeat('1.5')));
    assert.ok(Number.isNaN(parseSeat('')));
  });
  it('D-62：學號一律文字（保留開頭的 0、數字也轉文字、全形轉半形）；空白＝null', () => {
    assert.equal(parseStudentNumber('0012345'), '0012345');
    assert.equal(parseStudentNumber(12345), '12345');
    assert.equal(parseStudentNumber('Ａ０１'), 'A01');
    assert.equal(parseStudentNumber('  '), null);
    assert.equal(parseStudentNumber(null), null);
  });
  it('toRosterRows：略過標題與空白列、列號對應來源；學號長度不一致時提醒（D-62）', () => {
    const t = [['座號', '姓名', '學號'], ['1', '王', '0012'], [], ['2', '李', '12']];
    const r = toRosterRows(t, detectColumns(t));
    assert.deepEqual(r.rows, [{ rowNo: 2, seatNo: 1, displayName: '王', studentNumber: '0012' }, { rowNo: 4, seatNo: 2, displayName: '李', studentNumber: '12' }]);
    assert.deepEqual(r.warnings, [{ code: 'NUMBER_LENGTH_VARIES', lengths: [2, 4] }]);
  });
  it('D-60：超過 200 人、檔案超過 2 MB、.xls 不支援', () => {
    const t = Array.from({ length: MAX_ROWS + 1 }, (_, i) => [String(i + 1), `生${i}`]);
    assert.deepEqual(toRosterRows(t, detectColumns(t)).issues.map((x) => x.code), [ParseIssue.TOO_MANY_ROWS]);
    assert.equal(checkFile({ name: 'a.csv', size: 2 * 1024 * 1024 + 1 }).code, ParseIssue.FILE_TOO_LARGE);
    assert.equal(checkFile({ name: 'a.xlsx', size: 10 }), null);
    assert.deepEqual(checkFile({ name: 'a.XLS', size: 10 }), { code: ParseIssue.UNSUPPORTED_FILE, hint: 'xls' });
  });
});

describe('D-44 比對與計畫', () => {
  const existing = [
    { seatNo: 1, displayName: '甲', studentId: 'S1', studentNumber: 'A1', status: 'active' },
    { seatNo: 2, displayName: '乙', studentId: 'S2', studentNumber: null, status: 'active' },
    { seatNo: 3, displayName: '丙', studentId: 'S3', studentNumber: null, status: 'inactive' },
  ];
  const plan = (rows, o = {}) => planRosterImport({ rows, existing, ...o });

  it('有學號：同學號＝同一人（座號相同＝已在名冊；座號不同＝只列出不調整，D-61；在其他班或停用＝不重複建立）', () => {
    const p = plan([
      { seatNo: 1, displayName: '甲', studentNumber: 'A1' },
      { seatNo: 9, displayName: '甲（新座號）', studentNumber: 'A1x' },
    ], { knownNumbers: [{ studentNumber: 'A1x', studentId: 'S-other-class' }] });
    assert.deepEqual(p.duplicates.map((d) => d.code), [RosterIssue.ALREADY_IN_ROSTER, RosterIssue.EXISTING_STUDENT]);
    const moved = plan([{ seatNo: 7, displayName: '甲', studentNumber: 'A1' }]);
    assert.deepEqual(moved.duplicates, [{ index: 0, code: RosterIssue.SAME_PERSON_SEAT_DIFFERS, studentId: 'S1', currentSeatNo: 1 }]);
    assert.equal(moved.items.length, 0);
  });

  it('沒有學號：座號或姓名相同（含停用的學生）＝等老師選擇；不自動推定', () => {
    const p = plan([{ seatNo: 2, displayName: '新同學' }, { seatNo: 8, displayName: '丙' }, { seatNo: 9, displayName: '丁' }]);
    assert.deepEqual(p.pending.map((x) => x.index), [0, 1]);
    assert.equal(p.pending[1].candidates[0].status, 'inactive');
    assert.equal(p.batches.length, 0);
    const three = [{ seatNo: 2, displayName: '新同學' }, { seatNo: 8, displayName: '丙' }, { seatNo: 9, displayName: '丁' }];
    // PR #15 第 2 輪（REV-045-R2）預期變更：決定以 bindDecision 綁定候選人（原本是文字 'same'／'different'）
    const decided = plan(three, { decisions: decisionsFor({ rows: three, existing }, { 0: 'different', 1: 'same' }) });
    assert.deepEqual(decided.errors.map((e) => [e.index, e.code]), [[0, RosterIssue.SEAT_TAKEN]]); // 不同人但座號被占用
    assert.deepEqual(decided.duplicates.map((d) => d.code), [RosterIssue.SAME_PERSON]);
  });

  it('學號格式錯誤、來源中重複學號；新學生帶學號', () => {
    const bad = plan([{ seatNo: 10, displayName: '戊', studentNumber: 'A-1' }, { seatNo: 11, displayName: '己', studentNumber: 'Z9' }, { seatNo: 12, displayName: '庚', studentNumber: 'Z9' }]);
    assert.deepEqual(bad.errors.map((e) => e.code), [RosterIssue.INVALID_NUMBER, RosterIssue.DUPLICATE_NUMBER_IN_SOURCE]);
    const ok = plan([{ seatNo: 10, displayName: '戊', studentNumber: '007' }]);
    assert.equal(ok.items[0].studentNumber, '007');
    assert.equal(ok.batches.length, 1);
  });

  it('freezer：學號在預覽後被其他學生使用＝這批衝突（NUMBER_TAKEN），不送出', async () => {
    const p = planRosterImport({ rows: [{ seatNo: 30, displayName: '甲', studentNumber: 'Q1' }], existing: [] });
    const [step] = rosterSteps(p);
    const freeze = rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'import', readRoster: async () => ({ version: 3, active: [], numbers: [{ studentNumber: 'Q1', studentId: 'someone-else' }] }) });
    assert.deepEqual(await freeze(step), { status: SubmitStatus.CONFLICT, code: RosterIssue.NUMBER_TAKEN });
    const ok = await rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'import', readRoster: async () => ({ version: 3, active: [], numbers: [] }) })(step);
    assert.equal(ok.command.intent.items[0].studentNumber, 'Q1');
  });
});

describe('前置文件 §12：名冊重新讀取的目標', () => {
  const w = 'ws_a';
  const add = (c, n) => C.rosterAdd({ actor, workspaceId: w, classId: c, source: 'import', items: [{ studentId: `S${n}`, enrollmentId: `E${n}`, seatNo: n, displayName: `生${n}` }], expectedVersion: n });
  const cache = (o) => new Map(Object.entries(o).map(([k, status]) => [k, { status }]));

  it('多批（同一班）＝一個目標；批次順序反轉結果相同', () => {
    const a = targetsOfAll([add('c1', 1), add('c1', 2), add('c1', 3)]);
    const b = targetsOfAll([add('c1', 3), add('c1', 2), add('c1', 1)]);
    assert.deepEqual(a, b);
    assert.deepEqual(a, [{ id: 'roster:c1', keys: [`roster:${w}:c1`], href: `#/classes/${w}/c1/roster` }]);
  });

  it('只有完整名冊讀取才算；單一學生、單一在籍、其他班、其他空間都不算', () => {
    const t = targetsOf(add('c1', 1));
    assert.equal(rereadStatus(t, cache({ [`student:${w}:S1`]: 'ok', [`enrollment:${w}:E1`]: 'ok', [`classes:${w}`]: 'ok' })).state, 'elsewhere');
    assert.equal(rereadStatus(t, cache({ [`roster:${w}:c2`]: 'ok', 'roster:ws_b:c1': 'ok' })).state, 'elsewhere');
    assert.equal(rereadStatus(t, cache({ [`roster:${w}:c1`]: 'loading' })).state, 'loading');
    assert.equal(rereadStatus(t, cache({ [`roster:${w}:c1`]: 'error' })).state, 'failed');
    assert.equal(rereadStatus(t, cache({ [`roster:${w}:c1`]: 'ok' })).state, 'ok');
  });

  it('停用與調整座號也以完整名冊為目標', () => {
    const d = C.rosterDeactivate({ actor, workspaceId: w, classId: 'c1', enrollmentId: 'E1', expectedVersion: 2 });
    const s = C.rosterChangeSeat({ actor, workspaceId: w, classId: 'c1', oldEnrollmentId: 'E1', newEnrollmentId: 'E9', studentId: 'S1', newSeatNo: 9, expectedVersion: 2 });
    assert.deepEqual(targetsOf(d), targetsOf(s));
    assert.deepEqual(targetsOf(d)[0].keys, [`roster:${w}:c1`]);
  });
});

describe('Excel（D-58：read-excel-file；D-62：學號以文字讀取）', async () => {
  const { readSheet } = await import('read-excel-file/node');
  const { readXlsxTable } = await import('../../web/src/data/roster-excel.js');
  const { buildXlsx } = await import('../support/xlsx.js');
  it('文字儲存格的學號保留開頭的 0；數字儲存格以原始文字讀取（不轉成數字）；空白儲存格＝空字串', async () => {
    const buf = buildXlsx([['座號', '姓名', '學號'], [{ n: '1' }, '王小明（虛構）', '0012345'], [{ n: '2' }, '李小華（虛構）', { n: '12346' }], [{ n: '3' }, '陳小美（虛構）', null]]);
    const { table, numericCells } = await readXlsxTable(buf, readSheet); // PR #15 REV-048：另外回傳數字儲存格的位置
    assert.deepEqual(table.slice(0, 3), [['座號', '姓名', '學號'], ['1', '王小明（虛構）', '0012345'], ['2', '李小華（虛構）', '12346']]);
    const r = toRosterRows(table, detectColumns(table), { numericCells });
    assert.deepEqual(r.rows.map((x) => [x.seatNo, x.studentNumber]), [[1, '0012345'], [2, '12346'], [3, null]]);
    // 數字格式的學號可能少了開頭的 0：提醒（PR #15 REV-048：另外警告數字儲存格的列）
    assert.deepEqual(r.warnings, [{ code: 'NUMBER_LENGTH_VARIES', lengths: [5, 7] }, { code: 'NUMERIC_STUDENT_NUMBER', rowNos: [3] }]);
  });
});
