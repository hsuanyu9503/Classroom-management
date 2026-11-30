// SPEC §5 第 14 項：不符合受控寫入樣板的寫入全部被拒絕
// （少一份文件、版本跳號、改到白名單外欄位、偽造身分、刪除、自我加入他人班級、提升自己角色）
import { after, before, beforeEach, describe, it } from 'node:test';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import * as cmd from './commands.js';
import {
  AUDIT, EVENT, RECEIPT, REVISION, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, setupEnv, tamper,
} from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const A17 = { w: 'WS-A17', c: 'CLASS-606-A17' };
const CLASS = /\/classes\/CLASS-606-SC01$/;
let env;

before(async () => { env = await setupEnv('template'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);
const rename = () => cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '新名稱' });

describe('樣板：少一份文件', () => {
  it('對照：完整的操作可以送出', async () => {
    await assertSucceeds(commit(owner(), (await rename()).writes));
  });
  for (const [name, re] of [['收據', RECEIPT], ['事件', EVENT], ['稽核', AUDIT], ['修訂', REVISION], ['目標文件', CLASS]]) {
    it(`缺少${name}時拒絕`, async () => {
      await assertFails(commit(owner(), tamper.drop((await rename()).writes, re)));
    });
  }
  it('建班時缺少擁有者 membership 時拒絕', async () => {
    const { writes } = await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'C9' });
    await assertFails(commit(owner(), tamper.drop(writes, /\/members\//)));
  });
  it('接受邀請時缺少邀請更新時拒絕', async () => {
    await commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email })).writes);
    const { writes } = await cmd.inviteAccept(env, USERS.nobody, SC01);
    await assertFails(commit(dbAs(env, USERS.nobody), tamper.drop(writes, /\/invites\//)));
  });
});

describe('樣板：版本', () => {
  it('版本跳號（+2）時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, CLASS, (x) => ({ ...x, version: x.version + 1 }))));
  });
  it('收據 currentVersion 與目標不符時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, RECEIPT, (x) => ({ ...x, currentVersion: x.currentVersion + 1 }))));
  });
  it('收據 expectedVersion 不是目前版本（過期內容）時拒絕', async () => {
    const stale = await rename();
    await commit(owner(), (await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '別的裝置' })).writes);
    await assertFails(commit(owner(), stale.writes));
  });
  it('修訂編號與新版本不符時拒絕', async () => {
    const { writes } = await rename();
    const moved = writes.map((x) => (REVISION.test(x.path) ? { ...x, path: x.path.replace(/\/\d+$/, '/9') } : x));
    await assertFails(commit(owner(), moved));
  });
});

describe('樣板：修訂內容', () => {
  it('before 與寫入前不符時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, REVISION, (x) => ({ ...x, before: { ...x.before, name: '假的' } }))));
  });
  it('after 與寫入後不符時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, REVISION, (x) => ({ ...x, after: { ...x.after, name: '假的' } }))));
  });
  it('changedFields 漏列時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, REVISION, (x) => ({ ...x, changedFields: x.changedFields.filter((f) => f !== 'name') }))));
  });
});

