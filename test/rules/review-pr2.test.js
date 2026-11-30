// PR #2 ChatGPT 獨立審查（Reviewed Head 45e2cac）的反例測試：REV-001～REV-006。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR2-review-1.md。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from './commands.js';
import {
  REVISION, RECEIPT, USERS, assertFails, assertSucceeds, changedFields, commit, dbAs, loadSeed, readRaw, setupEnv, tamper,
} from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const MULTI = 'ws_seed-teacher-multi';
let env;

before(async () => { env = await setupEnv('review'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const owner = () => dbAs(env, USERS.sc01);
const me = () => dbAs(env, USERS.multi);
const stu = (n, extra = {}) => ({ studentId: `RS${n}`, enrollmentId: `RE${n}`, displayName: `虛構學生 R${n}`, seatNo: 40 + n, ...extra });
const STU = (id) => new RegExp(`/students/${id}$`);
const ENR = (id) => new RegExp(`/enrollments/${id}$`);

// 改目標內容，修訂的 after 與 changedFields 跟著改（修訂仍然正確），收據 intent 不動：
// 只有「intent 與實際內容不一致」這一點不同，用來證明 Rules 有比對 intent
function patchTargetKeepIntent(writes, re, fn) {
  const w2 = tamper.patch(writes, re, fn);
  const target = w2.find((x) => re.test(x.path));
  return tamper.patch(w2, REVISION, (x) => ({
    ...x,
    after: target.data,
    changedFields: x.before ? changedFields(x.before, target.data) : [],
  }));
}

describe('REV-001 名冊收據必須反向驗證所有學生與在籍都在同一批寫入建立', () => {
  const add = (students) => cmd.rosterAdd(env, USERS.sc01, { ...SC01, students });

  it('對照：完整的 3 人批次可以送出', async () => {
    await assertSucceeds(commit(owner(), (await add([stu(1), stu(2), stu(3)])).writes));
  });
  it('缺少一位學生文件時拒絕', async () => {
    const { writes } = await add([stu(1), stu(2)]);
    await assertFails(commit(owner(), tamper.drop(writes, STU('RS2'))));
  });
  it('缺少一筆在籍文件時拒絕', async () => {
    const { writes } = await add([stu(1), stu(2)]);
    await assertFails(commit(owner(), tamper.drop(writes, ENR('RE2'))));
  });
  it('缺少一部分名冊（學生與在籍都少一組）時拒絕', async () => {
    const { writes } = await add([stu(1), stu(2), stu(3)]);
    await assertFails(commit(owner(), tamper.drop(tamper.drop(writes, STU('RS3')), ENR('RE3'))));
  });
  it('完全沒有學生與在籍文件時拒絕', async () => {
    const { writes } = await add([stu(1), stu(2)]);
    await assertFails(commit(owner(), writes.filter((x) => !/\/(students|enrollments)\//.test(x.path))));
  });
  it('同一批中學生 ID 重複時拒絕', async () => {
    await assertFails(commit(owner(), (await add([stu(1), stu(2, { studentId: 'RS1' })])).writes));
  });
  it('同一批中在籍 ID 重複時拒絕', async () => {
    await assertFails(commit(owner(), (await add([stu(1), stu(2, { enrollmentId: 'RE1' })])).writes));
  });
  it('同一批中座號重複時拒絕', async () => {
    await assertFails(commit(owner(), (await add([stu(1), stu(2, { seatNo: 41 })])).writes));
  });
  it('學生 ID 已存在、且姓名與 items 相同（不是這次建立）時拒絕', async () => {
    const { writes } = await add([stu(1, { studentId: 'STU-SC01-01', displayName: '虛構學生 SC01-01' })]);
    await assertFails(commit(owner(), tamper.drop(writes, STU('STU-SC01-01'))));
  });
  it('同一批中學生 ID 重複、且姓名相同時拒絕', async () => {
    await assertFails(commit(owner(), (await add([stu(1, { displayName: '同名' }), stu(2, { studentId: 'RS1', displayName: '同名' })])).writes));
  });
  it('學生 ID 已存在（不是這次建立）時拒絕', async () => {
    const { writes } = await add([stu(1, { studentId: 'STU-SC01-01' })]);
    await assertFails(commit(owner(), tamper.drop(writes, STU('STU-SC01-01'))));
  });
});

describe('REV-002 收據 intent 必須涵蓋完整業務輸入，且與實際提交一致', () => {
  it('workspace.bootstrap：displayName', async () => {
    const person = { uid: 'fresh', email: 'fresh@example.test', displayName: '新老師（虛構）' };
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, person.email)).writes);
    const { writes } = cmd.bootstrap(person);
    await assertFails(commit(dbAs(env, person), patchTargetKeepIntent(writes, /^principals\/fresh$/, (x) => ({ ...x, displayName: '別的名字' }))));
  });
  it('allowlist.add：note', async () => {
    const { writes } = await cmd.allowlistAdd(env, USERS.admin, 'n@example.test', { note: '原備註' });
    await assertFails(commit(dbAs(env, USERS.admin), patchTargetKeepIntent(writes, /^allowlist\/[^/]+$/, (x) => ({ ...x, note: '別的備註' }))));
  });
  it('roster.add：學生姓名', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [stu(1)] });
    await assertFails(commit(owner(), tamper.patch(writes, STU('RS1'), (x) => ({ ...x, displayName: '別的名字' }))));
  });
  it('schedule.update：periodsByWeekday、reviewTime', async () => {
    const { writes } = await cmd.scheduleUpdate(env, USERS.multi, { w: MULTI, periodsByWeekday: { 1: { count: 7, amLastPeriod: 4 } } });
    const S = /\/settings\/schedule$/;
    await assertFails(commit(me(), patchTargetKeepIntent(writes, S, (x) => ({ ...x, reviewTime: '13:00' }))));
    await assertFails(commit(me(), patchTargetKeepIntent(writes, S, (x) => ({ ...x, periodsByWeekday: { 1: { count: 6, amLastPeriod: 4 } } }))));
  });
  it('timetableSlot.set：classId、subject、status', async () => {
    const { writes } = await cmd.timetableSlotSet(env, USERS.multi, { w: MULTI, termId: '115-2', slotKey: '1-1', classId: 'CLASS-701-M', subject: '國文' });
    const T = /\/slots\/1-1$/;
    await assertFails(commit(me(), patchTargetKeepIntent(writes, T, (x) => ({ ...x, subject: '數學' }))));
    await assertFails(commit(me(), patchTargetKeepIntent(writes, T, (x) => ({ ...x, classId: 'CLASS-803-M' }))));
  });
  it('timetableChange.set：action、classId、subject、note、status', async () => {
    const { writes } = await cmd.timetableChangeSet(env, USERS.multi, { w: MULTI, date: '2026-12-01', period: 2, action: 'replace', classId: 'CLASS-803-M', subject: '英語', note: 'A' });
    const C = /\/periods\/2$/;
    await assertFails(commit(me(), patchTargetKeepIntent(writes, C, (x) => ({ ...x, note: 'B' }))));
    await assertFails(commit(me(), patchTargetKeepIntent(writes, C, (x) => ({ ...x, action: 'add' }))));
  });
  it('同一 operationId、相同版本、不同業務輸入：兩份收據的 intent 不同（M2 才能判定 OPERATION_REUSE_MISMATCH），第二份被拒', async () => {
    const a = await cmd.scheduleUpdate(env, USERS.multi, { w: MULTI, periodsByWeekday: { 1: { count: 7, amLastPeriod: 4 } } });
    const b = await cmd.scheduleUpdate(env, USERS.multi, { w: MULTI, periodsByWeekday: { 1: { count: 5, amLastPeriod: 3 } }, reviewTime: '13:00', opId: a.opId });
    const intentOf = (x) => x.writes.find((y) => RECEIPT.test(y.path)).data.intent;
    assert.notDeepEqual(intentOf(a), intentOf(b));
    await assertSucceeds(commit(me(), a.writes));
    await assertFails(commit(me(), b.writes));
    const stored = await readRaw(env, `workspaces/${MULTI}/operationReceipts/${a.opId}`);
    assert.deepEqual(stored.intent, intentOf(a));
  });
});

