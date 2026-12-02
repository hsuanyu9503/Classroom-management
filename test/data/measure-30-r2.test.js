// PR #15 第 2 輪（REV-044-R2、REV-045-R2、姓名比對方案 B 之後）：30 人匯入的讀寫次數（Emulator；虛構資料）。
// 原本的 MEASURE-30（roster-m5.test.js）、MEASURE-30-R1（measure-30-r1.test.js）保留。
// 情境：R1 的三種，加上有學號與沒有學號混合、班上有停用的學生、同一份來源中有比對相同的同名列。
// 讀取依 Firestore 計費方式計算（單份文件 1；查詢回傳 N 份計 N、0 份計 1）。修正前的數字以同一份測試在 43ceff9 上量測
// （只把每批讀取 batchRead 換成舊的簽章；見 PR15-r1 證據）。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, getDocsFromServer } from 'firebase/firestore';
import { planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { findStudentsByNumber, readRosterFull, readRosterForBatch } from '../../web/src/data/workspace.js';
import { createSequence } from '../../web/src/data/sequence.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from '../rules/helpers.js';
import { decisionsFor } from '../unit/support/roster-decide.js';

const W = 'WS-SC01';
const SEED_CLASS = 'CLASS-606-SC01';
let env;
before(async () => { env = await setupEnv('data-measure-30-r2'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });
const db = () => dbAs(env, USERS.sc01);

/** 每批送出前的讀取（修正後的簽章：學號、沒有學號的列的姓名） */
const batchRead = (c, step, hooks) => readRosterForBatch(db(), W, c, step.meta.items.map((x) => x.studentNumber),
  step.meta.items.filter((x) => Array.isArray(x.identity)).map((x) => x.displayName), { hooks });

const existingOf = (full) => full.enrollments.filter((e) => e.status !== 'ended').map((e) => ({
  seatNo: e.seatNo, studentId: e.studentId, status: e.status,
  displayName: full.students[e.studentId]?.displayName, studentNumber: full.students[e.studentId]?.studentNumber ?? null,
}));
const src = (from, withNumber, tag) => Array.from({ length: 30 }, (_, i) => ({
  seatNo: from + i, displayName: `${tag}學生 ${from + i}（虛構）`, studentNumber: withNumber ? `${tag}${String(from + i).padStart(4, '0')}` : null,
}));

/** 一次匯入：預覽讀取 → 逐批送出（保守停止）→ 重新讀取完整名冊；回傳讀寫明細 */
async function importOnce(c, rows, { measure = true } = {}) {
  const reads = {};
  const hooks = measure ? { countReads: (kind, n) => { reads[kind] = (reads[kind] ?? 0) + n; } } : undefined;
  const full = await readRosterFull(db(), W, c, { hooks });
  const known = await findStudentsByNumber(db(), W, rows.map((x) => x.studentNumber), { hooks });
  const preview = { roster: reads.roster ?? 0, studentNumbers: reads.studentNumbers ?? 0 };
  const input = { rows, existing: existingOf(full), knownNumbers: known };
  // 需要決定的列一律選「不同人」（綁定當下的候選人；REV-045-R2）
  const choices = Object.fromEntries(planRosterImport(input).pending.map((x) => [x.index, 'different']));
  let decisions = {};
  for (let k = 0; k < 40; k++) {
    const pend = planRosterImport({ ...input, decisions }).pending;
    if (!pend.length) break;
    decisions = decisionsFor(input, { ...choices, ...Object.fromEntries(pend.map((x) => [x.index, 'different'])) });
  }
  const plan = planRosterImport({ ...input, decisions });
  assert.equal(plan.errors.length + plan.pending.length, 0);
  let tx = 0;
  const seq = createSequence(rosterSteps(plan), {
    freeze: rosterBatchFreezer({ actor: USERS.sc01, workspaceId: W, classId: c, source: 'import', readRoster: (step) => batchRead(c, step, hooks) }),
    submit: (cmd, opts) => { tx += 2; return submitCommand(db(), cmd, opts); }, // 交易內讀：收據＋名冊版本
    query: (cmd) => queryReceipt(db(), cmd),
    stopOnFailure: true,
  });
  const r = await seq.run();
  assert.equal(r.done, true);
  const before = reads.roster ?? 0;
  await readRosterFull(db(), W, c, { hooks });
  const reread = (reads.roster ?? 0) - before;
  const numbersQ = reads['rosterBatch.numbers'] ?? 0;
  const namesQ = reads['rosterBatch.names'] ?? 0;
  const perBatch = (reads.rosterBatch ?? 0) + numbersQ + namesQ;
  const rules = plan.batches.reduce((a, b) => a + 9 + 2 * b.items.length, 0); // firestore.rules：每批 9 份＋每人 2 份（上限）
  return { plan, reads: { preview, perBatch, perBatchNumberQueries: numbersQ, perBatchNameQueries: namesQ, perBatchRosterAndEnrollments: reads.rosterBatch ?? 0, transactions: tx, reread, client: preview.roster + preview.studentNumbers + perBatch + tx + reread, rulesUpperBound: rules } };
}

async function writesOf(c, plan) {
  const count = async (coll, pred) => (await getDocsFromServer(collection(db(), coll))).docs.filter((d) => pred(d.data())).length;
  const ops = plan.batches.map((b) => b.operationId);
  const exists = async (coll) => (await Promise.all(ops.map((op) => readRaw(env, `workspaces/${W}/${coll}/${op}`)))).filter(Boolean).length;
  const ids = new Set(plan.items.map((x) => x.studentId));
  const students = await count(`workspaces/${W}/students`, (d) => ids.has(d.studentId));
  const enrollments = await count(`workspaces/${W}/enrollments`, (d) => d.classId === c && ids.has(d.studentId));
  const receipts = await exists('operationReceipts');
  const events = await exists('events');
  const audit = await exists('auditLog');
  const n = plan.batches.length;
  return { students, enrollments, receipts, events, auditLog: audit, revisions: n, rosterVersion: n, total: students + enrollments + receipts + events + audit + 2 * n };
}

async function emptyClass(id) {
  const seedClass = await readRaw(env, `workspaces/${W}/classes/${SEED_CLASS}`);
  await writeRaw(env, `workspaces/${W}/classes/${id}`, { ...seedClass, classId: id, name: `${id}（虛構）` });
  return id;
}
// Spark 每日免費額度（讀 50,000、寫 20,000）可以支援的 30 人匯入次數（讀取以 client＋Rules 上限計）
const spark = (reads, writes) => ({ importsPerDayByReads: Math.floor(50000 / reads), importsPerDayByWrites: Math.floor(20000 / writes), studentsPerDay: 30 * Math.min(Math.floor(50000 / reads), Math.floor(20000 / writes)) });

async function deactivate(c, n) {
  const snap = await getDocsFromServer(collection(db(), `workspaces/${W}/enrollments`));
  const list = snap.docs.map((d) => d.data()).filter((e) => e.classId === c && e.status === 'active').slice(0, n);
  for (const e of list) await writeRaw(env, `workspaces/${W}/enrollments/${e.enrollmentId}`, { ...e, status: 'inactive' });
  const meta = await readRaw(env, `workspaces/${W}/classes/${c}/meta/roster`);
  await writeRaw(env, `workspaces/${W}/classes/${c}/meta/roster`, { ...meta, version: meta.version + 1 });
}
const mixed = (from) => src(from, true, 'H').map((x, i) => (i % 2 ? { ...x, studentNumber: null } : x));
const sameNames = (from) => src(from, false, 'Y').map((x, i) => (i % 3 === 2 ? { ...x, displayName: `Ｙ同名 ${Math.floor(i / 3)}（虛構）` } : i % 3 === 1 ? { ...x, displayName: `Y同名 ${Math.floor(i / 3)}(虛構)` } : x));

describe('MEASURE-30-R2：30 人匯入的讀寫次數（第 2 輪修正後）', () => {
  const cases = [
    ['有學號、空班', 'N', null, () => src(1, true, 'M')],
    ['沒有學號、空班', 'X', null, () => src(1, false, 'X')],
    ['沒有學號、班上已有 30 人', 'XE', async (c) => { await importOnce(c, src(1, false, 'E'), { measure: false }); }, () => src(31, false, 'X')],
    ['有學號與沒有學號混合（各半）、班上已有 30 人', 'HE', async (c) => { await importOnce(c, src(1, false, 'E'), { measure: false }); }, () => mixed(31)],
    ['沒有學號、班上已有 30 人其中 10 人停用', 'XI', async (c) => { await importOnce(c, src(1, false, 'E'), { measure: false }); await deactivate(c, 10); }, () => src(31, false, 'X')],
    ['同一份來源中有比對相同的同名列（10 組）、空班', 'Y', null, () => sameNames(1)],
  ];
  for (const [name, id, setup, rowsOf] of cases) {
    it(name, async () => {
      const c = await emptyClass(`M30R2-${id}`);
      if (setup) await setup(c);
      const { plan, reads } = await importOnce(c, rowsOf(c));
      const writes = await writesOf(c, plan);
      assert.equal(plan.batches.length, 8);
      assert.equal(writes.students, 30);
      assert.equal(writes.total, 100);
      console.log(`MEASURE-30-R2 ${JSON.stringify({ scenario: name, batches: plan.batches.length, reads, writes, spark: spark(reads.client + reads.rulesUpperBound, writes.total) })}`);
    });
  }
});
