// PR #15 第 1 輪審查（REV-044～REV-050）的單元反例：先在 Reviewed Head 43ceff9 上失敗，修正後通過。
// 全部是虛構資料；Excel 樣本是程式產生的 OOXML（test/support/xlsx.js），不是 Excel 存出的檔案。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase } from '../../web/src/app/session.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { RosterIssue, planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import * as Parse from '../../web/src/data/roster-parse.js';

const { ParseIssue, detectColumns, toRosterRows } = Parse;
const readCsv = (...a) => Parse.readCsv(...a); // 修正前沒有這個函式：個別測試失敗，不讓整個檔案無法載入
import { A, B, harness, tick, until } from './support/session-harness.js';
import { decisionsFor } from './support/roster-decide.js';

const wsOf = (u) => `ws_${u.uid}`;
const rows = (n, withNumber = true) => Array.from({ length: n }, (_, k) => ({ seatNo: k + 1, displayName: `生${k + 1}（虛構）`, studentNumber: withNumber ? `N${k + 1}` : null }));
const empty = (version = 0) => ({ version, active: [], numbers: [], named: [] });
async function readyAs(h, u) {
  h.emit(u);
  await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === u.uid);
}
const settled = (entry) => until(() => entry.op.getState().phase === 'ready');
const start = (h, u, p, readRoster, opts = {}) => h.session.startSequence('roster', '匯入', rosterSteps(p), {
  origin: h.session.origin(), scope: { principalId: u.uid, workspaceId: wsOf(u) }, stopOnFailure: true, ...opts,
  freeze: rosterBatchFreezer({ actor: { uid: u.uid, email: u.email }, workspaceId: wsOf(u), classId: 'C1', source: 'import', readRoster }),
});

describe('REV-044：凍結前的讀取綁定原序列所屬的工作階段（不是頁面的 epoch，也不是目前的全域 context）', () => {
  it('同帳號重新登入恢復後：尚未凍結的批次以新的 Firestore 實例讀取並送出；已凍結的命令（operationId）不變、不重送', async () => {
    const h = harness({ plan: { 'roster.add': [{ status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } }, { status: SubmitStatus.UNKNOWN, code: 'unavailable' }] } });
    await readyAs(h, A);
    const reads = [];
    const p = planRosterImport({ rows: rows(9), existing: [] });
    const { entry } = start(h, A, p, (step, ctx) => ctx.read(async (db) => { reads.push(`${step.key}@${db.id}`); return empty(reads.length - 1); }));
    await settled(entry);
    const frozen = entry.op.getState().snapshot.steps.map((x) => x.command?.operationId ?? null);
    assert.deepEqual(entry.op.getState().snapshot.steps.map((x) => x.status), ['completed', 'unknown', 'pending']); // 保守停止（REV-046）
    h.emit(null); // 被動登出（保留未完成的序列）
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    await readyAs(h, A); // 同一個帳號：新的 Firestore 實例（db 2）
    const back = h.session.getState().operations.find((x) => x.id === entry.id);
    assert.equal(back, entry);
    await back.run();
    assert.deepEqual(reads, ['batch-1@1', 'batch-2@1', 'batch-3@2']);
    assert.deepEqual(back.op.getState().snapshot.steps.map((x) => x.status), ['completed', 'completed', 'completed']);
    assert.deepEqual(back.op.getState().snapshot.steps.slice(0, 2).map((x) => x.command.operationId), frozen.slice(0, 2));
    assert.deepEqual(h.io().filter((x) => x.startsWith('submit')), ['submit:1:roster.add', 'submit:1:roster.add', 'submit:2:roster.add']);
  });

  it('讀取進行中換成 B：晚到的讀取結果不凍結、不送出；之後也不再為舊序列讀取', async () => {
    const h = harness();
    await readyAs(h, A);
    let release;
    let started = 0;
    const p = planRosterImport({ rows: rows(5), existing: [] });
    const { entry } = start(h, A, p, (step, ctx) => ctx.read(() => { started += 1; return new Promise((r) => { release = () => r(empty()); }); }));
    await until(() => started === 1);
    h.emit(B); // M3（REV-023）：隔離後等進行中的 I/O 結束才啟用 B
    await tick();
    release(); // 讀取在 A 已隔離之後才回來（晚到）
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === B.uid);
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(h.io(), []); // 舊序列沒有送出
    assert.equal(entry.op.getState().snapshot.steps[0].command, null); // 沒有凍結
    await entry.run();
    assert.equal(started, 1); // 不屬於目前工作階段：不開始新的讀取
  });

  it('讀取開始前已經不屬於目前工作階段：不開始讀取', async () => {
    const h = harness();
    await readyAs(h, A);
    let started = 0;
    let ctxOf;
    const p = planRosterImport({ rows: rows(1), existing: [] });
    const { entry } = start(h, A, p, async (step, ctx) => { ctxOf = ctx; await new Promise((r) => setTimeout(r, 20)); return ctx.read(() => { started += 1; return empty(); }); });
    await until(() => !!ctxOf);
    await readyAs(h, B);
    await settled(entry);
    assert.equal(started, 0);
    assert.deepEqual(h.io(), []);
  });
});

