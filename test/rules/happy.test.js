// 每個 W1-A 受控寫入命令的允許案例（正常流程，SPEC §4.4）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from './commands.js';
import { USERS, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
const MULTI = 'ws_seed-teacher-multi';
let env;

before(async () => { env = await setupEnv('happy'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const newTeacher = { uid: 'new-teacher', email: 'new.teacher@example.test', displayName: '新老師（虛構）' };

describe('允許：每個 W1-A 受控寫入', () => {
  it('workspace.bootstrap', async () => {
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, newTeacher.email)).writes);
    await assertSucceeds(commit(dbAs(env, newTeacher), cmd.bootstrap(newTeacher).writes));
    assert.equal((await readRaw(env, `principals/${newTeacher.uid}`)).homeWorkspaceId, 'ws_new-teacher');
    assert.equal((await readRaw(env, 'workspaces/ws_new-teacher')).ownerUid, newTeacher.uid);
  });

  it('allowlist.add（新增與重新加入）、allowlist.revoke', async () => {
    const admin = dbAs(env, USERS.admin);
    await assertSucceeds(commit(admin, (await cmd.allowlistAdd(env, USERS.admin, 'x@example.test', { note: '同事' })).writes));
    await assertSucceeds(commit(admin, (await cmd.allowlistRevoke(env, USERS.admin, 'x@example.test')).writes));
    await assertSucceeds(commit(admin, (await cmd.allowlistAdd(env, USERS.admin, 'x@example.test')).writes));
    const entry = await readRaw(env, 'allowlist/x@example.test');
    assert.equal(entry.version, 3);
    assert.equal(entry.platformAdmin, false);
  });

  it('principal.disable', async () => {
    await assertSucceeds(commit(dbAs(env, USERS.admin), (await cmd.principalDisable(env, USERS.admin, USERS.nobody.uid)).writes));
    assert.equal((await readRaw(env, `principals/${USERS.nobody.uid}`)).status, 'disabled');
  });

  it('class.create、class.update、class.archive', async () => {
    const db = dbAs(env, USERS.sc01);
    const w = 'WS-SC01';
    await assertSucceeds(commit(db, (await cmd.classCreate(env, USERS.sc01, { w, c: 'C701', role: 'subject_teacher', subject: '英語' })).writes));
    await assertSucceeds(commit(db, (await cmd.classUpdate(env, USERS.sc01, { w, c: 'C701', name: '702' })).writes));
    await assertSucceeds(commit(db, (await cmd.classArchive(env, USERS.sc01, { w, c: 'C701' })).writes));
    const cls = await readRaw(env, `workspaces/${w}/classes/C701`);
    assert.equal(cls.status, 'archived');
    assert.equal(cls.version, 3);
    assert.equal(cls.teachingRole, 'subject_teacher');
  });

  it('roster.add、roster.deactivate、roster.changeSeat', async () => {
    const db = dbAs(env, USERS.sc01);
    const students = [16, 17].map((n) => ({ studentId: `S-NEW-${n}`, enrollmentId: `E-NEW-${n}`, displayName: `虛構新生 ${n}`, seatNo: n }));
    await assertSucceeds(commit(db, (await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students })).writes));
    await assertSucceeds(commit(db, (await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'E-NEW-16' })).writes));
    await assertSucceeds(commit(db, (await cmd.rosterChangeSeat(env, USERS.sc01, { ...SC01, oldEnrollmentId: 'E-NEW-17', newEnrollmentId: 'E-NEW-17b', newSeatNo: 20 })).writes));
    assert.equal((await readRaw(env, 'workspaces/WS-SC01/classes/CLASS-606-SC01/meta/roster')).version, 4);
  });

  it('schedule.update（建立與修改）', async () => {
    const db = dbAs(env, USERS.sc01);
    const p = { 1: { count: 7, amLastPeriod: 4 }, 3: { count: 4, amLastPeriod: 4 } };
    await assertSucceeds(commit(db, (await cmd.scheduleUpdate(env, USERS.sc01, { w: 'WS-SC01', periodsByWeekday: p })).writes));
    await assertSucceeds(commit(db, (await cmd.scheduleUpdate(env, USERS.sc01, { w: 'WS-SC01', periodsByWeekday: { ...p, 5: { count: 6, amLastPeriod: 4 } }, reviewTime: '13:30' })).writes));
    assert.equal((await readRaw(env, 'workspaces/WS-SC01/settings/schedule')).version, 2);
  });

  it('timetableSlot.set（建立、修改、移除）', async () => {
    const db = dbAs(env, USERS.multi);
    const set = (o) => cmd.timetableSlotSet(env, USERS.multi, { w: MULTI, termId: '115-2', slotKey: '1-1', classId: 'CLASS-701-M', subject: '國文', ...o });
    await assertSucceeds(commit(db, (await set({})).writes));
    await assertSucceeds(commit(db, (await set({ subject: '閱讀' })).writes));
    await assertSucceeds(commit(db, (await set({ classId: null, subject: null, status: 'removed' })).writes));
    assert.equal((await readRaw(env, `workspaces/${MULTI}/timetables/115-2/slots/1-1`)).version, 3);
  });

  it('timetableChange.set（換班、取消、撤回）', async () => {
    const db = dbAs(env, USERS.multi);
    const set = (o) => cmd.timetableChangeSet(env, USERS.multi, { w: MULTI, date: '2026-12-01', period: 3, ...o });
    await assertSucceeds(commit(db, (await set({ action: 'replace', classId: 'CLASS-701-M', subject: '國文', note: '與王老師對調' })).writes));
    await assertSucceeds(commit(db, (await set({ action: 'cancel' })).writes));
    await assertSucceeds(commit(db, (await set({ action: null, status: 'removed' })).writes));
  });
});
