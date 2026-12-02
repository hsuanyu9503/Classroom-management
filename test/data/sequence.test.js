// 資料層整合測試：名冊分批匯入（HANDOFF §4.1 REV-010）、多格課表（REV-012）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { readRoster } from '../../web/src/data/reads.js';
import { readRosterForBatch } from '../../web/src/data/workspace.js';
import { RosterIssue, planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { createSequence } from '../../web/src/data/sequence.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { planSlotEdits } from '../../web/src/data/timetable.js';
import { loseResponse } from '../../web/src/data/testing/faults.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from '../rules/helpers.js';

const W = 'WS-SC01';
const CID = 'CLASS-606-SC01';
const MULTI = 'ws_seed-teacher-multi';
let env;

before(async () => { env = await setupEnv('data-sequence'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const db = () => dbAs(env, USERS.sc01);
const rows = (n, from = 21) => Array.from({ length: n }, (_, i) => ({ seatNo: from + i, displayName: `虛構匯入 ${from + i}` }));

/** 依計畫建立名冊匯入的序列；faults：{ [batchIndex]: hooks }（只套用在第一次送出） */
async function rosterImport(n, { faults = {}, from } = {}) {
  const current = await readRoster(db(), W, CID);
  const existing = await Promise.all(current.active.map(async (e) => ({
    seatNo: e.seatNo, studentId: e.studentId, displayName: (await readRaw(env, `workspaces/${W}/students/${e.studentId}`)).displayName,
  })));
  const plan = planRosterImport({ rows: rows(n, from), existing });
  assert.equal(plan.errors.length, 0);
  const used = new Set();
  const seq = createSequence(rosterSteps(plan), {
    freeze: rosterBatchFreezer({ actor: USERS.sc01, workspaceId: W, classId: CID, source: 'paste', readRoster: (step) => readRosterForBatch(db(), W, CID, step.meta.items.map((x) => x.studentNumber), step.meta.items.filter((x) => Array.isArray(x.identity)).map((x) => x.displayName)) /* PR #15 REV-045：正式的每批讀取 */ }),
    submit: (cmd, opts) => {
      const index = plan.batches.findIndex((b) => b.operationId === cmd.operationId);
      const hooks = !used.has(index) && faults[index] ? faults[index] : {};
      used.add(index);
      return submitCommand(db(), cmd, { ...opts, hooks });
    },
    query: (cmd) => queryReceipt(db(), cmd),
    stopOnFailure: true,
  });
  return { plan, seq };
}

const activeCount = async () => (await readRoster(db(), W, CID)).active.length;
const rosterVersion = async () => (await readRaw(env, `workspaces/${W}/classes/${CID}/meta/roster`)).version;

describe('REV-010 名冊分批匯入', () => {
  it('10 人分 3 批（4、4、2），名冊版本每批 +1，名冊與來源一致', async () => {
    const { plan, seq } = await rosterImport(10);
    assert.deepEqual(plan.batches.map((b) => b.items.length), [4, 4, 2]);
    const r = await seq.run();
    assert.equal(r.done, true);
    assert.equal(await rosterVersion(), 1 + 3);
    assert.equal(await activeCount(), 15 + 10);
  });

  it('第 2 批回應遺失：停在第 2 批（尚未確認），續傳時先查詢再繼續，沒有重複學生', async () => {
    const { seq } = await rosterImport(10, { faults: { 1: loseResponse() } });
    let r = await seq.run();
    assert.deepEqual(r.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.UNKNOWN, 'pending']);
    r = await seq.run();
    assert.equal(r.done, true);
    assert.equal(r.steps[1].result.replayed, true); // 由收據確認，沒有重寫
    assert.equal(await activeCount(), 25);
    assert.equal(await rosterVersion(), 4);
  });

  it('結果不明期間另一個分頁改了名冊：續傳查不到收據 → 以同一命令重送 → 版本衝突，停下，不覆蓋', async () => {
    const lost = { beforeSend() { throw Object.assign(new Error('network'), { code: 'unavailable' }); } };
    const { seq } = await rosterImport(6, { faults: { 0: lost } });
    let r = await seq.run();
    assert.equal(r.steps[0].status, SubmitStatus.UNKNOWN);
    // 另一個分頁新增一人
    await submitCommand(db(), C.rosterAdd({ actor: USERS.sc01, workspaceId: W, classId: CID, source: 'manual', items: [{ studentId: 'S-OTHER', enrollmentId: 'E-OTHER', seatNo: 90, displayName: '另一分頁' }], expectedVersion: 1 }));
    r = await seq.run();
    assert.equal(r.steps[0].status, SubmitStatus.CONFLICT);
    assert.equal(r.steps[1].status, 'pending');
    assert.equal(await activeCount(), 16);
  });

  it('第 1 批完成後、第 2 批凍結前，另一個分頁占用了第 2 批的座號：第 2 批衝突（SEAT_TAKEN），不送出', async () => {
    let seat;
    const other = (expectedVersion) => submitCommand(db(), C.rosterAdd({
      actor: USERS.sc01, workspaceId: W, classId: CID, source: 'manual',
      items: [{ studentId: 'S-X', enrollmentId: 'E-X', seatNo: seat, displayName: '搶座號' }], expectedVersion,
    }));
    const { plan, seq } = await rosterImport(8, { faults: { 0: { async afterCommit() { await other(2); } } } });
    seat = plan.batches[1].items[0].seatNo;
    const r = await seq.run();
    assert.equal(r.steps[0].status, SubmitStatus.COMPLETED);
    assert.equal(r.steps[1].status, SubmitStatus.CONFLICT);
    assert.equal(r.steps[1].result.code, RosterIssue.SEAT_TAKEN);
    assert.equal(r.steps[1].command, null); // 沒有凍結、沒有送出
    assert.equal(await activeCount(), 15 + 4 + 1);
  });

  it('第 2 批凍結後、送出前，另一個分頁改了名冊：版本衝突，不會產生重複座號', async () => {
    let seat;
    const { plan, seq } = await rosterImport(8, {
      faults: { 1: { async beforeSend() {
        await submitCommand(db(), C.rosterAdd({ actor: USERS.sc01, workspaceId: W, classId: CID, source: 'manual', items: [{ studentId: 'S-Y', enrollmentId: 'E-Y', seatNo: seat, displayName: '搶座號' }], expectedVersion: 2 }));
      } } },
    });
    seat = plan.batches[1].items[0].seatNo;
    const r = await seq.run();
    assert.equal(r.steps[1].status, SubmitStatus.CONFLICT);
    const seats = (await readRoster(db(), W, CID)).active.map((e) => e.seatNo);
    assert.equal(seats.filter((x) => x === seat).length, 1);
  });

  it('匯入途中帳號被撤銷：該批未獲允許，停下；已完成的批次保留', async () => {
    const { seq } = await rosterImport(8, {
      faults: { 1: { async beforeSend() { await writeRaw(env, `allowlist/${USERS.sc01.email}`, { ...(await readRaw(env, `allowlist/${USERS.sc01.email}`)), status: 'revoked' }); } } },
    });
    const r = await seq.run();
    assert.deepEqual(r.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.FORBIDDEN]);
    assert.equal(r.completed, 1);
  });
});

describe('REV-012 多格課表逐筆受控寫入', () => {
  const mdb = () => dbAs(env, USERS.multi);
  const run = (edits, faults = {}) => {
    const steps = planSlotEdits({ actor: USERS.multi, workspaceId: MULTI, termId: '115-1', edits });
    const used = new Set();
    return createSequence(steps, {
      submit: (cmd, opts) => {
        const k = cmd.intent.slotKey;
        const hooks = !used.has(k) && faults[k] ? faults[k] : {};
        used.add(k);
        return submitCommand(mdb(), cmd, { ...opts, hooks });
      },
      query: (cmd) => queryReceipt(mdb(), cmd),
      stopOnFailure: false,
    });
  };

  it('一格回應遺失、一格版本過期：其他格完成；續傳只處理未確認的格子；衝突的格子不自動重送', async () => {
    const seq = run([
      { slotKey: '1-2', classId: 'CLASS-701-M', subject: '數學', expectedVersion: 0 },
      { slotKey: '1-3', classId: 'CLASS-701-M', subject: '數學', expectedVersion: 0 }, // seed 已有 1-3（版本 1）→ 衝突
      { slotKey: '1-4', classId: 'CLASS-803-M', subject: '英語', expectedVersion: 0 },
      { slotKey: '1-1', status: 'removed', expectedVersion: 1 },
    ], { '1-4': loseResponse() });
    let r = await seq.run();
    assert.deepEqual(r.steps.map((s) => [s.key, s.status]), [
      ['1-2', SubmitStatus.COMPLETED], ['1-3', SubmitStatus.CONFLICT], ['1-4', SubmitStatus.UNKNOWN], ['1-1', SubmitStatus.COMPLETED],
    ]);
    r = await seq.run();
    assert.equal(r.steps[2].status, SubmitStatus.COMPLETED);
    assert.equal(r.steps[2].result.replayed, true);
    assert.equal(r.steps[1].status, SubmitStatus.CONFLICT);
    assert.equal((await readRaw(env, `workspaces/${MULTI}/timetables/115-1/slots/1-4`)).version, 1);
    assert.equal((await readRaw(env, `workspaces/${MULTI}/timetables/115-1/slots/1-3`)).subject, '英語'); // 沒被覆蓋
  });
});
