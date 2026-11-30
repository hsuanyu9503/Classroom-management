// get()／exists()／getAfter() 次數與運算式上限（ARCHITECTURE §2、§6 注意事項）
// Emulator 實測：一個請求最多存取 20 份「不同」文件（同一路徑重複存取不重算）；
// 每份文件的規則評估最多 1000 個運算式。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collection, getDocs } from 'firebase/firestore';
import * as cmd from './commands.js';
import { USERS, assertFails, assertSucceeds, commit, dbAs, loadSeed, setupEnv } from './helpers.js';

const SC01 = { w: 'WS-SC01', c: 'CLASS-606-SC01' };
let env;

before(async () => { env = await setupEnv('limits'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

const students = (n, prefix = 'L') =>
  Array.from({ length: n }, (_, i) => ({
    studentId: `${prefix}-S-${i + 1}`,
    enrollmentId: `${prefix}-E-${i + 1}`,
    displayName: `虛構學生 ${prefix}${i + 1}`,
    seatNo: i + 1,
  }));

describe('名冊匯入的批次大小', () => {
  it('一批 200 人（405 份文件）可以送出', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: students(200) });
    assert.equal(writes.length, 405);
    await assertSucceeds(commit(dbAs(env, USERS.sc01), writes));
    const snap = await getDocs(collection(dbAs(env, USERS.sc01), `workspaces/${SC01.w}/enrollments`));
    assert.equal(snap.size, 15 + 200);
  });

  it('一批 201 人被拒絕（上限 200）', async () => {
    const { writes } = await cmd.rosterAdd(env, USERS.sc01, { ...SC01, students: students(201) });
    await assertFails(commit(dbAs(env, USERS.sc01), writes));
  });
});

describe('存取文件數最多的操作', () => {
  it('調整座號（舊在籍 get＋getAfter、新在籍、名冊版本前後、收據、事件、稽核、修訂）可以送出', async () => {
    await assertSucceeds(commit(dbAs(env, USERS.sc01), (await cmd.rosterChangeSeat(env, USERS.sc01, {
      ...SC01, oldEnrollmentId: 'ENR-SC01-03', newEnrollmentId: 'ENR-SC01-03b', newSeatNo: 30,
    })).writes));
  });

  it('平台管理者停用帳號（管理者白名單、principal 前後、platformAdmins、收據在管理者空間）可以送出', async () => {
    await assertSucceeds(commit(dbAs(env, USERS.admin), (await cmd.principalDisable(env, USERS.admin, USERS.nobody.uid)).writes));
  });
});
