// 身分、白名單、人員、平台管理者（SPEC §5 第 2、3 項；D-04、D-06）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, collectionGroup, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import * as cmd from './commands.js';
import {
  USERS, assertFails, assertSucceeds, commit, dbAnon, dbAs, loadSeed, readRaw, setupEnv, tamper,
} from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const classDoc = `workspaces/${SC01.w}/classes/${SC01.c}`;
let env;

before(async () => { env = await setupEnv('identity'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const newTeacher = { uid: 'new-teacher', email: 'new.teacher@example.test', displayName: '新老師（虛構）' };
const allowNew = async () =>
  commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, newTeacher.email)).writes);

// seed 中的代表性文件（任何非成員都不得讀取）
const SAMPLE_PATHS = [
  classDoc,
  `${classDoc}/members/${USERS.sc01.uid}`,
  `${classDoc}/invites/${USERS.multi.email}`,
  `${classDoc}/meta/roster`,
  `workspaces/${SC01.w}`,
  `workspaces/${SC01.w}/students/STU-SC01-01`,
  `workspaces/${SC01.w}/enrollments/ENR-SC01-01`,
  `principals/${USERS.sc01.uid}`,
  `allowlist/${USERS.sc01.email}`,
  `platformAdmins/${USERS.admin.uid}`,
];

describe('未登入、未開通、未驗證', () => {
  it('未登入讀不到任何文件', async () => {
    for (const p of SAMPLE_PATHS) await assertFails(getDoc(doc(dbAnon(env), p)));
  });

  it('不在白名單（stranger）讀不到任何資料、也無法建立個人空間', async () => {
    const db = dbAs(env, USERS.stranger);
    for (const p of SAMPLE_PATHS) await assertFails(getDoc(doc(db, p)));
    await assertFails(commit(db, cmd.bootstrap(USERS.stranger).writes));
    await assertFails(getDocs(collectionGroup(db, 'members')));
  });

  it('stranger 查自己的白名單項目只得到「不存在」（A3 判斷用，不含任何資料）', async () => {
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.stranger), `allowlist/${USERS.stranger.email}`)));
    assert.equal(snap.exists(), false);
  });

  it('email 未驗證或不是 Google 登入時，白名單內的帳號也被拒絕', async () => {
    await allowNew();
    for (const token of [{ email_verified: false }, { firebase: { sign_in_provider: 'password' } }]) {
      const db = dbAs(env, newTeacher, token);
      await assertFails(commit(db, cmd.bootstrap(newTeacher).writes));
      await assertFails(getDoc(doc(dbAs(env, USERS.sc01, token), classDoc)));
    }
  });

  it('白名單比對不分大小寫（token email 有大寫）', async () => {
    await allowNew();
    const upper = { ...newTeacher, email: 'New.Teacher@example.test' };
    await assertSucceeds(commit(dbAs(env, upper), cmd.bootstrap(upper).writes));
  });
});

describe('A4 第一次登入（workspace.bootstrap）', () => {
  it('允許：白名單內第一次登入', async () => {
    await allowNew();
    await assertSucceeds(commit(dbAs(env, newTeacher), cmd.bootstrap(newTeacher).writes));
  });

  it('拒絕：已有 principal 時再建立一次', async () => {
    await allowNew();
    await commit(dbAs(env, newTeacher), cmd.bootstrap(newTeacher).writes);
    await assertFails(commit(dbAs(env, newTeacher), cmd.bootstrap(newTeacher).writes));
  });

  it('拒絕：幫別人建立、空間不是 ws_{uid}、email 不符、狀態不是 active', async () => {
    await allowNew();
    const db = dbAs(env, newTeacher);
    await assertFails(commit(db, cmd.bootstrap({ ...newTeacher, uid: 'someone-else' }).writes));
    const { writes } = cmd.bootstrap(newTeacher);
    await assertFails(commit(db, tamper.patch(writes, /^principals\/new-teacher$/, (x) => ({ ...x, homeWorkspaceId: 'WS-SC01' }))));
    await assertFails(commit(db, tamper.patch(writes, /^principals\/new-teacher$/, (x) => ({ ...x, email: 'other@example.test' }))));
    await assertFails(commit(db, tamper.patch(writes, /^principals\/new-teacher$/, (x) => ({ ...x, status: 'disabled' }))));
    await assertFails(commit(db, tamper.drop(writes, /^workspaces\/ws_new-teacher$/)));
  });

  it('拒絕：空白顯示名稱', async () => {
    await allowNew();
    await assertFails(commit(dbAs(env, newTeacher), cmd.bootstrap(newTeacher, { displayName: '   ' }).writes));
  });
});