describe('樣板：白名單外欄位與命令不符', () => {
  it('修改班級時改到 ownerUid 時拒絕', async () => {
    const { writes } = await rename();
    const w2 = tamper.patch(writes, CLASS, (x) => ({ ...x, ownerUid: USERS.multi.uid }));
    await assertFails(commit(owner(), tamper.patch(w2, REVISION, (x) => ({ ...x, after: { ...x.after, ownerUid: USERS.multi.uid } }))));
  });
  it('目標多一個未定義欄位時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, CLASS, (x) => ({ ...x, extra: 1 }))));
  });
  it('收據多一個未定義欄位時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, RECEIPT, (x) => ({ ...x, requestHash: 'x' }))));
  });
  it('收據命令（class.archive）與實際修改（改名）不符時拒絕', async () => {
    const { writes } = await rename();
    const w2 = tamper.patch(writes, RECEIPT, (x) => ({ ...x, commandType: 'class.archive', intent: {} }));
    const w3 = tamper.patch(w2, EVENT, (x) => ({ ...x, eventType: 'class.archive' }));
    await assertFails(commit(owner(), tamper.patch(w3, AUDIT, (x) => ({ ...x, action: 'class.archive' }))));
  });
  it('收據 intent 與實際修改不符時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, name: '別的' } }))));
  });
  it('事件或稽核內容與收據不符時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, EVENT, (x) => ({ ...x, sourceVersion: 99 }))));
    await assertFails(commit(owner(), tamper.patch(writes, AUDIT, (x) => ({ ...x, decision: 'deny' }))));
  });
  it('operationId 不是 UUID v4 時拒絕', async () => {
    const { writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' });
    const bad = 'not-a-uuid';
    const re = (s) => s.replace(/[0-9a-f-]{36}/, bad);
    const w2 = writes.map((x) => ({
      path: re(x.path),
      data: { ...x.data, ...(x.data.operationId ? { operationId: bad } : {}), ...(x.data.lastOperationId ? { lastOperationId: bad } : {}) },
    }));
    await assertFails(commit(owner(), w2));
  });
  it('收據放在其他空間時拒絕', async () => {
    const { writes } = await rename();
    const moved = writes.map((x) => ([RECEIPT, EVENT, AUDIT].some((re) => re.test(x.path))
      ? { path: x.path.replace('workspaces/WS-SC01/', 'workspaces/ws_seed-nobody/'), data: { ...x.data, workspaceId: 'ws_seed-nobody' } }
      : x));
    await assertFails(commit(owner(), moved));
  });
});

describe('樣板：偽造身分', () => {
  it('收據 principalId 是別人時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, RECEIPT, (x) => ({ ...x, principalId: USERS.multi.uid }))));
  });
  it('updatedBy 是別人時拒絕', async () => {
    const { writes } = await rename();
    const w2 = tamper.patch(writes, CLASS, (x) => ({ ...x, updatedBy: USERS.multi.uid }));
    await assertFails(commit(owner(), tamper.patch(w2, REVISION, (x) => ({ ...x, after: { ...x.after, updatedBy: USERS.multi.uid } }))));
  });
  it('稽核 principalId 是別人時拒絕', async () => {
    const { writes } = await rename();
    await assertFails(commit(owner(), tamper.patch(writes, AUDIT, (x) => ({ ...x, principalId: USERS.multi.uid }))));
  });
  it('別人送出擁有者組好的操作時拒絕', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await rename()).writes));
  });
});

describe('樣板：重送與重放', () => {
  it('同一個 operationId 不能提交第二次（收據只能建立一次）', async () => {
    const first = await rename();
    await assertSucceeds(commit(owner(), first.writes));
    // 以最新內容重新組裝、但沿用同一個 operationId：只有「收據已存在」這一點不同
    const replay = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '第二次', opId: first.opId });
    await assertFails(commit(owner(), replay.writes));
    // 對照：換新的 operationId 就可以送出
    await assertSucceeds(commit(owner(), (await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '第二次' })).writes));
  });
  it('只改目標並指向先前的收據（重放）時拒絕', async () => {
    const first = await rename();
    await commit(owner(), first.writes);
    await assertFails(updateDoc(doc(owner(), `workspaces/${SC01.w}/classes/${SC01.c}`), {
      name: '重放', version: 3, lastOperationId: first.opId, updatedAt: serverTimestamp(), updatedBy: USERS.sc01.uid,
    }));
  });
  it('收據、事件、稽核、修訂建立後不能修改', async () => {
    const { opId, writes } = await rename();
    await commit(owner(), writes);
    const db = owner();
    await assertFails(updateDoc(doc(db, `workspaces/${SC01.w}/operationReceipts/${opId}`), { status: 'x' }));
    await assertFails(setDoc(doc(db, `workspaces/${SC01.w}/events/${opId}`), { x: 1 }));
    await assertFails(setDoc(doc(db, `workspaces/${SC01.w}/auditLog/${opId}`), { x: 1 }));
    await assertFails(setDoc(doc(db, `workspaces/${SC01.w}/classes/${SC01.c}/revisions/2`), { x: 1 }));
  });
});

