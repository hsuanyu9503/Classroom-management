// PR #4 獨立審查第 1 輪（Reviewed Head 84a5f9c）的反例：REV-013、REV-014、REV-017、REV-019（Emulator＋Rules）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR4-review-1.md。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, disableNetwork, doc, enableNetwork, onSnapshot, query, where } from 'firebase/firestore';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { readRoster } from '../../web/src/data/reads.js';
import { readRosterForBatch } from '../../web/src/data/workspace.js';
import { planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { StepStatus, createSequence } from '../../web/src/data/sequence.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { loseResponse } from '../../web/src/data/testing/faults.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from '../rules/helpers.js';

const SC01 = { workspaceId: 'WS-SC01', classId: 'CLASS-606-SC01' };
const ADMIN_HOME = 'ws_seed-admin';
let env;
const unsubs = [];

before(async () => { env = await setupEnv('data-review'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  while (unsubs.length) unsubs.pop()();
  // 監聽剛關閉時，Emulator 清除資料偶爾回 500：重試幾次（測試環境本身，不是受測程式）
  for (let i = 0; ; i++) {
    try { await env.clearFirestore(); break; } catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 200)); }
  }
  await loadSeed(env);
});

const owner = () => dbAs(env, USERS.sc01);
const rename = (name, extra = {}) => C.classUpdate({ actor: USERS.sc01, ...SC01, name, termId: '115-1', subject: null, expectedVersion: 1, ...extra });
const classDoc = () => readRaw(env, 'workspaces/WS-SC01/classes/CLASS-606-SC01');
const revoke = async (u) => writeRaw(env, `allowlist/${u.email}`, { ...(await readRaw(env, `allowlist/${u.email}`)), status: 'revoked' });
const listen = (ref) => new Promise((resolve) => { unsubs.push(onSnapshot(ref, () => resolve(), () => resolve())); });

