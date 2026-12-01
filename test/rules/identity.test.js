// 身分、白名單、人員、平台管理者（SPEC §5 第 2、3 項；D-04、D-06）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, collectionGroup, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import * as cmd from './commands.js';
import {
  REVISION, USERS, assertFails, assertSucceeds, commit, dbAnon, dbAs, loadSeed, readRaw, setupEnv, tamper, writeRaw,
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

// seed 中的代表性文件（任何非主人都不得讀取）
const SAMPLE_PATHS = [
  classDoc,
  `${classDoc}/meta/roster`,
  `workspaces/${SC01.w}`,
  `workspaces/${SC01.w}/students/STU-SC01-01`,
  `workspaces/${SC01.w}/enrollments/ENR-SC01-01`,
  'workspaces/ws_seed-teacher-multi/settings/schedule',
  'workspaces/ws_seed-teacher-multi/timetables/115-1/slots/1-1',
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
    await assertFails(getDocs(collectionGroup(db, 'classes')));
  });

  it('stranger 查自己的白名單項目只得到「不存在」（A3 判斷用，不含任何資料）', async () => {
    const snap = await assertSucceeds(getDoc(doc(dbAs(env, USERS.stranger), `allowlist/${USERS.stranger.email}`)));
    assert.equal(snap.exists(), false);
  });

  it('email 未驗證或不是 Google 登入時，白名單內的帳號也被拒絕', async () => {
    await allowNew();
    for (const token of [{ email_verified: false }, { firebase: { sign_in_provider: 'password' } }]) {
      await assertFails(commit(dbAs(env, newTeacher, token), cmd.bootstrap(newTeacher).writes));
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

  it('拒絕：幫別人建立、空間不是 ws_{uid}、email 不符、狀態不是 active、少了空間', async () => {
    await allowNew();
    const db = dbAs(env, newTeacher);
    await assertFails(commit(db, cmd.bootstrap({ ...newTeacher, uid: 'someone-else' }).writes));
    const { writes } = cmd.bootstrap(newTeacher);
    const P = /^principals\/new-teacher$/;
    await assertFails(commit(db, tamper.patch(writes, P, (x) => ({ ...x, homeWorkspaceId: 'WS-SC01' }))));
    await assertFails(commit(db, tamper.patch(writes, P, (x) => ({ ...x, email: 'other@example.test' }))));
    await assertFails(commit(db, tamper.patch(writes, P, (x) => ({ ...x, status: 'disabled' }))));
    await assertFails(commit(db, tamper.drop(writes, /^workspaces\/ws_new-teacher$/)));
  });

  it('拒絕：把別人的空間據為己有（建立已存在的空間）', async () => {
    await allowNew();
    const { writes } = cmd.bootstrap(newTeacher);
    const hijack = writes.map((x) => ({ ...x, path: x.path.replace('ws_new-teacher', 'WS-SC01') }));
    await assertFails(commit(dbAs(env, newTeacher), hijack));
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
    await assertFails(getDoc(doc(dbAs(env, USERS.sc01), classDoc)));
    await assertFails(commit(dbAs(env, USERS.sc01), (await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: 'x' })).writes));
  });

  it('停用帳號後，該帳號下一次讀寫被拒絕', async () => {
    const path = 'workspaces/ws_seed-teacher-multi/classes/CLASS-701-M';
    await assertSucceeds(getDoc(doc(dbAs(env, USERS.multi), path)));
    await commit(dbAs(env, USERS.admin), (await cmd.principalDisable(env, USERS.admin, USERS.multi.uid)).writes);
    await assertFails(getDoc(doc(dbAs(env, USERS.multi), path)));
    await assertFails(getDocs(collection(dbAs(env, USERS.multi), 'workspaces/ws_seed-teacher-multi/classes')));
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

  it('拒絕：平台管理者讀取其他老師的空間資料（D-39：自己的空間不在此限）', async () => {
    const db = dbAs(env, USERS.admin);
    for (const p of SAMPLE_PATHS.filter((x) => x.startsWith('workspaces/'))) await assertFails(getDoc(doc(db, p)));
    await assertFails(getDocs(collection(db, `workspaces/${SC01.w}/classes`)));
    await assertFails(getDocs(collection(db, `workspaces/${SC01.w}/students`)));
    await assertFails(getDocs(collectionGroup(db, 'classes')));
    await assertFails(getDocs(collectionGroup(db, 'students')));
  });

  it('拒絕：一般老師管理白名單、停用帳號、列出人員', async () => {
    const db = dbAs(env, USERS.sc01);
    await assertFails(getDocs(collection(db, 'allowlist')));
    await assertFails(getDocs(collection(db, 'principals')));
    await assertFails(getDoc(doc(db, `principals/${USERS.multi.uid}`)));
    await assertFails(getDoc(doc(db, `allowlist/${USERS.multi.email}`)));
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.sc01, 'x@example.test')).writes));
    await assertFails(commit(db, (await cmd.principalDisable(env, USERS.sc01, USERS.multi.uid)).writes));
  });

  it('拒絕：自稱平台管理者（只有 platformAdmins 或只有白名單標記都不算）', async () => {
    // 只有 platformAdmins 文件、白名單沒有 platformAdmin 標記
    await writeRaw(env, `platformAdmins/${USERS.sc01.uid}`, { uid: USERS.sc01.uid });
    await assertFails(getDocs(collection(dbAs(env, USERS.sc01), 'allowlist')));
    // 只有白名單標記、沒有 platformAdmins 文件
    await writeRaw(env, `allowlist/${USERS.a17.email}`, { ...(await readRaw(env, `allowlist/${USERS.a17.email}`)), platformAdmin: true });
    await assertFails(getDocs(collection(dbAs(env, USERS.a17), 'allowlist')));
  });

  it('拒絕：停用自己或其他平台管理者；撤銷自己的白名單', async () => {
    const db = dbAs(env, USERS.admin);
    await assertFails(commit(db, (await cmd.principalDisable(env, USERS.admin, USERS.admin.uid)).writes));
    await assertFails(commit(db, (await cmd.allowlistRevoke(env, USERS.admin, USERS.admin.email)).writes));
    await writeRaw(env, `platformAdmins/${USERS.sc01.uid}`, { uid: USERS.sc01.uid });
    await assertFails(commit(db, (await cmd.principalDisable(env, USERS.admin, USERS.sc01.uid)).writes));
  });

  it('拒絕：撤銷其他平台管理者的白名單', async () => {
    // 第二位平台管理者（由本機管理程式設定：platformAdmins＋白名單標記）
    await writeRaw(env, `platformAdmins/${USERS.sc01.uid}`, { uid: USERS.sc01.uid });
    await writeRaw(env, `allowlist/${USERS.sc01.email}`, { ...(await readRaw(env, `allowlist/${USERS.sc01.email}`)), platformAdmin: true });
    await assertFails(commit(dbAs(env, USERS.admin), (await cmd.allowlistRevoke(env, USERS.admin, USERS.sc01.email)).writes));
    // 對照：一般老師可以撤銷
    await assertSucceeds(commit(dbAs(env, USERS.admin), (await cmd.allowlistRevoke(env, USERS.admin, USERS.a17.email)).writes));
  });

  it('拒絕：網頁「重新加入」已撤銷的平台管理者（標記會恢復管理者權限；D-38 只能由本機管理程式處理）', async () => {
    await writeRaw(env, `platformAdmins/${USERS.sc01.uid}`, { uid: USERS.sc01.uid });
    await writeRaw(env, `allowlist/${USERS.sc01.email}`, { ...(await readRaw(env, `allowlist/${USERS.sc01.email}`)), platformAdmin: true, status: 'revoked' });
    await assertFails(commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, USERS.sc01.email)).writes));
    // 對照：一般老師被撤銷後可以重新加入
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistRevoke(env, USERS.admin, USERS.a17.email)).writes);
    await assertSucceeds(commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, USERS.a17.email)).writes));
  });

  it('拒絕：網頁新增或重新加入時設定 platformAdmin、撤銷時改 platformAdmin', async () => {
    const db = dbAs(env, USERS.admin);
    const A = /^allowlist\/[^/]+$/;
    // 目標與修訂的 after 一起改，確定被拒絕的原因是 platformAdmin 本身
    const patchBoth = (writes, fn) => {
      const w2 = tamper.patch(writes, A, fn);
      return tamper.patch(w2, REVISION, (x) => ({ ...x, after: w2.find((y) => A.test(y.path)).data }));
    };
    const add = (await cmd.allowlistAdd(env, USERS.admin, 'y@example.test')).writes;
    await assertFails(commit(db, patchBoth(add, (x) => ({ ...x, platformAdmin: true }))));
    await assertFails(commit(db, patchBoth(add, (x) => { delete x.platformAdmin; return x; })));
    const revoke = (await cmd.allowlistRevoke(env, USERS.admin, USERS.a17.email)).writes;
    await assertFails(commit(db, patchBoth(revoke, (x) => ({ ...x, platformAdmin: true }))));
    // 對照：不竄改時可以送出
    await assertSucceeds(commit(db, add));
  });

  it('拒絕：白名單 email 有大寫、格式錯誤、重複新增 active 項目', async () => {
    const db = dbAs(env, USERS.admin);
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.admin, 'Upper@example.test')).writes));
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.admin, 'not-an-email')).writes));
    await assertFails(commit(db, (await cmd.allowlistAdd(env, USERS.admin, USERS.nobody.email)).writes));
  });

  it('拒絕：停用帳號時順便改 email', async () => {
    const { writes } = await cmd.principalDisable(env, USERS.admin, USERS.nobody.uid);
    await assertFails(commit(dbAs(env, USERS.admin), tamper.patch(writes, /^principals\/seed-nobody$/, (x) => ({ ...x, email: 'evil@example.test' }))));
  });

  it('拒絕：已撤銷的管理者不能再管理', async () => {
    await writeRaw(env, `allowlist/${USERS.admin.email}`, { ...(await readRaw(env, `allowlist/${USERS.admin.email}`)), status: 'revoked' });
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
