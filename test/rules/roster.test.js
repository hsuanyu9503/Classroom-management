// 名冊（students／enrollments／meta/roster）：W1-A 只有擁有者能讀寫（負責人 2026-11-30 決定）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import * as cmd from './commands.js';
import {
  RECEIPT, REVISION, USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv, tamper,
} from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const A17 = { w: 'WS-A17', c: 'CLASS-606-A17' };
let env;

before(async () => { env = await setupEnv('roster'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);
const one = (n = 16, extra = {}) => ({ studentId: `S${n}`, enrollmentId: `E${n}`, displayName: `虛構學生 ${n}`, seatNo: n, ...extra });
const ENR = /\/enrollments\/[^/]+$/;
const STU = /\/students\/[^/]+$/;

describe('名冊讀取', () => {
  it('允許：擁有者讀學生、在籍、名冊版本', async () => {
    const db = owner();
    const snap = await assertSucceeds(getDocs(query(collection(db, `workspaces/${SC01.w}/enrollments`), where('classId', '==', SC01.c))));
    assert.equal(snap.size, 15);
    await assertSucceeds(getDocs(collection(db, `workspaces/${SC01.w}/students`)));
    await assertSucceeds(getDoc(doc(db, `workspaces/${SC01.w}/classes/${SC01.c}/meta/roster`)));
  });

  it('拒絕：受邀成員（導師、科任）讀名冊（roster.read 未啟用）', async () => {
    const db = dbAs(env, USERS.multi);
    for (const x of [SC01, A17]) {
      await assertFails(getDocs(query(collection(db, `workspaces/${x.w}/enrollments`), where('classId', '==', x.c))));
      await assertFails(getDocs(collection(db, `workspaces/${x.w}/students`)));
      await assertFails(getDoc(doc(db, `workspaces/${x.w}/students/STU-${x === SC01 ? 'SC01' : 'A17'}-01`)));
      await assertFails(getDoc(doc(db, `workspaces/${x.w}/classes/${x.c}/meta/roster`)));
    }
  });

  it('拒絕：平台管理者、非成員、其他班擁有者讀名冊', async () => {
    for (const u of [USERS.admin, USERS.nobody, USERS.a17]) {
      await assertFails(getDocs(collection(dbAs(env, u), `workspaces/${SC01.w}/students`)));
      await assertFails(getDoc(doc(dbAs(env, u), `workspaces/${SC01.w}/enrollments/ENR-SC01-01`)));
    }
  });
});

describe('roster.add（匯入、貼上、新增學生）', () => {
  it('拒絕：受邀成員修改名冊（SPEC §5 第 6 項）', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.rosterAdd(env, USERS.multi, { ...SC01, students: [one()] })).writes));
  });

  it('拒絕：在籍的座號與收據不符、學生不在收據中', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [one()] });
    await assertFails(commit(owner(), tamper.patch(writes, ENR, (x) => ({ ...x, seatNo: 99 }))));
    await assertFails(commit(owner(), tamper.patch(writes, ENR, (x) => ({ ...x, studentId: 'STU-SC01-01' }))));
    await assertFails(commit(owner(), tamper.add(writes, {
      path: `workspaces/${SC01.w}/students/S-EXTRA`,
      data: { ...writes.find((x) => STU.test(x.path)).data, studentId: 'S-EXTRA' },
    })));
  });

  it('拒絕：在籍放到其他班（包括別人的班）', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [one()] });
    await assertFails(commit(owner(), tamper.patch(writes, ENR, (x) => ({ ...x, classId: 'CLASS-606-A17' }))));
    // 寫到 A17 的空間
    const moved = writes.map((x) => ({ ...x, path: x.path.replace('WS-SC01', 'WS-A17') }));
    await assertFails(commit(owner(), moved));
  });

  it('拒絕：座號 0 或非整數、姓名空白、學生 ID 格式錯誤', async () => {
    for (const s of [one(16, { seatNo: 0 }), one(16, { seatNo: 1.5 }), one(16, { displayName: '  ' }), one(16, { studentId: 'bad.id' })]) {
      await assertFails(commit(owner(), (await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [s] })).writes));
    }
  });

  it('拒絕：收據的名單筆數與項目不符、來源不在清單', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [one()] });
    await assertFails(commit(owner(), tamper.patch(writes, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, studentIds: [...x.intent.studentIds, 'S99'] } }))));
    await assertFails(commit(owner(), tamper.patch(writes, RECEIPT, (x) => ({ ...x, intent: { ...x.intent, source: 'api' } }))));
  });

  it('拒絕：用過期的名冊版本送出（另一個分頁已匯入）', async () => {
    const stale = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [one(16)] });
    await assertSucceeds(commit(owner(), (await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [one(17)] })).writes));
    await assertFails(commit(owner(), stale.writes));
  });

  it('拒絕：直接新增、修改、停用學生（不經樣板）', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [one()] });
    const s = writes.find((x) => STU.test(x.path));
    await assertFails(setDoc(doc(owner(), s.path), s.data));
    await assertFails(updateDoc(doc(owner(), `workspaces/${SC01.w}/students/STU-SC01-01`), { displayName: 'x' }));
    await assertFails(updateDoc(doc(owner(), `workspaces/${SC01.w}/enrollments/ENR-SC01-01`), { status: 'inactive' }));
  });
});