describe('REV-003 課表格子與調課的結構（負責人決定：每格／每筆一份文件）', () => {
  it('同一節次只能有一筆調課：再設定是更新同一份文件，不會多一筆', async () => {
    const set = (o) => cmd.timetableChangeSet(env, USERS.multi, { w: MULTI, date: '2026-12-01', period: 3, ...o });
    await assertSucceeds(commit(me(), (await set({ action: 'replace', classId: 'CLASS-701-M', subject: '國文' })).writes));
    // 以「新建」的方式再送一筆同節次（expectedVersion 0）被拒
    const { writes } = await set({ action: 'cancel' });
    const asCreate = writes.map((x) => (x.path.endsWith('/periods/3') ? { ...x, data: { ...x.data, version: 1 } } : x));
    await assertFails(commit(me(), asCreate));
  });
  it('課表格子缺少科目時拒絕', async () => {
    await assertFails(commit(me(), (await cmd.timetableSlotSet(env, USERS.multi, { w: MULTI, termId: '115-2', slotKey: '1-1', classId: 'CLASS-701-M', subject: null })).writes));
  });
  it('課表格子放別人的班時拒絕', async () => {
    await assertFails(commit(me(), (await cmd.timetableSlotSet(env, USERS.multi, { w: MULTI, termId: '115-2', slotKey: '1-1', classId: 'CLASS-606-SC01', subject: '國文' })).writes));
  });
});

