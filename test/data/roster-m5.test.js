// 資料層整合測試（M5）：學號（D-44、D-62）、完整名冊讀取、每批送出前的伺服器檢查（REV-010、REV-020）、讀寫次數。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { RosterIssue, planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { findStudentsByNumber, readRosterFull, readRosterForBatch } from '../../web/src/data/workspace.js';
import { createSequence } from '../../web/src/data/sequence.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv } from '../rules/helpers.js';

const W = 'WS-SC01';
const CID = 'CLASS-606-SC01';
let env;

before(async () => { env = await setupEnv('data-roster-m5'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const db = () => dbAs(env, USERS.sc01);

/** 完整名冊 → planRosterImport 的 existing */
async function existingOf() {
  const r = await readRosterFull(db(), W, CID);
  return r.enrollments.filter((e) => e.status !== 'ended').map((e) => ({
    seatNo: e.seatNo, studentId: e.studentId, status: e.status,
    displayName: r.students[e.studentId]?.displayName, studentNumber: r.students[e.studentId]?.studentNumber ?? null,
  }));
}

function runPlan(plan, { faults = {} } = {}) {
  const used = new Set();
  return createSequence(rosterSteps(plan), {
    freeze: rosterBatchFreezer({
      actor: USERS.sc01, workspaceId: W, classId: CID, source: 'import',
      readRoster: (step) => readRosterForBatch(db(), W, CID, step.meta.items.map((x) => x.studentNumber), step.meta.items.filter((x) => Array.isArray(x.identity)).map((x) => x.displayName)),
    }),
    submit: (cmd, opts) => {
      const i = plan.batches.findIndex((b) => b.operationId === cmd.operationId);
      const hooks = !used.has(i) && faults[i] ? faults[i] : {};
      used.add(i);
      return submitCommand(db(), cmd, { ...opts, hooks });
    },
    query: (cmd) => queryReceipt(db(), cmd),
    stopOnFailure: false,
  });
}

const rows = (n, from = 21, num = (i) => `N${String(i).padStart(5, '0')}`) =>
  Array.from({ length: n }, (_, i) => ({ seatNo: from + i, displayName: `虛構匯入 ${from + i}`, studentNumber: num(from + i) }));

describe('M5 完整名冊讀取與學號', () => {
  it('readRosterFull：版本、本班全部在籍（含停用）、學生姓名與學號', async () => {
    const r = await readRosterFull(db(), W, CID);
    assert.equal(r.enrollments.length, 15);
    assert.ok(r.enrollments.every((e) => r.students[e.studentId]?.displayName));
  });

  it('匯入有學號的 6 人：學號以文字保存（保留開頭的 0）；再匯入同一份＝全部視為同一人，不重複建立', async () => {
    const src = rows(6, 21, (i) => `00${i}`);
    const plan = planRosterImport({ rows: src, existing: await existingOf(), knownNumbers: await findStudentsByNumber(db(), W, src.map((x) => x.studentNumber)) });
    assert.deepEqual([plan.errors.length, plan.pending.length, plan.items.length], [0, 0, 6]);
    assert.equal((await runPlan(plan).run()).done, true);
    const first = plan.items[0];
    assert.equal((await readRaw(env, `workspaces/${W}/students/${first.studentId}`)).studentNumber, '0021');
    const again = planRosterImport({ rows: src, existing: await existingOf(), knownNumbers: await findStudentsByNumber(db(), W, src.map((x) => x.studentNumber)) });
    assert.equal(again.items.length, 0);
    assert.deepEqual([...new Set(again.duplicates.map((d) => d.code))], [RosterIssue.ALREADY_IN_ROSTER]);
  });

  it('學號已屬於空間中其他班的學生：不重複建立（EXISTING_STUDENT）', async () => {
    const src = rows(1, 21, () => 'X100');
    const plan = planRosterImport({ rows: src, existing: await existingOf() });
    await runPlan(plan).run();
    // 換到同一空間的另一個班（以 existing＝空模擬），同學號
    const other = planRosterImport({ rows: [{ seatNo: 1, displayName: '同一人', studentNumber: 'X100' }], existing: [], knownNumbers: await findStudentsByNumber(db(), W, ['X100']) });
    assert.deepEqual(other.duplicates.map((d) => d.code), [RosterIssue.EXISTING_STUDENT]);
    assert.equal(other.items.length, 0);
  });
});

describe('REV-020、D-62：每批送出前的伺服器檢查', () => {
  it('預覽之後，學號被其他分頁先建立：該批衝突、不建立重複的學生；其他批照常完成', async () => {
    const src = rows(6);
    const plan = planRosterImport({ rows: src, existing: await existingOf() });
    // 另一個分頁先用第 2 批其中一個學號建立了學生（不同 studentId）
    const steal = planRosterImport({ rows: [{ seatNo: 90, displayName: '其他分頁', studentNumber: src[5].studentNumber }], existing: await existingOf() });
    await runPlan(steal).run();
    const r = await runPlan(plan).run();
    assert.deepEqual(r.steps.map((x) => x.status), [SubmitStatus.COMPLETED, SubmitStatus.CONFLICT]);
    assert.equal(r.steps[1].code, RosterIssue.NUMBER_TAKEN);
    const owners = await findStudentsByNumber(db(), W, [src[5].studentNumber]);
    assert.equal(owners.length, 1); // 沒有重複的學號
  });

  it('預覽之後，座號被其他分頁占用：該批衝突（不送出）', async () => {
    const plan = planRosterImport({ rows: rows(2), existing: await existingOf() });
    const steal = planRosterImport({ rows: [{ seatNo: 22, displayName: '其他分頁', studentNumber: null }], existing: await existingOf() });
    await runPlan(steal).run();
    const r = await runPlan(plan).run();
    assert.equal(r.steps[0].status, SubmitStatus.CONFLICT);
    assert.equal(r.steps[0].code, RosterIssue.SEAT_TAKEN);
  });
});

describe('Spark 讀寫次數（前置文件 §13）：Emulator 實測 30 人匯入', () => {
  it('空班匯入 30 人（有學號）：預覽 → 8 批（4×7＋2）逐批送出 → 重新讀取完整名冊', async () => {
    const { writeRaw } = await import('../rules/helpers.js');
    // 同一空間新增一個空班（虛構）
    const seedClass = await readRaw(env, `workspaces/${W}/classes/${CID}`);
    const C2 = 'CLASS-M5-EMPTY';
    await writeRaw(env, `workspaces/${W}/classes/${C2}`, { ...seedClass, classId: C2, name: 'M5 量測（虛構）' });
    const reads = {};
    const hooks = { countReads: (kind, n) => { reads[kind] = (reads[kind] ?? 0) + n; } };
    const src = Array.from({ length: 30 }, (_, i) => ({ seatNo: i + 1, displayName: `量測學生 ${i + 1}（虛構）`, studentNumber: `M5${String(i + 1).padStart(4, '0')}` }));

    // 1. 預覽：完整名冊＋學號擁有者
    const full = await readRosterFull(db(), W, C2, { hooks });
    const known = await findStudentsByNumber(db(), W, src.map((x) => x.studentNumber), { hooks });
    const previewReads = { ...reads };
    const plan = planRosterImport({ rows: src, existing: full.enrollments, knownNumbers: known });
    assert.equal(plan.batches.length, 8);

    // 2. 逐批送出（每批送出前以伺服器讀取最新名冊與學號擁有者）
    let commitTxReads = 0;
    const seq = createSequence(rosterSteps(plan), {
      freeze: rosterBatchFreezer({ actor: USERS.sc01, workspaceId: W, classId: C2, source: 'import', readRoster: (step) => readRosterForBatch(db(), W, C2, step.meta.items.map((x) => x.studentNumber), step.meta.items.filter((x) => Array.isArray(x.identity)).map((x) => x.displayName), { hooks }) }),
      submit: (cmd, opts) => { commitTxReads += 2; return submitCommand(db(), cmd, opts); }, // 交易內讀：收據＋名冊版本（submit.js transactionBody）
      query: (cmd) => queryReceipt(db(), cmd),
      stopOnFailure: false,
    });
    const r = await seq.run();
    assert.equal(r.done, true);
    // PR #15 第 1 輪：每批讀取中的學號查詢與同名查詢另外計量（rosterBatch.numbers／.names），合計＝每批讀取
    const batchReads = (reads.rosterBatch ?? 0) + (reads['rosterBatch.numbers'] ?? 0) + (reads['rosterBatch.names'] ?? 0);

    // 3. 完成後重新讀取完整名冊
    const before3 = reads.roster ?? 0;
    const after = await readRosterFull(db(), W, C2, { hooks });
    const rereadReads = (reads.roster ?? 0) - before3;
    assert.equal(after.enrollments.length, 30);

    // 寫入：以 Emulator 中實際存在的文件計算（每批：學生 N＋在籍 N＋收據、事件、稽核、名冊修訂各 1＋名冊版本 1）
    const count = async (coll, pred = () => true) => (await (await import('firebase/firestore')).getDocsFromServer((await import('firebase/firestore')).collection(db(), coll))).docs.filter((d) => pred(d.data())).length;
    const ops = new Set(plan.batches.map((b) => b.operationId));
    const students = await count(`workspaces/${W}/students`, (d) => d.studentNumber?.startsWith('M5'));
    const enrollments = await count(`workspaces/${W}/enrollments`, (d) => d.classId === C2);
    // 收據、事件、稽核不允許列出（Rules）：以管理身分依操作編號逐份確認存在
    const exists = async (coll) => (await Promise.all([...ops].map((op) => readRaw(env, `workspaces/${W}/${coll}/${op}`)))).filter(Boolean).length;
    const receipts = await exists('operationReceipts');
    const events = await exists('events');
    const audit = await exists('auditLog');
    const revisions = (await readRaw(env, `workspaces/${W}/classes/${C2}/meta/roster`)).version; // 每次名冊修改一份修訂
    const rosterVersionWrites = revisions;
    const writes = students + enrollments + receipts + events + audit + revisions + rosterVersionWrites;
    assert.deepEqual([students, enrollments, receipts, events, audit, revisions], [30, 30, 8, 8, 8, 8]);
    assert.equal(writes, 100);

    const clientReads = Object.values(previewReads).reduce((a, b) => a + b, 0) + batchReads + commitTxReads + rereadReads;
    // Rules 的文件存取（依 firestore.rules：每批固定 9 份＋每人 2 份，同一請求內重複存取不重算）也計入讀取費用
    const rulesAccessUpperBound = plan.batches.reduce((a, b) => a + 9 + 2 * b.items.length, 0);
    const summary = {
      students: 30, batches: plan.batches.length,
      reads: { preview: previewReads, perBatchServerCheck: batchReads, commitTransactions: commitTxReads, rereadAfter: rereadReads, clientTotal: clientReads, rulesDocumentAccessUpperBound: rulesAccessUpperBound },
      writes: { students, enrollments, receipts, events, auditLog: audit, revisions, rosterVersion: rosterVersionWrites, total: writes },
    };
    console.log(`MEASURE-30 ${JSON.stringify(summary)}`);
  });
});
