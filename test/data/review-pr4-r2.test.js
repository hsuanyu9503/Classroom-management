// PR #4 第 2 輪複驗（Reviewed Head 66ddc9e）的反例：REV-013-R2（Emulator＋Rules）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR4-review-2.md。
//
// 時序注入點 hooks.duringConfirm：被拒後確認時，「讀收據」與「讀目標版本」之間。
// hooks.afterConfirmRead（第 4 輪）：被拒後一致確認交易完成（伺服器驗證成功）之後、判定之前。
// 修正前沒有這個注入點；為了重現時序，修正前的執行在 66ddc9e 的程式上只加入這一行呼叫（不改邏輯）。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from '../rules/helpers.js';

const SC01 = { workspaceId: 'WS-SC01', classId: 'CLASS-606-SC01' };
const ADMIN_HOME = 'ws_seed-admin';
let env;

before(async () => { env = await setupEnv('data-review-r2'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  for (let i = 0; ; i++) {
    try { await env.clearFirestore(); break; } catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 200)); }
  }
  await loadSeed(env);
});

const owner = () => dbAs(env, USERS.sc01);
const rename = (name, extra = {}) => C.classUpdate({ actor: USERS.sc01, ...SC01, name, termId: '115-1', subject: null, expectedVersion: 1, ...extra });
const classDoc = () => readRaw(env, 'workspaces/WS-SC01/classes/CLASS-606-SC01');
const revoke = async (u) => writeRaw(env, `allowlist/${u.email}`, { ...(await readRaw(env, `allowlist/${u.email}`)), status: 'revoked' });
const denied = () => ({ beforeSend() { throw Object.assign(new Error('denied'), { code: 'permission-denied' }); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('REV-013-R2 被拒後：區分確定未提交與無法確認', () => {
  it('撤銷前已由另一個實例提交同一操作 → 撤銷後送出被拒：不得回報未獲允許（無法確認）', async () => {
    const cmd = rename('撤銷前已提交');
    assert.equal((await submitCommand(owner(), cmd)).status, SubmitStatus.COMPLETED);
    await revoke(USERS.sc01);
    const r = await submitCommand(owner(), cmd);
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.equal(r.status, SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.equal((await classDoc()).version, 2);
  });

  it('確認時「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突', async () => {
    const cmd = rename('確認期間提交');
    let other;
    const hooks = {
      ...denied(),
      async duringConfirm() {
        if (!other) other = submitCommand(owner(), cmd); // 同一操作的另一個請求（不等待：可能被本確認的讀取鎖擋住）
        await sleep(300);
      },
    };
    const r = await submitCommand(owner(), cmd, { hooks });
    assert.notEqual(r.status, SubmitStatus.CONFLICT);
    assert.ok([SubmitStatus.UNKNOWN, SubmitStatus.COMPLETED].includes(r.status), r.status);
    assert.equal((await other).status, SubmitStatus.COMPLETED);
    assert.equal((await queryReceipt(owner(), cmd)).status, SubmitStatus.COMPLETED);
    assert.equal((await classDoc()).version, 2);
  });

  it('同一操作的另一次嘗試仍在進行中、本次被拒、收據此時不存在：無法確認（不得回報未獲允許）', async () => {
    const cmd = rename('另一次嘗試進行中');
    let release;
    const gate = new Promise((r) => { release = r; });
    // 另一次嘗試：停在送出前，之後才提交
    const other = submitCommand(owner(), cmd, { hooks: { beforeSend: () => gate } });
    await sleep(50);
    const r = await submitCommand(owner(), cmd, { hooks: denied() });
    assert.equal(r.status, SubmitStatus.UNKNOWN);
    release();
    assert.equal((await other).status, SubmitStatus.COMPLETED); // 確實提交了：若回報未獲允許就是錯的
    assert.equal((await classDoc()).version, 2);
  });

  it('R3-B 主交易中「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突（Emulator 實際時序）', async () => {
    const cmd = rename('主交易期間提交');
    let other;
    const hooks = {
      async duringTransaction() {
        if (!other) other = submitCommand(owner(), cmd); // 不等待：Emulator 的交易鎖可能讓它等到本交易結束
        await sleep(300);
      },
    };
    const r = await submitCommand(owner(), cmd, { hooks });
    assert.notEqual(r.status, SubmitStatus.CONFLICT);
    assert.ok([SubmitStatus.COMPLETED, SubmitStatus.UNKNOWN].includes(r.status), r.status);
    assert.equal((await other).status, SubmitStatus.COMPLETED);
    assert.equal((await classDoc()).version, 2);
  });

  it('R3-B 主交易期間另一個**不同**操作改了目標：正常版本衝突仍正確結案（Emulator）', async () => {
    const mine = rename('我的');
    let other;
    const hooks = {
      async duringTransaction() {
        if (!other) other = submitCommand(owner(), rename('別人的'));
        await sleep(300);
      },
    };
    const r = await submitCommand(owner(), mine, { hooks });
    const o = await other;
    // 兩者之一完成、另一個衝突（確定未寫入），不會兩個都完成
    assert.deepEqual([r.status, o.status].sort(), [SubmitStatus.COMPLETED, SubmitStatus.CONFLICT].sort());
    assert.equal((await classDoc()).version, 2);
  });

  it('R4 反例一：被拒後一致確認驗證完成（收據不存在、版本 1），判定之前同一操作由另一個請求完成：不得回報未獲允許（Emulator 實際時序）', async () => {
    const cmd = rename('驗證後完成');
    let other = null;
    const hooks = {
      ...denied(),
      async afterConfirmRead() {
        other = await submitCommand(owner(), cmd); // B：同一模組、相同命令，完成後 inFlight 回到 1
      },
    };
    const r = await submitCommand(owner(), cmd, { hooks });
    assert.equal(other.status, SubmitStatus.COMPLETED);
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.ok([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN].includes(r.status), r.status);
    assert.equal((await classDoc()).version, 2);
    assert.equal((await queryReceipt(owner(), cmd)).status, SubmitStatus.COMPLETED);
  });

  it('bootstrap 並行（同一命令）：兩邊都是已完成，只建立一次', async () => {
    const fresh = { uid: 'r2fresh', email: 'r2fresh@example.test' };
    await submitCommand(dbAs(env, USERS.admin), C.allowlistAdd({ actor: USERS.admin, adminHome: ADMIN_HOME, email: fresh.email, expectedVersion: 0 }));
    const cmd = C.bootstrap({ actor: fresh, displayName: '並行' });
    const rs = await Promise.all([submitCommand(dbAs(env, fresh), cmd), submitCommand(dbAs(env, fresh), cmd)]);
    assert.deepEqual(rs.map((r) => r.status), [SubmitStatus.COMPLETED, SubmitStatus.COMPLETED]);
    assert.equal((await readRaw(env, `principals/${fresh.uid}`)).version, 1);
  });

  it('bootstrap 並行（同一 operationId、不同輸入）：一個完成，另一個 MISMATCH', async () => {
    const fresh = { uid: 'r2fresh2', email: 'r2fresh2@example.test' };
    await submitCommand(dbAs(env, USERS.admin), C.allowlistAdd({ actor: USERS.admin, adminHome: ADMIN_HOME, email: fresh.email, expectedVersion: 0 }));
    const a = C.bootstrap({ actor: fresh, displayName: 'A' });
    const b = C.bootstrap({ actor: fresh, displayName: 'B', operationId: a.operationId });
    const rs = await Promise.all([submitCommand(dbAs(env, fresh), a), submitCommand(dbAs(env, fresh), b)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [SubmitStatus.COMPLETED, SubmitStatus.MISMATCH].sort());
  });

  it('bootstrap 並行（不同操作）：一個完成，另一個衝突（確定未寫入）', async () => {
    const fresh = { uid: 'r2fresh3', email: 'r2fresh3@example.test' };
    await submitCommand(dbAs(env, USERS.admin), C.allowlistAdd({ actor: USERS.admin, adminHome: ADMIN_HOME, email: fresh.email, expectedVersion: 0 }));
    const rs = await Promise.all([
      submitCommand(dbAs(env, fresh), C.bootstrap({ actor: fresh, displayName: 'A' })),
      submitCommand(dbAs(env, fresh), C.bootstrap({ actor: fresh, displayName: 'B' })),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [SubmitStatus.COMPLETED, SubmitStatus.CONFLICT].sort());
  });

  it('真正的第一次未獲允許：仍是 FORBIDDEN（其他老師、不在白名單）', async () => {
    assert.equal((await submitCommand(dbAs(env, USERS.a17), C.classUpdate({ actor: USERS.a17, ...SC01, name: 'x', termId: '115-1', subject: null, expectedVersion: 1 }))).status, SubmitStatus.FORBIDDEN);
    assert.equal((await submitCommand(dbAs(env, USERS.stranger), C.bootstrap({ actor: USERS.stranger, displayName: 'x' }))).status, SubmitStatus.FORBIDDEN);
  });

  it('第一次送出被拒、無其他嘗試、伺服器一致讀取確認收據不存在且版本已改變：衝突', async () => {
    await submitCommand(owner(), rename('先改'));
    const r = await submitCommand(owner(), rename('過期'), { hooks: denied() });
    assert.equal(r.status, SubmitStatus.CONFLICT);
  });
});
