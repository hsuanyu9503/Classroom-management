// 收據查詢（ARCHITECTURE §6「查詢結果」；SPEC §5 第 9–11 項的 Rules 部分）
// 負責人 2026-11-30 決定：不存在的收據對已開通帳號回「不存在」，讓交易第 1 步能確認尚未提交；
// 已存在的收據只有本人且仍有權限才能讀。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { collection, doc, getDoc, getDocs, runTransaction } from 'firebase/firestore';
import * as cmd from './commands.js';
import { USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, setupEnv } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const receipt = (w, op) => `workspaces/${w}/operationReceipts/${op}`;
let env;

before(async () => { env = await setupEnv('receipts'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

describe('收據讀取', () => {
  it('允許：本人讀自己的收據（查詢結果）', async () => {
    const { opId, writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' });
    await commit(dbAs(env, USERS.sc01), writes);
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, opId))));
    assert.equal(snap.data().currentVersion, 2);
    assert.equal(snap.data().commandType, 'class.update');
  });

  it('允許：已開通帳號讀不存在的收據，得到「不存在」', async () => {
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, randomUUID()))));
    assert.equal(snap.exists(), false);
  });

  it('拒絕：未開通、未登入帳號讀不存在的收據', async () => {
    await assertFails(getDoc(doc(dbAs(env, USERS.stranger), receipt(SC01.w, randomUUID()))));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), receipt(SC01.w, randomUUID()))));
  });

  it('拒絕：別人讀我的收據（包括同班成員與擁有者）', async () => {
    await commit(dbAs(env, USERS.sc01), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email })).writes);
    const { opId, writes } = await cmd.inviteAccept(env, USERS.nobody, SC01);
    await commit(dbAs(env, USERS.nobody), writes);
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.nobody), receipt(SC01.w, opId))));
    for (const u of [USERS.sc01, USERS.multi, USERS.admin]) {
      await assertFails(getDoc(doc(dbAs(env, u), receipt(SC01.w, opId))));
    }
  });

  it('拒絕：被移出班級後讀自己先前的收據（「目前無法存取」，SPEC §5 第 11 項）', async () => {
    const owner = dbAs(env, USERS.sc01);
    await commit(owner, (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email })).writes);
    const { opId, writes } = await cmd.inviteAccept(env, USERS.nobody, SC01);
    await commit(dbAs(env, USERS.nobody), writes);
    await commit(owner, (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.nobody.uid })).writes);
    await assertFails(getDoc(doc(dbAs(env, USERS.nobody), receipt(SC01.w, opId))));
  });

  it('拒絕：列出收據；讀事件、稽核、修訂', async () => {
    const { opId, writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' });
    const db = dbAs(env, USERS.sc01);
    await commit(db, writes);
    await assertFails(getDocs(collection(db, `workspaces/${SC01.w}/operationReceipts`)));
    await assertFails(getDoc(doc(db, `workspaces/${SC01.w}/events/${opId}`)));
    await assertFails(getDoc(doc(db, `workspaces/${SC01.w}/auditLog/${opId}`)));
    await assertFails(getDoc(doc(db, `workspaces/${SC01.w}/classes/${SC01.c}/revisions/2`)));
  });

  it('允許：第一次登入的帳號（尚無 principal）在交易中讀不存在的收據', async () => {
    const person = { uid: 'fresh', email: 'fresh@example.test', displayName: '新老師（虛構）' };
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, person.email)).writes);
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, person), receipt(`ws_${person.uid}`, randomUUID()))));
    assert.equal(snap.exists(), false);
  });
});

describe('交易流程（ARCHITECTURE §6 網頁端流程）', () => {
  it('交易中先讀收據與目標，再寫入，可以成功', async () => {
    const db = dbAs(env, USERS.sc01);
    const { opId, writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '交易' });
    await assertSucceeds(runTransaction(db, async (tx) => {
      const r = await tx.get(doc(db, receipt(SC01.w, opId)));
      assert.equal(r.exists(), false);
      const cls = await tx.get(doc(db, `workspaces/${SC01.w}/classes/${SC01.c}`));
      assert.equal(cls.data().version, 1);
      for (const { path, data } of writes) tx.set(doc(db, path), data);
    }));
  });
});
