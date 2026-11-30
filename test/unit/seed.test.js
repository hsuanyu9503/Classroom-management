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

  it('每個班級恰好一位擁有者，且是個人空間的主人', () => {
    for (const cls of SEED_CLASSES) {
      const ws = at(`workspaces/${cls.workspaceId}`);
      const klass = at(`workspaces/${cls.workspaceId}/classes/${cls.classId}`);
      const owners = docs.filter((d) => d.path.startsWith(`workspaces/${cls.workspaceId}/classes/${cls.classId}/members/`) && d.data.isOwner);
      assert.equal(owners.length, 1);
      assert.equal(owners[0].data.uid, ws.ownerUid);
      assert.equal(klass.ownerUid, ws.ownerUid);
    }
  });

  it('名冊座號在班內不重複、人數正確', () => {
    for (const cls of SEED_CLASSES) {
      const seats = docs.filter((d) => d.path.includes('/enrollments/') && d.data.classId === cls.classId).map((d) => d.data.seatNo);
      assert.equal(seats.length, cls.rosterSize);
      assert.equal(new Set(seats).size, seats.length);
    }
  });

  it('平台管理者沒有任何班級 membership（D-06）', () => {
    const admin = SEED_USERS.find((u) => u.admin);
    assert.ok(!docs.some((d) => d.path.includes('/members/') && d.data.uid === admin.uid));
  });
});