describe('白名單撤銷與帳號停用（SPEC §5 第 3 項）', () => {
  it('撤銷白名單後，該帳號下一次讀寫被拒絕', async () => {
    const db = dbAs(env, USERS.sc01);
    await assertSucceeds(getDoc(doc(db, classDoc)));
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistRevoke(env, USERS.admin, USERS.sc01.email)).writes);
    await assertFails(getDoc(doc(db, classDoc)));
    await assertFails(commit(db, (await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' })).writes));
  });

  it('停用帳號後，該帳號下一次讀寫被拒絕', async () => {
    const db = dbAs(env, USERS.multi);
    await assertSucceeds(getDoc(doc(db, classDoc)));
    await commit(dbAs(env, USERS.admin), (await cmd.principalDisable(env, USERS.admin, USERS.multi.uid)).writes);
    await assertFails(getDoc(doc(db, classDoc)));
    await assertFails(getDocs(query(collectionGroup(db, 'members'), where('uid', '==', USERS.multi.uid))));
  });

  it('停用的帳號仍可讀自己的 principal（顯示「已停用」用）', async () => {
    await commit(dbAs(env, USERS.admin), (await cmd.principalDisable(env, USERS.admin, USERS.nobody.uid)).writes);
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.nobody), `principals/${USERS.nobody.uid}`)));
    assert.equal(snap.data().status, 'disabled');
  });
});

describe('平台管理者（D-04、D-06）', () => {
  it('允許：列出白名單、人員；讀自己的 platformAdmins', async () => {
    const db = dbAs(env, USERS.admin);
    await assertSucceeds(getDocs(collection(db, 'allowlist')));
    await assertSucceeds(getDocs(collection(db, 'principals')));
    await assertSucceeds(getDoc(doc(db, `platformAdmins/${USERS.admin.uid}`)));
  });

  it('拒絕：平台管理者讀取任何班級資料', async () => {
    const db = dbAs(env, USERS.admin);
    for (const p of SAMPLE_PATHS.filter((x) => x.startsWith('workspaces/'))) await assertFails(getDoc(doc(db, p)));
    await assertFails(getDocs(collection(db, `${classDoc}/members`)));
    await assertFails(getDocs(collection(db, `workspaces/${SC01.w}/students`)));
    await assertFails(getDocs(collectionGroup(db, 'members')));
    await assertFails(getDocs(collectionGroup(db, 'invites')));
  });

  it('拒絕：一般老師管理白名單、停用帳號、列出人員', async () => {
    const db = dbAs(env, USERS.sc01);
    await assertFails(getDocs(collection(db, 'allowlist')));
    await assertFails(getDocs(collection(db, 'principals')));
    await assertFails(getDoc(doc(db, `principals/${USERS.multi.uid}`)));
    await assertFails(getDoc(doc(db, `allowlist/${USERS.multi.email}`)));
    // 一般老師以自己的身分送出管理者操作
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.sc01, 'x@example.test')).writes));
    await assertFails(commit(db, (await cmd.principalDisable(env, USERS.sc01, USERS.multi.uid)).writes));
  });

  it('拒絕：停用自己或其他平台管理者；撤銷自己的白名單', async () => {
    const db = dbAs(env, USERS.admin);
    await assertFails(commit(db, (await cmd.principalDisable(env, USERS.admin, USERS.admin.uid)).writes));
    await assertFails(commit(db, (await cmd.allowlistRevoke(env, USERS.admin, USERS.admin.email)).writes));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `platformAdmins/${USERS.sc01.uid}`), { uid: USERS.sc01.uid });
    });
    await assertFails(commit(db, (await cmd.principalDisable(env, USERS.admin, USERS.sc01.uid)).writes));
  });

  it('拒絕：白名單 email 有大寫、格式錯誤、重複新增 active 項目', async () => {
    const db = dbAs(env, USERS.admin);
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.admin, 'Upper@example.test')).writes));
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.admin, 'not-an-email')).writes));
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.admin, USERS.nobody.email)).writes));
  });

  it('拒絕：停用帳號時順便改 email', async () => {
    const { writes } = await cmd.principalDisable(env, USERS.admin, USERS.nobody.uid);
    const p = /^principals\/seed-nobody$/;
    const w2 = tamper.patch(writes, p, (x) => ({ ...x, email: 'evil@example.test' }));
    await assertFails(commit(dbAs(env, USERS.admin), w2));
  });

  it('拒絕：已撤銷的管理者不能再管理', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `allowlist/${USERS.admin.email}`), { ...(await readRaw(env, `allowlist/${USERS.admin.email}`)), status: 'revoked' });
    });
    await assertFails(getDocs(collection(dbAs(env, USERS.admin), 'allowlist')));
  });
});

describe('platformAdmins', () => {
  it('非管理者讀不到別人的 platformAdmins，任何人都不能寫', async () => {
    await assertFails(getDoc(doc(dbAs(env, USERS.sc01), `platformAdmins/${USERS.admin.uid}`)));
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.sc01), `platformAdmins/${USERS.sc01.uid}`)));
    assert.equal(snap.exists(), false);
    await assertFails(setDoc(doc(dbAs(env, USERS.sc01), `platformAdmins/${USERS.sc01.uid}`), { uid: USERS.sc01.uid }));
    await assertFails(setDoc(doc(dbAs(env, USERS.admin), `platformAdmins/${USERS.sc01.uid}`), { uid: USERS.sc01.uid }));
  });
});
