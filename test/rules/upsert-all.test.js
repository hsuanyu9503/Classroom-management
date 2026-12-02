// 全集合探測：對每個集合以不帶前提的 setDoc（upsert）送出不符合樣板的內容，
// 每一筆都必須立即 permission-denied（不得逾時＝Emulator 內部錯誤後無限重試）。見 upsert.test.js。
import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { doc, setDoc } from 'firebase/firestore';
import { USERS, dbAs, loadSeed, setupEnv } from './helpers.js';
let env;
before(async () => { env = await setupEnv('probe'); await loadSeed(env); });
after(async () => { await env.cleanup(); });
const withTimeout = (p, ms) => Promise.race([p.then(() => 'ok', (e) => e.code), new Promise((r) => setTimeout(() => r('TIMEOUT'), ms))]);
const W = 'workspaces/WS-SC01';
const C = `${W}/classes/CLASS-606-SC01`;
const paths = [
  'allowlist/new.one@example.test', `allowlist/${USERS.sc01.email}`, `allowlist/${USERS.stranger.email}`,
  `allowlist/${USERS.sc01.email}/revisions/2`,
  `principals/${USERS.stranger.uid}`, `principals/${USERS.sc01.uid}`, `principals/${USERS.sc01.uid}/revisions/2`,
  W, 'workspaces/ws_new', `${W}/operationReceipts/${randomUUID()}`, `${W}/events/${randomUUID()}`, `${W}/auditLog/${randomUUID()}`,
  `${W}/settings/schedule`, `${W}/settings/schedule/revisions/2`, `${W}/timetables/115-1/slots/1-1`, `${W}/timetables/115-1/slots/7-10`,
  `${W}/timetables/115-1/slots/1-1/revisions/2`, `${W}/timetableChanges/2026-12-01/periods/1`, `${W}/timetableChanges/2026-12-01/periods/1/revisions/1`,
  // D-42（M4）
  `${W}/settings/terms`, `${W}/settings/terms/revisions/1`, `${W}/calendarDays/2027-02-28`, `${W}/calendarDays/2027-02-28/revisions/1`, `${W}/calendar/2027`,
  `${W}/students/STU-SC01-01`, `${W}/students/NEW`, `${W}/enrollments/ENR-SC01-01`, `${W}/enrollments/NEW`,
  C, `${W}/classes/NEW`, `${C}/revisions/2`, `${C}/meta/roster`, `${C}/meta/roster/revisions/2`,
];
const op = randomUUID();
const payloads = {
  empty: () => ({}),
  status: () => ({ status: 'active', lastOperationId: op }),
  revoked: () => ({ status: 'revoked', version: 2, lastOperationId: op }),
  // M5（D-44）：帶學號的不完整學生文件
  studentNumber: () => ({ studentId: 'NEW', displayName: '虛構', studentNumber: '0012345', status: 'active', lastOperationId: op }),
};
const cmds = ['workspace.bootstrap', 'allowlist.add', 'allowlist.revoke', 'principal.disable', 'class.create', 'class.update', 'class.archive',
  'roster.add', 'roster.deactivate', 'roster.changeSeat', 'schedule.update', 'timetableSlot.set', 'timetableChange.set',
  'term.set', 'calendarDay.set'];
const cases = [];
for (const who of ['stranger', 'a17', 'sc01', 'admin']) {
  for (const p of paths) for (const [pn, f] of Object.entries(payloads)) cases.push([who, p, pn, f()]);
  for (const t of cmds) cases.push([who, `${W}/operationReceipts/${randomUUID()}`, `receipt:${t}`, { commandType: t, targetType: 'class', targetId: 'classes/CLASS-606-SC01', classId: 'CLASS-606-SC01', intent: {} }]);
  // M5（D-44）：roster.add 收據的 items 帶學號，但沒有對應的學生與在籍
  cases.push([who, `${W}/operationReceipts/${randomUUID()}`, 'receipt:roster.add+studentNumber', {
    commandType: 'roster.add', targetType: 'roster', targetId: 'classes/CLASS-606-SC01/meta/roster', classId: 'CLASS-606-SC01',
    intent: { source: 'import', items: [{ studentId: 'X', enrollmentId: 'Y', seatNo: 1, displayName: '虛構', studentNumber: '001' }], studentIds: ['X'], enrollmentIds: ['Y'], seatNos: [1] },
  }]);
}
it('所有集合：不符合樣板的 upsert 一律 permission-denied（不逾時）', async () => {
  const hangs = [];
  for (const [who, p, pn, data] of cases) {
    const r = await withTimeout(setDoc(doc(dbAs(env, USERS[who]), p), data), 2500);
    if (r !== 'permission-denied') hangs.push(`${r} ${who} ${p} ${pn}`);
  }
  assert.deepEqual(hangs, [], `${hangs.length}/${cases.length} 筆沒有回 permission-denied`);
});
