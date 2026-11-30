// 每個 W1-A 受控寫入命令的允許案例（正常流程）
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from './commands.js';
import { USERS, assertSucceeds, commit, dbAs, loadSeed, readRaw, setupEnv } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
let env;

before(async () => { env = await setupEnv('happy'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const newTeacher = { uid: 'new-teacher', email: 'new.teacher@example.test', displayName: '新老師（虛構）' };

describe('允許：每個 W1-A 受控寫入', () => {
  it('workspace.bootstrap', async () => {
    await commit(dbAs(env, USERS.admin), (await cmd.allowlistAdd(env, USERS.admin, newTeacher.email)).writes);
    await assertSucceeds(commit(dbAs(env, newTeacher), cmd.bootstrap(newTeacher).writes));
    const p = await readRaw(env, `principals/${newTeacher.uid}`);
    assert.equal(p.homeWorkspaceId, 'ws_new-teacher');
    assert.equal((await readRaw(env, 'workspaces/ws_new-teacher')).ownerUid, newTeacher.uid);
  });

  it('allowlist.add（新增與重新加入）、allowlist.revoke', async () => {
    const admin = dbAs(env, USERS.admin);
    await assertSucceeds(commit(admin, (await cmd.allowlistAdd(env, USERS.admin, 'x@example.test', { note: '同事' })).writes));
    await assertSucceeds(commit(admin, (await cmd.allowlistRevoke(env, USERS.admin, 'x@example.test')).writes));
    await assertSucceeds(commit(admin, (await cmd.allowlistAdd(env, USERS.admin, 'x@example.test')).writes));
    assert.equal((await readRaw(env, 'allowlist/x@example.test')).version, 3);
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
  });

  it('invite.create、invite.accept、member.remove、再次邀請與接受、invite.revoke', async () => {
    const owner = dbAs(env, USERS.sc01);
    await assertSucceeds(commit(owner, (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email })).writes));
    await assertSucceeds(commit(dbAs(env, USERS.nobody), (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes));
    await assertSucceeds(commit(owner, (await cmd.memberRemove(env, USERS.sc01, { ...SC01, memberUid: USERS.nobody.uid })).writes));
    await assertSucceeds(commit(owner, (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: USERS.nobody.email, rolePreset: 'homeroom_teacher' })).writes));
    await assertSucceeds(commit(dbAs(env, USERS.nobody), (await cmd.inviteAccept(env, USERS.nobody, SC01)).writes));
    const m = await readRaw(env, `workspaces/WS-SC01/classes/CLASS-606-SC01/members/${USERS.nobody.uid}`);
    assert.equal(m.status, 'active');
    assert.equal(m.rolePreset, 'homeroom_teacher');
    await assertSucceeds(commit(owner, (await cmd.inviteCreate(env, USERS.sc01, { ...SC01, email: 'later@example.test' })).writes));
    await assertSucceeds(commit(owner, (await cmd.inviteRevoke(env, USERS.sc01, { ...SC01, email: 'later@example.test' })).writes));
  });

  it('roster.add、roster.deactivate、roster.changeSeat', async () => {
    const db = dbAs(env, USERS.sc01);
    const students = [16, 17].map((n) => ({ studentId: `S-NEW-${n}`, enrollmentId: `E-NEW-${n}`, displayName: `虛構新生 ${n}`, seatNo: n }));
    await assertSucceeds(commit(db, (await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students })).writes));
    await assertSucceeds(commit(db, (await cmd.rosterDeactivate(env, USERS.sc01, { ...SC01, enrollmentId: 'E-NEW-16' })).writes));
    await assertSucceeds(commit(db, (await cmd.rosterChangeSeat(env, USERS.sc01, { ...SC01, oldEnrollmentId: 'E-NEW-17', newEnrollmentId: 'E-NEW-17b', newSeatNo: 20 })).writes));
    assert.equal((await readRaw(env, 'workspaces/WS-SC01/classes/CLASS-606-SC01/meta/roster')).version, 4);
  });
});