describe('REV-045：沒有學號的列，每批送出前以伺服器的最新名冊重新辨識（老師的決定只綁定確認時的候選人）', () => {
  const ex = [{ studentId: 'S-old', seatNo: 3, displayName: '甲（虛構）', status: 'active' }];
  it('計畫記錄每一列確認時的候選人；候選人不變＝照常送出；新增候選人＝這一批衝突（IDENTITY_CHANGED），不送出', async () => {
    const one = [{ seatNo: 10, displayName: '甲（虛構）', studentNumber: null }];
    // PR #15 第 2 輪（REV-045-R2）預期變更：決定以 bindDecision 綁定候選人（原本是文字 'same'／'different'）
    const p = planRosterImport({ rows: one, existing: ex, decisions: decisionsFor({ rows: one, existing: ex }, { 0: 'different' }) });
    assert.equal(p.items.length, 1);
    assert.deepEqual(p.items[0].identity, ['S-old|active|3']);
    const freeze = (named) => rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import', readRoster: async () => ({ version: 1, active: [], numbers: [], named }) })(rosterSteps(p)[0]);
    assert.ok((await freeze([{ studentId: 'S-old', seatNo: 3, displayName: '甲（虛構）', status: 'active' }])).command);
    const r = await freeze([{ studentId: 'S-old', seatNo: 3, displayName: '甲（虛構）', status: 'active' }, { studentId: 'S-new', seatNo: 12, displayName: '甲（虛構）', status: 'active' }]);
    assert.deepEqual([r.status, r.code, r.command], [SubmitStatus.CONFLICT, RosterIssue.IDENTITY_CHANGED, undefined]);
    // 候選人的狀態或座號改變（例如被停用）也算變更
    const r2 = await freeze([{ studentId: 'S-old', seatNo: 3, displayName: '甲（虛構）', status: 'inactive' }]);
    assert.equal(r2.code, RosterIssue.IDENTITY_CHANGED);
  });

  it('確認時沒有候選人、送出前出現同名學生：衝突（不是自動新增）', async () => {
    const p = planRosterImport({ rows: [{ seatNo: 10, displayName: '甲（虛構）', studentNumber: null }], existing: [] });
    assert.deepEqual(p.items[0].identity, []);
    const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import', readRoster: async () => ({ version: 1, active: [], numbers: [], named: [{ studentId: 'S-x', seatNo: 12, displayName: '甲（虛構）', status: 'active' }] }) });
    assert.equal((await f(rosterSteps(p)[0])).code, RosterIssue.IDENTITY_CHANGED);
  });

  it('同一份來源中兩列同名、沒有學號：後一列需要老師決定（不忽略、不自動當成同一人）；選「不同人」後，前面批次已完成的那位不算新的候選人', async () => {
    const src = [...rows(4, false), { seatNo: 5, displayName: '生1（虛構）', studentNumber: null }];
    const p0 = planRosterImport({ rows: src, existing: [] });
    assert.deepEqual(p0.pending.map((x) => [x.index, x.code]), [[4, RosterIssue.NEEDS_DECISION]]);
    assert.equal(p0.batches.length, 0);
    const p = planRosterImport({ rows: src, existing: [], decisions: decisionsFor({ rows: src, existing: [] }, { 4: 'different' }) });
    const first = p.items[0];
    assert.deepEqual(p.items[4].identity, [`${first.studentId}|active|1`]);
    const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import', readRoster: async () => ({ version: 1, active: [{ seatNo: 1, studentId: first.studentId }], numbers: [], named: [{ studentId: first.studentId, seatNo: 1, displayName: '生1（虛構）', status: 'active' }] }) });
    assert.ok((await f(rosterSteps(p)[1])).command); // 第 2 批：候選人與確認時相同
  });

  it('同一批中的同名列：前一列（同一批、尚未寫入）也是後一列的候選人，候選人不變＝照常送出', async () => {
    const src = [{ seatNo: 1, displayName: '甲（虛構）', studentNumber: null }, { seatNo: 2, displayName: '甲（虛構）', studentNumber: null }];
    const p = planRosterImport({ rows: src, existing: [], decisions: decisionsFor({ rows: src, existing: [] }, { 1: 'different' }) });
    const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import', readRoster: async () => empty(1) });
    assert.ok((await f(rosterSteps(p)[0])).command);
  });

  it('有學號的列以學號辨識（D-44），不受同名學生影響', async () => {
    const p = planRosterImport({ rows: [{ seatNo: 10, displayName: '甲（虛構）', studentNumber: 'A1' }], existing: [] });
    assert.equal(p.items[0].identity, null);
    const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import', readRoster: async () => ({ version: 1, active: [], numbers: [], named: [{ studentId: 'S-x', seatNo: 12, displayName: '甲（虛構）', status: 'active' }] }) });
    assert.ok((await f(rosterSteps(p)[0])).command);
  });
});