describe('樣板：刪除一律拒絕', () => {
  it('擁有者不能刪除任何文件', async () => {
    const { opId, writes } = await rename();
    await commit(owner(), writes);
    const db = owner();
    for (const p of [
      `workspaces/${SC01.w}/classes/${SC01.c}`,
      `workspaces/${SC01.w}/classes/${SC01.c}/members/${USERS.multi.uid}`,
      `workspaces/${SC01.w}/classes/${SC01.c}/members/${USERS.sc01.uid}`,
      `workspaces/${SC01.w}/classes/${SC01.c}/invites/${USERS.multi.email}`,
      `workspaces/${SC01.w}/classes/${SC01.c}/meta/roster`,
      `workspaces/${SC01.w}/students/STU-SC01-01`,
      `workspaces/${SC01.w}/enrollments/ENR-SC01-01`,
      `workspaces/${SC01.w}/operationReceipts/${opId}`,
      `workspaces/${SC01.w}`,
      `principals/${USERS.sc01.uid}`,
    ]) {
      await assertFails(deleteDoc(doc(db, p)));
    }
  });
  it('平台管理者不能刪除白名單、人員', async () => {
    const db = dbAs(env, USERS.admin);
    await assertFails(deleteDoc(doc(db, `allowlist/${USERS.nobody.email}`)));
    await assertFails(deleteDoc(doc(db, `principals/${USERS.nobody.uid}`)));
  });
});

describe('樣板：直接寫入（不經樣板）一律拒絕', () => {
  it('擁有者直接改班級名稱', async () => {
    await assertFails(updateDoc(doc(owner(), `workspaces/${SC01.w}/classes/${SC01.c}`), { name: 'x' }));
  });
  it('直接建立收據、事件、稽核', async () => {
    const { writes } = await rename();
    for (const re of [RECEIPT, EVENT, AUDIT]) {
      const x = writes.find((y) => re.test(y.path));
      await assertFails(setDoc(doc(owner(), x.path), x.data));
    }
  });
});

describe('自我加入他人班級、提升自己角色', () => {
  it('沒有邀請時自己建立 membership', async () => {
    const { writes } = await cmd.classCreate(env, USERS.nobody, { w: 'WS-A17', c: 'CLASS-606-A17' });
    await assertFails(commit(dbAs(env, USERS.nobody), writes));
    await assertFails(setDoc(doc(dbAs(env, USERS.nobody), `workspaces/${A17.w}/classes/${A17.c}/members/${USERS.nobody.uid}`), {
      uid: USERS.nobody.uid, status: 'active', isOwner: false,
    }));
  });
  it('自己幫自己建立邀請再接受', async () => {
    await assertFails(commit(dbAs(env, USERS.nobody), (await cmd.inviteCreate(env, USERS.nobody, { ...A17, email: USERS.nobody.email })).writes));
  });
  it('受邀成員把自己改成擁有者或加 capability', async () => {
    const path = `workspaces/${A17.w}/classes/${A17.c}/members/${USERS.multi.uid}`;
    const db = dbAs(env, USERS.multi);
    await assertFails(updateDoc(doc(db, path), { isOwner: true }));
    await assertFails(updateDoc(doc(db, path), { capabilities: ['attendance.read', 'attendance.write'] }));
    await assertFails(updateDoc(doc(db, path), { rolePreset: 'homeroom_teacher' }));
  });
  it('接受邀請時改成其他角色、擁有者或多加 capability', async () => {
    await commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email, rolePreset: 'subject_teacher' })).writes);
    const db = dbAs(env, USERS.nobody);
    const m = /\/members\/[^/]+$/;
    const base = (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes;
    const withMember = (fn) => {
      const w2 = tamper.patch(base, m, fn);
      return tamper.patch(w2, REVISION, (x) => ({ ...x, after: w2.find((y) => m.test(y.path) && !REVISION.test(y.path)).data }));
    };
    await assertFails(commit(db, withMember((x) => ({ ...x, rolePreset: 'homeroom_teacher', capabilities: ['attendance.read', 'attendance.write', 'attendance.revise', 'leave.read', 'leave.revise', 'leave.applicability.read', 'issue.read', 'roster.read'] }))));
    await assertFails(commit(db, withMember((x) => ({ ...x, isOwner: true }))));
    await assertFails(commit(db, withMember((x) => ({ ...x, capabilities: [...x.capabilities, 'class.manage'] }))));
    await assertSucceeds(commit(db, base));
  });
  it('擁有者把自己的擁有者身分移除、或移除自己', async () => {
    await assertFails(commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.sc01.uid })).writes));
  });
});
