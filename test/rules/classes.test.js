// 建班、班級設定、成員、邀請（SPEC §5 第 4、6、7 項；ARCHITECTURE §5）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, collectionGroup, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import * as cmd from './commands.js';
import {
  REVISION, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv, tamper,
} from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const A17 = { w: 'WS-A17', c: 'CLASS-606-A17' };
const classDoc = (x) => `workspaces/${x.w}/classes/${x.c}`;
let env;

before(async () => { env = await setupEnv('classes'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);
const CLASS_RE = /^workspaces\/[^/]+\/classes\/[^/]+$/;

// 改了目標後，修訂的 after 也要一起改，才能確定被拒絕的原因是目標本身
function patchTarget(writes, re, fn) {
  const w2 = tamper.patch(writes, re, fn);
  const target = w2.find((x) => re.test(x.path));
  return tamper.patch(w2, REVISION, (x) => ({ ...x, after: target.data }));
}

describe('class.create', () => {
  it('允許：導師班（科目可空）、科任班（有科目）', async () => {
    await assertSucceeds(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'H1' })).writes));
    await assertSucceeds(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'S1', role: 'subject_teacher', subject: '數學' })).writes));
    const m = await readRaw(env, `workspaces/WS-SC01/classes/S1/members/${USERS.sc01.uid}`);
    assert.equal(m.isOwner, true);
    assert.equal(m.rolePreset, 'subject_teacher');
  });

  it('拒絕：選科任時沒填科目或只有空白（SPEC §5 第 4 項）', async () => {
    for (const subject of [null, '', '   ']) {
      await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'S2', role: 'subject_teacher', subject })).writes));
    }
  });

  it('拒絕：建在別人的空間（SPEC §5 第 4 項）', async () => {
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-A17', c: 'X1' })).writes));
    // 新老師也不能建在 seed 老師的空間
    await assertFails(commit(dbAs(env, USERS.nobody), (await cmd.classCreate(env, USERS.nobody, { w: 'WS-SC01', c: 'X2' })).writes));
  });

  it('拒絕：已存在的班級 ID、學期格式錯誤、名稱空白、角色不在清單', async () => {
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { ...SC01 })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T1', termId: '2026' })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T2', name: ' ' })).writes));
    await assertFails(commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T3', role: 'owner' })).writes));
  });

  it('拒絕：ownerUid 是別人、擁有者 membership 角色與班級不符或多 capability', async () => {
    const base = (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'T4' })).writes;
    await assertFails(commit(owner(), patchTarget(base, CLASS_RE, (x) => ({ ...x, ownerUid: USERS.multi.uid }))));
    const m = /\/members\/[^/]+$/;
    await assertFails(commit(owner(), tamper.patch(base, m, (x) => ({ ...x, rolePreset: 'subject_teacher', capabilities: ['attendance.read', 'leave.applicability.read', 'roster.read'] }))));
    await assertFails(commit(owner(), tamper.patch(base, m, (x) => ({ ...x, capabilities: [...x.capabilities, 'class.manage'] }))));
    await assertFails(commit(owner(), tamper.patch(base, m, (x) => ({ ...x, uid: USERS.multi.uid }))));
  });
});

describe('班級讀取', () => {
  it('允許：擁有者與受邀成員讀班級', async () => {
    await assertSucceeds(getDoc(doc(owner(), classDoc(SC01))));
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.multi), classDoc(SC01))));
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.multi), classDoc(A17))));
  });

  it('拒絕：非成員、其他班擁有者讀班級；列出班級', async () => {
    await assertFails(getDoc(doc(dbAs(env, USERS.nobody), classDoc(SC01))));
    await assertFails(getDoc(doc(dbAs(env, USERS.a17), classDoc(SC01))));
    await assertFails(getDocs(collection(owner(), `workspaces/${SC01.w}/classes`)));
  });

  it('「沒有權限」與「不存在」相同：都被拒絕（SPEC §5 第 12 項）', async () => {
    const db = dbAs(env, USERS.nobody);
    const denied = await getDoc(doc(db, classDoc(SC01))).then(() => null, (e) => e.code);
    const missing = await getDoc(doc(db, 'workspaces/WS-SC01/classes/NO-SUCH-CLASS')).then(() => null, (e) => e.code);
    assert.equal(denied, 'permission-denied');
    assert.equal(missing, 'permission-denied');
  });

  it('成員有效期間外（validFrom 在未來）被拒絕', async () => {
    const path = `${classDoc(SC01)}/members/${USERS.multi.uid}`;
    const m = await readRaw(env, path);
    const { Timestamp } = await import('firebase/firestore');
    await env.withSecurityRulesDisabled(async (ctx) => {
      const { setDoc } = await import('firebase/firestore');
      await setDoc(doc(ctx.firestore(), path), { ...m, validFrom: Timestamp.fromMillis(Date.now() + 86_400_000) });
    });
    await assertFails(getDoc(doc(dbAs(env, USERS.multi), classDoc(SC01))));
  });
});