describe('REV-047：送出前的讀取被拒（尚未送出）＝重新確認自己的帳號；只在目前的工作階段', () => {
  const checks = (h) => h.log.filter((x) => x === `check:${A.uid}`).length;
  it('permission-denied／unauthenticated：重新確認帳號；不查詢不存在的收據；後面的批次不開始', async () => {
    for (const code of ['permission-denied', 'unauthenticated']) {
      const h = harness();
      await readyAs(h, A);
      const before = checks(h);
      const p = planRosterImport({ rows: rows(9), existing: [] });
      const { entry } = start(h, A, p, async () => { throw Object.assign(new Error('x'), { code }); });
      await settled(entry);
      await until(() => checks(h) > before);
      assert.deepEqual(entry.op.getState().snapshot.steps.map((x) => [x.status, x.code]), [['not_sent', code], ['pending', null], ['pending', null]]);
      assert.deepEqual(h.io(), []);
    }
  });
  it('離線、額度不足、一般錯誤：不重新確認帳號', async () => {
    for (const code of ['unavailable', 'resource-exhausted', 'internal']) {
      const h = harness();
      await readyAs(h, A);
      const before = checks(h);
      const { entry } = start(h, A, planRosterImport({ rows: rows(5), existing: [] }), async () => { throw Object.assign(new Error('x'), { code }); });
      await settled(entry);
      for (let i = 0; i < 5; i++) await tick();
      assert.equal(checks(h), before, code);
      assert.deepEqual(h.io(), []);
    }
  });
});

