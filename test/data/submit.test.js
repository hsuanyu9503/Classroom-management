// 資料層整合測試（Firestore Emulator＋firestore.rules）：受控寫入、收據查詢、錯誤對應、測試注入點。
// SPEC §5 第 8–11、15 項的資料層部分；HANDOFF §4.1 M2 Gate。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { doc, getDoc } from 'firebase/firestore';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { createOperation } from '../../web/src/data/operation.js';
import { queryReceipt, submitCommand } from '../../web/src/data/submit.js';
import { loseResponse, queryUnavailable, quotaExhausted } from '../../web/src/data/testing/faults.js';
import { USERS, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from '../rules/helpers.js';

const SC01 = { workspaceId: 'WS-SC01', classId: 'CLASS-606-SC01' };
const ADMIN_HOME = 'ws_seed-admin';
let env;

before(async () => { env = await setupEnv('data-submit'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);
const classDoc = () => readRaw(env, 'workspaces/WS-SC01/classes/CLASS-606-SC01');
const rename = (name, extra = {}) => C.classUpdate({ actor: USERS.sc01, ...SC01, name, termId: '115-1', subject: null, expectedVersion: 1, ...extra });

describe('每一種命令經資料層送出都通過 Rules', () => {
  it('13 種命令', async () => {
    const fresh = { uid: 'fresh', email: 'fresh@example.test' };
    const admin = dbAs(env, USERS.admin);
    const ok = async (db, cmd) => {
      const r = await submitCommand(db, cmd);
      assert.equal(r.status, SubmitStatus.COMPLETED, `${cmd.commandType}: ${r.status} ${r.code}`);
      assert.equal(r.replayed, false);
    };
    await ok(admin, C.allowlistAdd({ actor: USERS.admin, adminHome: ADMIN_HOME, email: fresh.email, note: '新同事', expectedVersion: 0 }));
    await ok(dbAs(env, fresh), C.bootstrap({ actor: fresh, displayName: '新老師（虛構）' }));
    await ok(admin, C.allowlistRevoke({ actor: USERS.admin, adminHome: ADMIN_HOME, email: USERS.a17.email, expectedVersion: 1 }));
    await ok(admin, C.principalDisable({ actor: USERS.admin, adminHome: ADMIN_HOME, targetUid: USERS.nobody.uid, expectedVersion: 1 }));
    const db = owner();
    await ok(db, C.classCreate({ actor: USERS.sc01, workspaceId: 'WS-SC01', classId: 'C2', name: '702', termId: '115-1', subject: '英語', teachingRole: 'subject_teacher' }));
    await ok(db, rename('新名稱'));
    await ok(db, C.classArchive({ actor: USERS.sc01, workspaceId: 'WS-SC01', classId: 'C2', expectedVersion: 1 }));
    await ok(db, C.rosterAdd({ actor: USERS.sc01, ...SC01, source: 'manual', items: [{ studentId: 'S-NEW', enrollmentId: 'E-NEW', seatNo: 30, displayName: '虛構新生' }], expectedVersion: 1 }));
    await ok(db, C.rosterDeactivate({ actor: USERS.sc01, ...SC01, enrollmentId: 'ENR-SC01-01', expectedVersion: 2 }));
    await ok(db, C.rosterChangeSeat({ actor: USERS.sc01, ...SC01, oldEnrollmentId: 'ENR-SC01-02', newEnrollmentId: 'E-SEAT', studentId: 'STU-SC01-02', newSeatNo: 31, expectedVersion: 3 }));
    await ok(db, C.scheduleUpdate({ actor: USERS.sc01, workspaceId: 'WS-SC01', periodsByWeekday: { 1: { count: 7, amLastPeriod: 4 } }, reviewTime: '12:00', expectedVersion: 0 }));
    await ok(db, C.timetableSlotSet({ actor: USERS.sc01, workspaceId: 'WS-SC01', termId: '115-1', slotKey: '1-1', classId: SC01.classId, subject: '導師時間', expectedVersion: 0 }));
    await ok(db, C.timetableChangeSet({ actor: USERS.sc01, workspaceId: 'WS-SC01', date: '2026-12-01', period: 1, action: 'cancel', expectedVersion: 0 }));
  });
});

describe('SPEC §5 第 8 項：兩個分頁同時修改', () => {
  it('同一個 expectedVersion：一個完成，另一個衝突、不覆蓋', async () => {
    const [a, b] = [owner(), owner()];
    const [ra, rb] = await Promise.all([submitCommand(a, rename('分頁 A')), submitCommand(b, rename('分頁 B'))]);
    const statuses = [ra.status, rb.status].sort();
    assert.deepEqual(statuses, [SubmitStatus.COMPLETED, SubmitStatus.CONFLICT].sort());
    const cls = await classDoc();
    assert.equal(cls.version, 2);
    assert.equal(cls.name, ra.status === SubmitStatus.COMPLETED ? '分頁 A' : '分頁 B');
  });
});

describe('SPEC §5 第 9 項：連按兩次送出', () => {
  it('同一個操作只修改一次；第二次是重送確認', async () => {
    const db = owner();
    const cmd = rename('連按');
    const op = createOperation(cmd, { submit: (c, o) => submitCommand(db, c, o), query: (c) => queryReceipt(db, c) });
    const [s1, s2] = await Promise.all([op.send(), op.send()]);
    assert.equal(s1, s2);
    assert.equal(op.getState().status, SubmitStatus.COMPLETED);
    // 直接再送一次同一命令：讀到收據，不重複寫入
    const again = await submitCommand(db, cmd);
    assert.equal(again.status, SubmitStatus.COMPLETED);
    assert.equal(again.replayed, true);
    assert.equal((await classDoc()).version, 2);
  });
});

describe('SPEC §5 第 10 項：提交已發生但回應遺失', () => {
  it('結果尚未確認 → 查詢取得同一份收據 → 只修改一次；重送也不重複', async () => {
    const db = owner();
    const cmd = rename('回應遺失');
    const r1 = await submitCommand(db, cmd, { hooks: loseResponse() });
    assert.equal(r1.status, SubmitStatus.UNKNOWN);
    assert.equal((await classDoc()).version, 2); // 實際上已經寫入
    const q = await queryReceipt(db, cmd);
    assert.equal(q.status, SubmitStatus.COMPLETED);
    assert.equal(q.receipt.operationId, cmd.operationId);
    assert.equal(q.receipt.currentVersion, 2);
    const r2 = await submitCommand(db, cmd, { afterUnknown: true });
    assert.equal(r2.status, SubmitStatus.COMPLETED);
    assert.equal(r2.replayed, true);
    assert.equal((await classDoc()).version, 2);
  });

  it('查詢本身失敗：仍是尚未確認', async () => {
    const db = owner();
    const cmd = rename('查詢失敗');
    await submitCommand(db, cmd, { hooks: loseResponse() });
    const q = await queryReceipt(db, cmd, { hooks: queryUnavailable() });
    assert.equal(q.status, SubmitStatus.UNKNOWN);
  });

  it('送出前就斷線（沒有寫入）：查詢查不到＝仍尚未確認；重送同一操作完成且只修改一次', async () => {
    const db = owner();
    const cmd = rename('送出前斷線');
    const lost = { beforeSend() { throw Object.assign(new Error('network'), { code: 'unavailable' }); } };
    assert.equal((await submitCommand(db, cmd, { hooks: lost })).status, SubmitStatus.UNKNOWN);
    assert.equal((await classDoc()).version, 1);
    const q = await queryReceipt(db, cmd);
    assert.equal(q.status, SubmitStatus.UNKNOWN);
    assert.equal(q.code, 'not-found');
    const r = await submitCommand(db, cmd, { afterUnknown: true });
    assert.equal(r.status, SubmitStatus.COMPLETED);
    assert.equal(r.replayed, false);
    assert.equal((await classDoc()).version, 2);
  });
});

describe('SPEC §5 第 11 項：結果不明之後帳號被撤銷', () => {
  it('重送被拒：結果仍未確認、目前無法存取；保留原操作；查詢也是無法存取', async () => {
    const cmd = rename('撤銷前');
    const op = createOperation(cmd, {
      submit: (c, o) => submitCommand(dbAs(env, USERS.sc01), c, { ...o, hooks: o.afterUnknown ? {} : loseResponse() }),
      query: (c) => queryReceipt(dbAs(env, USERS.sc01), c),
    });
    await op.send();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN);
    await writeRaw(env, `allowlist/${USERS.sc01.email}`, { ...(await readRaw(env, `allowlist/${USERS.sc01.email}`)), status: 'revoked' });
    await op.send();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN_FORBIDDEN);
    await op.query();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.deepEqual(op.command, cmd);
  });
});

describe('SPEC §5 第 15 項：免費額度用完', () => {
  it('顯示尚未確認＋額度用完，沒有寫入，不是成功', async () => {
    const r = await submitCommand(owner(), rename('額度'), { hooks: quotaExhausted() });
    assert.equal(r.status, SubmitStatus.UNKNOWN);
    assert.equal(r.quota, true);
    assert.equal((await classDoc()).version, 1);
  });
});

describe('第一次送出就被拒、MISMATCH、版本衝突', () => {
  it('主人修改已封存的班級（版本沒變、Rules 拒絕）：未獲允許，不誤判成衝突', async () => {
    const db = owner();
    await submitCommand(db, C.classArchive({ actor: USERS.sc01, ...SC01, expectedVersion: 1 }));
    const r = await submitCommand(db, rename('封存後', { expectedVersion: 2 }));
    assert.equal(r.status, SubmitStatus.FORBIDDEN);
  });

  it('寫別人的空間：未獲允許（確定未寫入）', async () => {
    const r = await submitCommand(dbAs(env, USERS.a17), C.classUpdate({ actor: USERS.a17, ...SC01, name: 'x', termId: '115-1', subject: null, expectedVersion: 1 }));
    assert.equal(r.status, SubmitStatus.FORBIDDEN);
  });

  it('同一 operationId、不同輸入：送出與查詢都回 MISMATCH，第二份輸入沒有寫入', async () => {
    const db = owner();
    const a = rename('第一份');
    assert.equal((await submitCommand(db, a)).status, SubmitStatus.COMPLETED);
    const b = rename('第二份', { operationId: a.operationId });
    const r = await submitCommand(db, b);
    assert.equal(r.status, SubmitStatus.MISMATCH);
    assert.ok(r.details.differences.includes('intent'));
    assert.equal((await queryReceipt(db, b)).status, SubmitStatus.MISMATCH);
    assert.equal((await classDoc()).name, '第一份');
  });

  it('expectedVersion 過期：衝突，不覆蓋', async () => {
    const db = owner();
    await submitCommand(db, rename('先改'));
    const r = await submitCommand(db, rename('過期'));
    assert.equal(r.status, SubmitStatus.CONFLICT);
    assert.equal((await classDoc()).name, '先改');
  });
});

describe('第一次登入（workspace.bootstrap，D-37 例外）', () => {
  const fresh = { uid: 'fresh2', email: 'fresh2@example.test' };
  const allow = () => submitCommand(dbAs(env, USERS.admin), C.allowlistAdd({ actor: USERS.admin, adminHome: ADMIN_HOME, email: fresh.email, expectedVersion: 0 }));

  it('建立後重送：已完成（重送確認），只建立一次', async () => {
    await allow();
    const db = dbAs(env, fresh);
    const cmd = C.bootstrap({ actor: fresh, displayName: '新老師' });
    assert.equal((await submitCommand(db, cmd, { hooks: loseResponse() })).status, SubmitStatus.UNKNOWN);
    const r = await submitCommand(db, cmd, { afterUnknown: true });
    assert.equal(r.status, SubmitStatus.COMPLETED);
    assert.equal(r.replayed, true);
    // 同一個實例之後讀自己的空間與收據可以成功（建立前沒有讀過這些文件）
    assert.equal((await getDoc(doc(db, 'workspaces/ws_fresh2'))).data().ownerUid, fresh.uid);
    assert.equal((await queryReceipt(db, cmd)).status, SubmitStatus.COMPLETED);
  });

  it('已經建立過（另一個操作）：衝突', async () => {
    await allow();
    const db = dbAs(env, fresh);
    await submitCommand(db, C.bootstrap({ actor: fresh, displayName: 'A' }));
    assert.equal((await submitCommand(db, C.bootstrap({ actor: fresh, displayName: 'B' }))).status, SubmitStatus.CONFLICT);
  });

  it('seed 帳號（空間不是 ws_{uid}）：衝突', async () => {
    assert.equal((await submitCommand(owner(), C.bootstrap({ actor: USERS.sc01, displayName: 'x' }))).status, SubmitStatus.CONFLICT);
  });

  it('不在白名單：未獲允許', async () => {
    assert.equal((await submitCommand(dbAs(env, USERS.stranger), C.bootstrap({ actor: USERS.stranger, displayName: 'x' }))).status, SubmitStatus.FORBIDDEN);
  });
});