describe('REV-004 同一批寫入中封存班級＋修改名冊', () => {
  it('封存與新增學生放在同一批時拒絕', async () => {
    const archive = await cmd.classArchive(env, USERS.sc01, SC01);
    const add = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: [stu(1)] });
    await assertFails(commit(owner(), [...archive.writes, ...add.writes]));
  });
  it('封存與停用學生放在同一批時拒絕', async () => {
    const archive = await cmd.classArchive(env, USERS.sc01, SC01);
    const off = await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'ENR-SC01-01' });
    await assertFails(commit(owner(), [...archive.writes, ...off.writes]));
  });
});

describe('REV-005 修訂文件唯一性與欄位清單', () => {
  it('同一操作另建 revisions/02（非標準 ID）時拒絕', async () => {
    const { writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '新名稱' });
    const rev = writes.find((x) => REVISION.test(x.path));
    await assertFails(commit(owner(), [...writes, { path: rev.path.replace(/\/2$/, '/02'), data: rev.data }]));
  });
  it('只建 revisions/02、沒有標準的 revisions/2 時拒絕', async () => {
    const { writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '新名稱' });
    await assertFails(commit(owner(), writes.map((x) => (REVISION.test(x.path) ? { ...x, path: x.path.replace(/\/2$/, '/02') } : x))));
  });
  it('changedFields 有重複欄位時拒絕', async () => {
    const { writes } = await cmd.classUpdate(env, USERS.sc01, { ...SC01, name: '新名稱' });
    await assertFails(commit(owner(), tamper.patch(writes, REVISION, (x) => ({ ...x, changedFields: [...x.changedFields, 'name'] }))));
  });
});

describe('REV-006 平台管理者的教師能力（負責人決定：能力疊加；D-39）', () => {
  it('平台管理者可以在自己的空間建班（自己的班級資料）', async () => {
    await assertSucceeds(commit(dbAs(env, USERS.admin), (await cmd.classCreate(env, USERS.admin, { w: 'ws_seed-admin', c: 'ADMIN-C1' })).writes));
  });
  it('平台管理者仍讀不到、寫不到別人的空間（D-06）', async () => {
    const { getDoc, doc } = await import('firebase/firestore');
    await assertFails(getDoc(doc(dbAs(env, USERS.admin), `workspaces/${SC01.w}/classes/${SC01.c}`)));
    await assertFails(commit(dbAs(env, USERS.admin), (await cmd.classUpdate(env, USERS.admin, { ...SC01, name: 'x' })).writes));
  });
});