describe('REV-048：Excel 學號、欄位對應與 CSV 的驗證', async () => {
  const { readSheet } = await import('read-excel-file/node');
  const { readXlsxTable } = await import('../../web/src/data/roster-excel.js');
  const { buildXlsx } = await import('../support/xlsx.js');
  const xlsxRows = async (cells) => {
    const x = await readXlsxTable(buildXlsx(cells), readSheet);
    return toRosterRows(x.table, detectColumns(x.table), { numericCells: x.numericCells });
  };
  const H = ['座號', '姓名', '學號'];
  it('學號欄是數字儲存格（即使長度全部相同）：警告並列出列號；不補零、不猜測', async () => {
    const r = await xlsxRows([H, [{ n: '1' }, '甲（虛構）', { n: '12345' }], [{ n: '2' }, '乙（虛構）', { n: '12346' }]]);
    assert.deepEqual(r.rows.map((x) => x.studentNumber), ['12345', '12346']);
    assert.deepEqual(r.warnings.filter((w) => w.code === 'NUMERIC_STUDENT_NUMBER'), [{ code: 'NUMERIC_STUDENT_NUMBER', rowNos: [2, 3] }]);
  });
  it('自訂數值格式（補零顯示 0012345）：檔案中的值是 12345，照原值讀取並警告', async () => {
    const r = await xlsxRows([H, [{ n: '1' }, '甲（虛構）', { n: '12345', fmt: '0000000' }]]);
    assert.equal(r.rows[0].studentNumber, '12345');
    assert.ok(r.warnings.some((w) => w.code === 'NUMERIC_STUDENT_NUMBER'));
  });
  it('文字儲存格 0012345、全形、空白：不警告；超出安全整數的數字儲存格：照原文讀取並在計畫中擋下', async () => {
    const r = await xlsxRows([H, [{ n: '1' }, '甲（虛構）', '0012345'], [{ n: '2' }, '乙（虛構）', '０１２３４５６'], [{ n: '3' }, '丙（虛構）', null]]);
    assert.deepEqual(r.rows.map((x) => x.studentNumber), ['0012345', '0123456', null]);
    assert.equal(r.warnings.filter((w) => w.code === 'NUMERIC_STUDENT_NUMBER').length, 0);
    const big = await xlsxRows([H, [{ n: '1' }, '甲（虛構）', { n: '1.2345678901234567E+19' }], [{ n: '2' }, '乙（虛構）', '12-34']]);
    const p = planRosterImport({ rows: big.rows, existing: [] });
    assert.deepEqual(p.errors.map((e) => e.code), [RosterIssue.INVALID_NUMBER, RosterIssue.INVALID_NUMBER]);
  });
  it('欄位對應：重複的欄、不存在的欄、缺少必要欄位都擋下；學號欄可以不選', () => {
    const t = [['1', '甲（虛構）', 'A1']];
    assert.ok(toRosterRows(t, { hasHeader: false, seat: 0, name: 0, number: null }).issues.some((x) => x.code === ParseIssue.DUPLICATE_COLUMN));
    assert.ok(toRosterRows(t, { hasHeader: false, seat: 0, name: 1, number: 1 }).issues.some((x) => x.code === ParseIssue.DUPLICATE_COLUMN));
    assert.ok(toRosterRows(t, { hasHeader: false, seat: 0, name: 5, number: null }).issues.some((x) => x.code === ParseIssue.COLUMN_OUT_OF_RANGE));
    assert.ok(toRosterRows(t, { hasHeader: false, seat: -1, name: 1, number: null }).issues.some((x) => x.code === ParseIssue.NO_SEAT_COLUMN));
    assert.deepEqual(toRosterRows(t, { hasHeader: false, seat: 0, name: 1, number: null }).issues, []);
  });
  it('姓名超過 50 字：計畫中擋下（Rules 上限，D-44）', () => {
    const p = planRosterImport({ rows: [{ seatNo: 1, displayName: '名'.repeat(51), studentNumber: null }], existing: [] });
    assert.deepEqual(p.errors.map((e) => e.code), [RosterIssue.NAME_TOO_LONG]);
    assert.equal(planRosterImport({ rows: [{ seatNo: 1, displayName: '名'.repeat(50), studentNumber: null }], existing: [] }).errors.length, 0);
  });
  it('CSV：未關閉的引號、UTF-8 與 Big5 都無法解碼（替代字元）時擋下；引號中的逗號與換行、空白列照常', () => {
    const u8 = (s) => new TextEncoder().encode(s);
    assert.ok(readCsv(u8('座號,姓名\n1,"甲（虛構）\n2,乙')).issues.some((x) => x.code === ParseIssue.UNCLOSED_QUOTE));
    const ok = readCsv(u8('座號,姓名,學號\n1,"甲，（虛構）, 二",A1\n\n2,"乙\n（虛構）",A2\n'));
    assert.deepEqual(ok.issues, []);
    const r = toRosterRows(ok.table, detectColumns(ok.table));
    // PR #15 第 2 輪預期變更（D-65 姓名方案 B）：姓名保留來源的原始文字（原本會半形化成「甲,(虛構), 二」）
    assert.deepEqual(r.rows.map((x) => [x.seatNo, x.displayName]), [[1, '甲，（虛構）, 二'], [2, '乙\n（虛構）']]);
    // 不是合法 UTF-8，以 Big5 解碼也有無效的位元組序列（0x81 0x30）→ 替代字元
    const bad = readCsv(new Uint8Array([0x31, 0x2c, 0x81, 0x30, 0x0a]));
    assert.ok(bad.issues.some((x) => x.code === ParseIssue.INVALID_ENCODING));
  });
});