describe('REV-013 第一次送出被拒後，必須先查詢原 operationId 的收據', () => {
  it('同一 operationId、同一命令並行提交：兩邊都是已完成，只修改一次', async () => {
    const cmd = rename('並行');
    const rs = await Promise.all([submitCommand(owner(), cmd), submitCommand(owner(), cmd)]);
    assert.deepEqual(rs.map((r) => r.status), [SubmitStatus.COMPLETED, SubmitStatus.COMPLETED]);
    assert.equal((await classDoc()).version, 2);
  });

  it('同一 operationId、不同 intent 並行提交：一個完成，另一個 MISMATCH（不是衝突）', async () => {
    const a = rename('A');
    const b = rename('B', { operationId: a.operationId });
    const rs = await Promise.all([submitCommand(owner(), a), submitCommand(owner(), b)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [SubmitStatus.COMPLETED, SubmitStatus.MISMATCH].sort());
  });

  it('同一 operationId、不同目標並行提交：一個完成，另一個 MISMATCH', async () => {
    const a = rename('A');
    const b = C.scheduleUpdate({ actor: USERS.sc01, workspaceId: 'WS-SC01', periodsByWeekday: {}, reviewTime: '12:00', expectedVersion: 0, operationId: a.operationId });
    const rs = await Promise.all([submitCommand(owner(), a), submitCommand(owner(), b)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [SubmitStatus.COMPLETED, SubmitStatus.MISMATCH].sort());
  });

  it('被拒後的確認查詢失敗：不得當成收據不存在 → 結果尚未確認', async () => {
    const a = rename('分頁 A');
    const b = rename('分頁 B');
    const failCheck = { beforeDeniedCheck() { throw Object.assign(new Error('network'), { code: 'unavailable' }); } };
    const rs = await Promise.all([submitCommand(owner(), a, { hooks: failCheck }), submitCommand(owner(), b, { hooks: failCheck })]);
    // 一個完成；另一個被拒後無法確認收據 → 結果尚未確認（不得判成衝突或未獲允許）
    assert.deepEqual(rs.map((r) => r.status).sort(), [SubmitStatus.COMPLETED, SubmitStatus.UNKNOWN].sort());
  });
});

describe('REV-014 關鍵讀取不得使用本機快取', () => {
  it('離線時查詢收據：不得以快取的「不存在」回報查不到 → 結果尚未確認（unavailable）', async () => {
    const cmd = rename('離線查詢');
    const a = owner();
    await listen(doc(a, `workspaces/${SC01.workspaceId}/operationReceipts/${cmd.operationId}`)); // 快取中記住「不存在」
    await disableNetwork(a);
    assert.equal((await submitCommand(owner(), cmd)).status, SubmitStatus.COMPLETED); // 另一個實例已提交
    const q = await queryReceipt(a, cmd);
    assert.equal(q.status, SubmitStatus.UNKNOWN);
    assert.notEqual(q.code, 'not-found');
    await enableNetwork(a);
    assert.equal((await queryReceipt(a, cmd)).status, SubmitStatus.COMPLETED); // 恢復連線後查到
  });

  it('離線時讀最新名冊：不得回傳快取的名冊（座號檢查依據）', async () => {
    const a = owner();
    await listen(query(collection(a, `workspaces/${SC01.workspaceId}/enrollments`), where('classId', '==', SC01.classId), where('status', '==', 'active')));
    await listen(doc(a, `workspaces/${SC01.workspaceId}/classes/${SC01.classId}/meta/roster`));
    await disableNetwork(a);
    await assert.rejects(readRoster(a, SC01.workspaceId, SC01.classId));
    await enableNetwork(a);
    assert.equal((await readRoster(a, SC01.workspaceId, SC01.classId)).active.length, 15);
  });

  it('跨分頁修改：讀最新名冊看得到另一個分頁剛新增的學生與新版本', async () => {
    const a = owner();
    await listen(doc(a, `workspaces/${SC01.workspaceId}/classes/${SC01.classId}/meta/roster`));
    await submitCommand(owner(), C.rosterAdd({ actor: USERS.sc01, ...SC01, source: 'manual', items: [{ studentId: 'S-T', enrollmentId: 'E-T', seatNo: 70, displayName: '另一分頁' }], expectedVersion: 1 }));
    const r = await readRoster(a, SC01.workspaceId, SC01.classId);
    assert.equal(r.version, 2);
    assert.ok(r.active.some((e) => e.seatNo === 70));
  });

  it('權限撤銷後讀最新名冊：被拒，不回傳快取', async () => {
    const a = owner();
    await listen(doc(a, `workspaces/${SC01.workspaceId}/classes/${SC01.classId}/meta/roster`));
    await revoke(USERS.sc01);
    await assert.rejects(readRoster(a, SC01.workspaceId, SC01.classId));
  });
});

describe('REV-019 queryReceipt 的 workspace.bootstrap（D-37 例外：先讀 principal）', () => {
  const fresh = { uid: 'fresh9', email: 'fresh9@example.test' };
  const allow = () => submitCommand(dbAs(env, USERS.admin), C.allowlistAdd({ actor: USERS.admin, adminHome: ADMIN_HOME, email: fresh.email, expectedVersion: 0 }));
  const netDown = { beforeSend() { throw Object.assign(new Error('network'), { code: 'unavailable' }); } };

  it('提交前斷線 → 查詢：伺服器確認尚未建立（not-found），不讀無權限的收據路徑', async () => {
    await allow();
    const db = dbAs(env, fresh);
    const cmd = C.bootstrap({ actor: fresh, displayName: '新老師' });
    assert.equal((await submitCommand(db, cmd, { hooks: netDown })).status, SubmitStatus.UNKNOWN);
    const q = await queryReceipt(db, cmd);
    assert.equal(q.status, SubmitStatus.UNKNOWN);
    assert.equal(q.code, 'not-found');
    // 同一個實例重送 → 完成；之後查詢 → 完成（建立前沒有讀過收據路徑，不受 SDK 被拒後不恢復影響）
    assert.equal((await submitCommand(db, cmd, { afterUnknown: true })).status, SubmitStatus.COMPLETED);
    assert.equal((await queryReceipt(db, cmd)).status, SubmitStatus.COMPLETED);
  });

  it('提交後回應遺失 → 查詢：已完成', async () => {
    await allow();
    const db = dbAs(env, fresh);
    const cmd = C.bootstrap({ actor: fresh, displayName: '新老師' });
    assert.equal((await submitCommand(db, cmd, { hooks: loseResponse() })).status, SubmitStatus.UNKNOWN);
    assert.equal((await queryReceipt(db, cmd)).status, SubmitStatus.COMPLETED);
  });

  it('另一個 bootstrap 操作已建立空間 → 查詢本操作：查不到；重送：衝突', async () => {
    await allow();
    const db = dbAs(env, fresh);
    await submitCommand(db, C.bootstrap({ actor: fresh, displayName: 'A' }));
    const mine = C.bootstrap({ actor: fresh, displayName: 'B' });
    const q = await queryReceipt(db, mine);
    assert.equal(q.status, SubmitStatus.UNKNOWN);
    assert.equal(q.code, 'not-found');
    assert.equal((await submitCommand(db, mine, { afterUnknown: true })).status, SubmitStatus.CONFLICT);
  });

  it('白名單撤銷後 → 查詢：伺服器確認尚未建立；重送：目前無法存取', async () => {
    await allow();
    const db = dbAs(env, fresh);
    const cmd = C.bootstrap({ actor: fresh, displayName: '新老師' });
    await submitCommand(db, cmd, { hooks: netDown });
    await revoke(fresh);
    const q = await queryReceipt(db, cmd);
    assert.equal(q.code, 'not-found');
    assert.equal((await submitCommand(db, cmd, { afterUnknown: true })).status, SubmitStatus.UNKNOWN_FORBIDDEN);
  });
});

describe('REV-017 名冊匯入：第 N 批凍結前讀取被拒', () => {
  it('第 2 批凍結前帳號被撤銷：run 不丟出例外；第 1 批保留完成；第 2 批尚未送出；不查詢收據', async () => {
    const db = owner();
    const plan = planRosterImport({ rows: Array.from({ length: 8 }, (_, i) => ({ seatNo: 40 + i, displayName: `虛構 ${i}` })), existing: [] });
    let queries = 0;
    const seq = createSequence(rosterSteps(plan), {
      freeze: rosterBatchFreezer({ actor: USERS.sc01, ...SC01, source: 'paste', readRoster: (step) => readRosterForBatch(dbAs(env, USERS.sc01), SC01.workspaceId, SC01.classId, step.meta.items.map((x) => x.studentNumber), step.meta.items.filter((x) => Array.isArray(x.identity)).map((x) => x.displayName)) /* PR #15 REV-045：正式的每批讀取 */ }),
      submit: (c, o) => submitCommand(db, c, { ...o, hooks: c.operationId === plan.batches[0].operationId ? { afterCommit: () => revoke(USERS.sc01) } : {} }),
      query: (c) => { queries += 1; return queryReceipt(db, c); },
      stopOnFailure: true,
    });
    const r = await seq.run();
    assert.deepEqual(r.steps.map((s) => s.status), [StepStatus.COMPLETED, StepStatus.NOT_SENT]);
    assert.equal(r.steps[1].stage, 'freeze');
    assert.equal(r.steps[1].code, 'permission-denied');
    assert.equal(queries, 0);
  });
});
