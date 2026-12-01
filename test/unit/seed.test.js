import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SEED_CLASSES, SEED_USERS, buildSeed } from '../../seed/data.js';

const { docs } = buildSeed({ now: 'NOW' });
const at = (path) => docs.find((d) => d.path === path)?.data;

describe('seed（虛構測資）', () => {
  it('email 一律是 example.test，文件路徑不重複', () => {
    for (const u of SEED_USERS) assert.match(u.email, /^[a-z0-9.]+@example\.test$/);
    assert.equal(new Set(docs.map((d) => d.path)).size, docs.length);
  });

  it('不在白名單的帳號沒有任何文件', () => {
    const stranger = SEED_USERS.find((u) => !u.allowlisted);
    assert.ok(!docs.some((d) => d.path.includes(stranger.uid) || d.path.includes(stranger.email)));
  });

  it('每個班級都在已存在的個人空間中，沒有成員或邀請文件（D-33）', () => {
    for (const cls of SEED_CLASSES) {
      assert.ok(at(`workspaces/${cls.workspaceId}`));
      assert.ok(at(`workspaces/${cls.workspaceId}/classes/${cls.classId}`));
    }
    assert.ok(!docs.some((d) => /\/(members|invites)\//.test(d.path)));
  });

  it('科任班有科目；課表只指向主人自己的班級', () => {
    for (const cls of SEED_CLASSES.filter((c) => c.teachingRole === 'subject_teacher')) assert.ok(cls.subject);
    const slots = docs.filter((d) => d.path.includes('/timetables/'));
    assert.ok(slots.length > 0);
    for (const d of slots) {
      const ws = d.path.split('/')[1];
      assert.match(d.path, /\/timetables\/115-1\/slots\/[1-7]-([1-9]|10)$/);
      assert.equal(d.path.split('/').pop(), d.data.slotKey);
      assert.ok(at(`workspaces/${ws}/classes/${d.data.classId}`), d.data.classId);
    }
  });

  it('名冊座號在班內不重複、人數正確', () => {
    for (const cls of SEED_CLASSES) {
      const seats = docs.filter((d) => d.path.includes('/enrollments/') && d.data.classId === cls.classId).map((d) => d.data.seatNo);
      assert.equal(seats.length, cls.rosterSize);
      assert.equal(new Set(seats).size, seats.length);
    }
  });

  it('只有平台管理者的白名單標記 platformAdmin（D-06）', () => {
    const admin = SEED_USERS.find((u) => u.admin);
    const flagged = docs.filter((d) => d.path.startsWith('allowlist/') && d.data.platformAdmin).map((d) => d.data.email);
    assert.deepEqual(flagged, [admin.email]);
    assert.ok(!docs.some((d) => d.path.startsWith(`workspaces/${admin.homeWorkspaceId}/classes/`)));
  });
});