describe('REV-050：同一個學號對應到多位不同的學生（既有資料不一致）：擋下，不挑第一位或最後一位、不建立第三位', () => {
  const amb = [{ studentNumber: 'A1', studentId: 'S-1' }, { studentNumber: 'A1', studentId: 'S-2' }];
  const row = [{ seatNo: 1, displayName: '甲（虛構）', studentNumber: 'A1' }];
  it('計畫：兩種順序都擋下（NUMBER_AMBIGUOUS），沒有 duplicates 也沒有 items', () => {
    for (const knownNumbers of [amb, [...amb].reverse()]) {
      const p = planRosterImport({ rows: row, existing: [], knownNumbers });
      assert.deepEqual(p.errors.map((e) => [e.code, [...e.studentIds].sort()]), [[RosterIssue.NUMBER_AMBIGUOUS, ['S-1', 'S-2']]]);
      assert.deepEqual([p.duplicates, p.items, p.batches], [[], [], []]);
    }
    // 名冊（existing）與空間查詢（knownNumbers）不同的學生也算
    const p2 = planRosterImport({ rows: row, existing: [{ studentId: 'S-1', seatNo: 9, displayName: '乙', studentNumber: 'A1' }], knownNumbers: [{ studentNumber: 'A1', studentId: 'S-2' }] });
    assert.equal(p2.errors[0].code, RosterIssue.NUMBER_AMBIGUOUS);
  });
  it('同一位學生重複出現（同 id）不算不一致', () => {
    const p = planRosterImport({ rows: row, existing: [{ studentId: 'S-1', seatNo: 9, displayName: '乙', studentNumber: 'A1' }], knownNumbers: [{ studentNumber: 'A1', studentId: 'S-1' }, { studentNumber: 'A1', studentId: 'S-1' }] });
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.duplicates.map((d) => d.code), [RosterIssue.SAME_PERSON_SEAT_DIFFERS]);
  });
  it('每批送出前的重新查詢：學號有多位擁有者（不論順序，包括其中一位就是這一列）＝衝突 NUMBER_AMBIGUOUS', async () => {
    const p = planRosterImport({ rows: row, existing: [] });
    const sid = p.items[0].studentId;
    for (const numbers of [[{ studentNumber: 'A1', studentId: 'S-x' }, { studentNumber: 'A1', studentId: sid }], [{ studentNumber: 'A1', studentId: sid }, { studentNumber: 'A1', studentId: 'S-x' }]]) {
      const f = rosterBatchFreezer({ actor: { uid: 'u' }, workspaceId: 'w', classId: 'C1', source: 'import', readRoster: async () => ({ version: 1, active: [], numbers, named: [] }) });
      const r = await f(rosterSteps(p)[0]);
      assert.deepEqual([r.status, r.code], [SubmitStatus.CONFLICT, RosterIssue.NUMBER_AMBIGUOUS]);
    }
  });
});