describe('roster.deactivate、roster.changeSeat', () => {
  it('拒絕：受邀成員停用學生、調整座號', async () => {
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.rosterDeactivate(env, USERS.multi, { ...SC01, enrollmentId: 'ENR-SC01-01' })).writes));
    await assertFails(commit(dbAs(env, USERS.multi), (await cmd.rosterChangeSeat(env, USERS.multi, { ...SC01, oldEnrollmentId: 'ENR-SC01-01', newEnrollmentId: 'N1', newSeatNo: 40 })).writes));
  });

  it('拒絕：停用其他班的在籍；停用已停用的在籍；停用時改座號', async () => {
    // 擁有者的另一個班
    await commit(owner(), (await cmd.classCreate(env, USERS.sc01, { w: 'WS-SC01', c: 'C2' })).writes);
    await assertFails(commit(owner(), (await cmd.rosterDeactivate(env, USERS.sc01, { w: 'WS-SC01', c: 'C2', enrollmentId: 'ENR-SC01-01' })).writes));
    await commit(owner(), (await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-01' })).writes);
    await assertFails(commit(owner(), (await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-01' })).writes));
    const { writes } = await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-02' });
    await assertFails(commit(owner(), tamper.patch(writes, ENR, (x) => ({ ...x, seatNo: 50 }))));
  });

  it('拒絕：調整座號時換成別的學生、新在籍座號與收據不符、沒有結束舊在籍', async () => {
    const args = { ...SC01, oldEnrollmentId: 'ENR-SC01-05', newEnrollmentId: 'N5', newSeatNo: 41 };
    const { writes } = await cmd.rosterChangeSeat(env, USERS.sc01, args);
    const NEW = /\/enrollments\/N5$/;
    await assertFails(commit(owner(), tamper.patch(writes, NEW, (x) => ({ ...x, studentId: 'STU-SC01-06' }))));
    await assertFails(commit(owner(), tamper.patch(writes, NEW, (x) => ({ ...x, seatNo: 42 }))));
    await assertFails(commit(owner(), tamper.drop(writes, /\/enrollments\/ENR-SC01-05$/)));
    await assertSucceeds(commit(owner(), writes));
    assert.equal((await readRaw(env, `workspaces/${SC01.w}/enrollments/ENR-SC01-05`)).status, 'ended');
  });

  it('名冊修訂記錄名冊版本的前後', async () => {
    const { writes } = await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-03' });
    await assertFails(commit(owner(), tamper.drop(writes, REVISION)));
    await assertSucceeds(commit(owner(), writes));
    const rev = await readRaw(env, `workspaces/${SC01.w}/classes/${SC01.c}/meta/roster/revisions/2`);
    assert.equal(rev.before.version, 1);
    assert.equal(rev.after.version, 2);
  });
});
