// 收據查詢（ARCHITECTURE §6「查詢結果」；SPEC §5 第 9–12 項的 Rules 部分）
// D-37：不存在的收據只對空間主人 owner(w) 回「不存在」（交易第 1 步需要）；
// 已存在的收據需要本人＋owner(w)；其他情況一律 permission-denied。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { collection, doc, getDoc, getDocs, runTransaction } from 'firebase/firestore';
import * as cmd from './commands.js';
import { USERS, assertFails, assertSucceeds, commit, dbAnon, dbAs, loadSeed, readRaw, setupEnv, writeRaw } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const receipt = (w, op) => `workspaces/${w}/operationReceipts/${op}`;
let env;

before(async () => { env = await setupEnv('receipts'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const committedRename = async () => {
  const r = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' });
  await commit(dbAs(env, USERS.sc01), r.writes);
  return r.opId;
};

describe('收據讀取', () => {
  it('允許：主人讀自己的收據（查詢結果）', async () => {
    const opId = await committedRename();
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, opId))));
    assert.equal(snap.data().currentVersion, 2);
    assert.equal(snap.data().commandType, 'class.update');
  });

  it('允許：主人讀自己空間中不存在的收據，得到「不存在」', async () => {
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, randomUUID()))));
    assert.equal(snap.exists(), false);
  });

  it('拒絕：其他已開通老師讀別人空間中不存在的收據（不透露「不存在」）', async () => {
    for (const u of [USERS.a17, USERS.nobody, USERS.admin]) {
      await assertFails(getDoc(doc(dbAs(env, u), receipt(SC01.w, randomUUID()))));
    }
  });

  it('拒絕：未開通、未登入帳號讀任何收據', async () => {
    await assertFails(getDoc(doc(dbAs(env, USERS.stranger), receipt(SC01.w, randomUUID()))));
    await assertFails(getDoc(doc(dbAnon(env), receipt(SC01.w, randomUUID()))));
  });

  it('拒絕：別人讀我的收據（其他老師、平台管理者）', async () => {
    const opId = await committedRename();
    for (const u of [USERS.a17, USERS.multi, USERS.admin]) {
      await assertFails(getDoc(doc(dbAs(env, u), receipt(SC01.w, opId))));
    }
  });

  it('拒絕：主人空間中不屬於自己的收據（principalId 是別人）', async () => {
    const opId = randomUUID();
    await writeRaw(env, receipt(SC01.w, opId), { operationId: opId, principalId: USERS.a17.uid, workspaceId: SC01.w });
    await assertFails(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, opId))));
  });

  it('拒絕：白名單被撤銷或帳號被停用後讀自己先前的收據（「目前無法存取」，SPEC §5 第 11 項）', async () => {
    const opId = await committedRename();
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistRevoke(env, USERS.admin, USERS.sc01.email)).writes);
    await assertFails(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, opId))));
    await assertFails(getDoc(doc(dbAs(env, USERS.sc01), receipt(SC01.w, randomUUID()))));
  });

  it('拒絕：第一次登入、尚未建立空間時讀收據（網頁改以 principal 是否存在判斷是否已建立）', async () => {
    const person = { uid: 'fresh', email: 'fresh@example.test', displayName: '新老師（虛構）' };
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, person.email)).writes);
    await assertFails(getDoc(doc(dbAs(env, person), receipt(`ws_${person.uid}`, randomUUID()))));
    // 建立後，主人可以讀到這次的收據
    const { opId, writes } = cmd.bootstrap(person);
    await commit(dbAs(env, person), writes);
    await assertSucceeds(getDoc(doc(dbAs(env, person), receipt(`ws_${person.uid}`, opId))));
  });

  it('允許：平台管理者讀自己空間中的管理操作收據', async () => {
    const { opId, writes } = await cmd.allowlistAdd(env, USERS.admin, 'z@example.test');
    await commit(dbAs(env, USERS.admin), writes);
    const w = (await readRaw(env, `principals/${USERS.admin.uid}`)).homeWorkspaceId;
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.admin), receipt(w, opId))));
  });

  it('拒絕：列出收據；讀事件、稽核、修訂', async () => {
    const opId = await committedRename();
    const db = dbAs(env, USERS.sc01);
    await assertFails(getDocs(collection(db, `workspaces/${SC01.w}/operationReceipts`)));
    await assertFails(getDoc(doc(db, `workspaces/${SC01.w}/events/${opId}`)));
    await assertFails(getDoc(doc(db, `workspaces/${SC01.w}/auditLog/${opId}`)));
    await assertFails(getDoc(doc(db, `workspaces/${SC01.w}/classes/${SC01.c}/revisions/2`)));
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