describe('REV-046：名冊保守停止與結束這次匯入（負責人方案 A）；M4 的序列不變', async () => {
  const { createSequence, StepStatus } = await import('../../web/src/data/sequence.js');
  const { sequenceStatus } = await import('../../web/src/app/session.js');
  const { sequenceModel } = await import('../../web/src/ui/sequence-card.js');
  const steps = (n) => Array.from({ length: n }, (_, k) => ({ key: `batch-${k + 1}`, meta: { k } }));
  const seq = (results, stopOnFailure = true) => {
    let i = 0;
    return createSequence(steps(results.length), {
      stopOnFailure,
      freeze: async (s) => ({ command: { operationId: `op-${s.key}`, intent: {} } }),
      submit: async () => results[i++],
      query: async () => ({ status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } }),
    });
  };
  const actionsOf = (st, abandonable) => sequenceModel({ phase: 'ready', status: sequenceStatus(st), quota: false, snapshot: st }, { label: '匯入', abandonable }).actions.map(([id]) => id);
  const C = { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };

  it('CONFLICT／FORBIDDEN／ERROR／MISMATCH：後面的批次不開始；可以結束（不顯示無效的續傳）', async () => {
    for (const bad of [SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.ERROR, SubmitStatus.MISMATCH]) {
      const s = seq([C, { status: bad }, C]);
      const st = await s.run();
      assert.deepEqual(st.steps.map((x) => x.status), ['completed', bad, 'pending'], bad);
      const acts = actionsOf(st, true);
      assert.ok(acts.includes('abandon'), bad);
      assert.ok(!acts.includes('resume'), bad);
      assert.equal(s.abandon(), true);
      const after = s.getState();
      assert.deepEqual(after.steps.map((x) => x.status), ['completed', bad, 'cancelled']);
      assert.equal(after.steps[0].command.operationId, 'op-batch-1'); // 已完成的命令與收據保留
      assert.notEqual(sequenceStatus(after), SubmitStatus.COMPLETED); // 不假裝完成
      assert.equal(after.steps[2].command, null); // 從未凍結
    }
  });
  it('UNKNOWN：後面的批次不開始；不能結束（先以原 operationId 查詢）；查詢完成後才送出後面的批次', async () => {
    const s = seq([C, { status: SubmitStatus.UNKNOWN, code: 'unavailable' }, C]);
    const st = await s.run();
    assert.deepEqual(st.steps.map((x) => x.status), ['completed', 'unknown', 'pending']);
    assert.equal(s.abandon(), false);
    assert.ok(!actionsOf(st, true).includes('abandon'));
    const done = await s.run();
    assert.deepEqual(done.steps.map((x) => x.status), ['completed', 'completed', 'completed']);
  });
  it('NOT_SENT（凍結前讀取失敗）：可以續傳重新準備，也可以結束', async () => {
    let fail = true;
    const s = createSequence(steps(2), {
      stopOnFailure: true,
      freeze: async (x) => { if (x.key === 'batch-1' && fail) { fail = false; throw Object.assign(new Error('x'), { code: 'unavailable' }); } return { command: { operationId: `op-${x.key}`, intent: {} } }; },
      submit: async () => C, query: async () => C,
    });
    const st = await s.run();
    assert.deepEqual(st.steps.map((x) => x.status), ['not_sent', 'pending']);
    assert.deepEqual(actionsOf(st, true), ['resume', 'abandon']);
    assert.deepEqual((await s.run()).steps.map((x) => x.status), ['completed', 'completed']);
  });
  it('結束只影響從未凍結的步驟；執行中不能結束；結束後沒有未解決的項目（不阻擋新的操作）', async () => {
    const s = seq([{ status: SubmitStatus.CONFLICT }, C]);
    const p = s.run();
    assert.equal(s.abandon(), false); // 執行中
    await p;
    assert.equal(s.abandon(), true);
    assert.equal(s.abandon(), false); // 已經結束
    assert.equal(sequenceStatus(s.getState()), SubmitStatus.CONFLICT);
    const s2 = seq([C, C]);
    await s2.run();
    assert.equal(s2.abandon(), false); // 沒有未送出的步驟
    assert.equal(StepStatus.CANCELLED, 'cancelled');
  });
  it('只有結束的步驟（沒有失敗）：整體是 cancelled（不是完成），可以關閉', async () => {
    const s = createSequence(steps(2), { stopOnFailure: true, freeze: async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); }, submit: async () => C, query: async () => C });
    await s.run();
    assert.equal(s.abandon(), true);
    assert.equal(sequenceStatus(s.getState()), 'cancelled');
    assert.deepEqual(actionsOf(s.getState(), true), ['close']);
  });
  it('M4（課表、國定假日：abandonable=false、stopOnFailure=false）：獨立步驟繼續；沒有「結束這次匯入」；動作與之前相同', async () => {
    const s = seq([C, { status: SubmitStatus.CONFLICT }, C], false);
    const st = await s.run();
    assert.deepEqual(st.steps.map((x) => x.status), ['completed', 'conflict', 'completed']);
    assert.deepEqual(actionsOf(st, false), ['close', 'reread']);
    const u = seq([C, { status: SubmitStatus.UNKNOWN, code: 'unavailable' }, C], false);
    assert.deepEqual(actionsOf(await u.run(), false), ['resume', 'resend-unconfirmed']);
  });
  it('工作階段：結束只在所屬的工作階段；換成 B 後不能結束 A 的序列', async () => {
    const h = harness({ plan: { 'roster.add': [{ status: SubmitStatus.CONFLICT, code: 'VERSION_CONFLICT' }] } });
    await readyAs(h, A);
    const { entry } = start(h, A, planRosterImport({ rows: rows(5), existing: [] }), (step, ctx) => ctx.read(async () => empty()), { abandonable: true });
    await settled(entry);
    assert.deepEqual(entry.op.getState().snapshot.steps.map((x) => x.status), ['conflict', 'pending']);
    await readyAs(h, B);
    assert.equal(entry.abandon(), false);
    const h2 = harness({ plan: { 'roster.add': [{ status: SubmitStatus.CONFLICT, code: 'VERSION_CONFLICT' }] } });
    await readyAs(h2, A);
    const r = start(h2, A, planRosterImport({ rows: rows(5), existing: [] }), (step, ctx) => ctx.read(async () => empty()), { abandonable: true });
    await settled(r.entry);
    assert.equal(r.entry.abandon(), true);
    // 結束後不再阻擋新的操作（原本 pending 會使整體成為「尚未確認」而卡住）
    assert.ok(h2.session.startSequence('roster', '匯入', rosterSteps(planRosterImport({ rows: rows(1), existing: [] })), {
      origin: h2.session.origin(), scope: { principalId: A.uid, workspaceId: wsOf(A) }, stopOnFailure: true,
      freeze: rosterBatchFreezer({ actor: { uid: A.uid, email: A.email }, workspaceId: wsOf(A), classId: 'C1', source: 'import', readRoster: (s, ctx) => ctx.read(async () => empty()) }),
    }).entry);
  });
});