describe('class.update、class.archive', () => {
  it('拒絕：受邀成員修改或封存班級', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.classUpdate(env, USERS.multi, { ...SC01, name: 'x' })).writes));
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.classArchive(env, USERS.multi, SC01)).writes));
  });

  it('拒絕：修改時改教學角色；修改時同時封存', async () => {
    const { writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' });
    await assertFails(commit(owner(), patchTarget(writes, CLASS_RE, (x) => ({ ...x, ownerTeachingRole: 'subject_teacher', subject: '英語' }))));
    await assertFails(commit(owner(), patchTarget(writes, CLASS_RE, (x) => ({ ...x, status: 'archived' }))));
  });

  it('拒絕：封存後修改、再次封存、邀請、名冊操作', async () => {
    await commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes);
    await assertFails(commit(owner(), (await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' })).writes));
    await assertFails(commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes));
    await assertFails(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email })).writes));
    await assertFails(commit(owner(), (await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-01' })).writes));
  });

  it('允許：封存後成員仍可讀取；擁有者仍可移除成員', async () => {
    await commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes);
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.multi), classDoc(SC01))));
    await assertSucceeds(commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.multi.uid })).writes));
  });
});

describe('members 讀取（含班級選擇頁的 collection group 查詢）', () => {
  it('允許：擁有者列出本班成員；成員讀自己的 membership', async () => {
    const snap = await assertSucceeds(getDocs(collection(owner(), `${classDoc(SC01)}/members`)));
    assert.equal(snap.size, 2);
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.multi), `${classDoc(SC01)}/members/${USERS.multi.uid}`)));
  });

  it('允許：C1 以 collectionGroup 只查自己的 membership，自建＋受邀都在（SPEC §5 第 7 項）', async () => {
    const db = dbAs(env, USERS.multi);
    const snap = await assertSucceeds(getDocs(query(collectionGroup(db, 'members'), where('uid', '==', USERS.multi.uid))));
    assert.deepEqual(snap.docs.map((d) => d.data().classId).sort(), ['CLASS-606-A17', 'CLASS-606-SC01']);
  });

  it('拒絕：受邀成員列出本班成員、讀其他成員；collectionGroup 不加 uid 條件或查別人', async () => {
    const db = dbAs(env, USERS.multi);
    await assertFails(getDocs(collection(db, `${classDoc(SC01)}/members`)));
    await assertFails(getDoc(doc(db, `${classDoc(SC01)}/members/${USERS.sc01.uid}`)));
    await assertFails(getDocs(collectionGroup(db, 'members')));
    await assertFails(getDocs(query(collectionGroup(db, 'members'), where('uid', '==', USERS.sc01.uid))));
  });
});

describe('invite.create', () => {
  it('允許：擁有者邀請（導師或科任）', async () => {
    await assertSucceeds(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'a@example.test', rolePreset: 'homeroom_teacher' })).writes));
    await assertSucceeds(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'b@example.test' })).writes));
  });

  it('拒絕：受邀成員邀請他人（SPEC §5 第 6 項）', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.inviteCreate(env, USERS.multi, { ...SC01, email: 'c@example.test' })).writes));
  });

  it('拒絕：邀請自己、角色是擁有者、email 大寫或格式錯誤', async () => {
    await assertFails(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.sc01.email })).writes));
    await assertFails(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'd@example.test', rolePreset: 'owner' })).writes));
    await assertFails(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'D@example.test' })).writes));
    await assertFails(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'no-at-sign' })).writes));
  });

  it('拒絕：邀請的班級資訊與班級不符、邀請者是別人', async () => {
    const { writes } = await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'e@example.test' });
    const inv = /\/invites\/[^/]+$/;
    await assertFails(commit(owner(), patchTarget(writes, inv, (x) => ({ ...x, className: '假班級' }))));
    await assertFails(commit(owner(), patchTarget(writes, inv, (x) => ({ ...x, invitedBy: USERS.multi.uid }))));
  });

  it('拒絕：已接受且成員仍在班上時重新邀請（改角色）', async () => {
    await assertFails(commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.multi.email, rolePreset: 'subject_teacher' })).writes));
  });
});

describe('invite.accept、invite.revoke（SPEC §5 第 6 項）', () => {
  const inviteNobody = async (rolePreset = 'subject_teacher') =>
    commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email, rolePreset })).writes);

  it('允許：受邀者讀自己的邀請（collectionGroup 依 email）並接受，依角色取得權限', async () => {
    await inviteNobody();
    const db = dbAs(env, USERS.nobody);
    const snap = await assertSucceeds(getDocs(query(collectionGroup(db, 'invites'), where('email', '==', USERS.nobody.email))));
    assert.equal(snap.size, 1);
    await assertFails(getDoc(doc(db, classDoc(SC01))));
    await assertSucceeds(commit(db, (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes));
    // 注意：同一個 SDK 實例先前讀取被拒的文件，之後再讀仍會被拒（Emulator 實測，見 HANDOFF §6）；
    // 這裡用新的實例確認 Rules 的判斷。
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.nobody), classDoc(SC01))));
    const m = await readRaw(env, `${classDoc(SC01)}/members/${USERS.nobody.uid}`);
    assert.equal(m.rolePreset, 'subject_teacher');
    assert.equal(m.isOwner, false);
  });

  it('拒絕：撤銷後接受', async () => {
    await inviteNobody();
    await commit(owner(), (await cmd.inviteRevoke(env, USERS.sc01, { ...SC01, email: USERS.nobody.email })).writes);
    await assertFails(commit(dbAs(env, USERS.nobody), (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes));
  });

  it('拒絕：別人接受不是給他的邀請；別人讀邀請', async () => {
    await inviteNobody();
    const { writes } = await cmd.inviteAccept(env, USERS.nobody, SC01);
    const stolen = writes.map((x) => ({
      path: x.path.replace(USERS.nobody.uid, USERS.a17.uid),
      data: x.data.uid ? { ...x.data, uid: USERS.a17.uid, email: USERS.a17.email } : x.data,
    }));
    await assertFails(commit(dbAs(env, USERS.a17), stolen));
    await assertFails(getDoc(doc(dbAs(env, USERS.a17), `${classDoc(SC01)}/invites/${USERS.nobody.email}`)));
    await assertFails(getDocs(query(collectionGroup(dbAs(env, USERS.a17), 'invites'), where('email', '==', USERS.nobody.email))));
  });

  it('拒絕：重複接受、受邀者撤銷邀請、受邀成員撤銷別人的邀請', async () => {
    await inviteNobody();
    await commit(dbAs(env, USERS.nobody), (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes);
    await assertFails(commit(dbAs(env, USERS.nobody), (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes));
    await commit(owner(), (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'f@example.test' })).writes);
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.inviteRevoke(env, USERS.multi, { ...SC01, email: 'f@example.test' })).writes));
  });

  it('拒絕：班級封存後接受', async () => {
    await inviteNobody();
    await commit(owner(), (await cmd.classArchive(env, USERS.sc01, SC01)).writes);
    await assertFails(commit(dbAs(env, USERS.nobody), (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes));
  });
});

describe('member.remove（SPEC §5 第 6 項）', () => {
  it('允許：擁有者移除成員後，對方讀取被拒絕', async () => {
    const db = dbAs(env, USERS.multi);
    await assertSucceeds(getDoc(doc(db, classDoc(SC01))));
    await assertSucceeds(commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.multi.uid })).writes));
    await assertFails(getDoc(doc(db, classDoc(SC01))));
    // 另一個班不受影響
    await assertSucceeds(getDoc(doc(db, classDoc(A17))));
  });

  it('拒絕：受邀成員移除他人；擁有者移除自己；移除已移除的成員', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.memberRemove(env, USERS.multi, { ...SC01, memberUid: USERS.sc01.uid })).writes));
    await assertFails(commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.sc01.uid })).writes));
    await commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.multi.uid })).writes);
    await assertFails(commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.multi.uid })).writes));
  });

  it('拒絕：移除時改角色', async () => {
    const { writes } = await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.multi.uid });
    await assertFails(commit(owner(), patchTarget(writes, /\/members\/[^/]+$/, (x) => ({ ...x, rolePreset: 'subject_teacher' }))));
  });

  it('拒絕：被移除者沒有新邀請就自己恢復', async () => {
    await commit(owner(), (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.multi.uid })).writes);
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.inviteAccept(env, USERS.multi, SC01)).writes));
  });
});
