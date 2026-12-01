import { after, before, it } from 'node:test';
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
  `${W}/students/STU-SC01-01`, `${W}/students/NEW`, `${W}/enrollments/ENR-SC01-01`, `${W}/enrollments/NEW`,
  C, `${W}/classes/NEW`, `${C}/revisions/2`, `${C}/meta/roster`, `${C}/meta/roster/revisions/2`,
];
const op = randomUUID();
const payloads = {
  empty: () => ({}),
  status: () => ({ status: 'active', lastOperationId: op }),
  revoked: () => ({ status: 'revoked', version: 2, lastOperationId: op }),
};
const cmds = ['workspace.bootstrap', 'allowlist.add', 'allowlist.revoke', 'principal.disable', 'class.create', 'class.update', 'class.archive',
  'roster.add', 'roster.deactivate', 'roster.changeSeat', 'schedule.update', 'timetableSlot.set', 'timetableChange.set'];
const cases = [];
for (const who of ['stranger', 'a17', 'sc01', 'admin']) {
  for (const p of paths) for (const [pn, f] of Object.entries(payloads)) cases.push([who, p, pn, f()]);
  for (const t of cmds) cases.push([who, `${W}/operationReceipts/${randomUUID()}`, `receipt:${t}`, { commandType: t, targetType: 'class', targetId: 'classes/CLASS-606-SC01', classId: 'CLASS-606-SC01', intent: {} }]);
}
it('probe', async () => {
  const hangs = [];
  for (const [who, p, pn, data] of cases) {
    const r = await withTimeout(setDoc(doc(dbAs(env, USERS[who]), p), data), 2500);
    if (r !== 'permission-denied') hangs.push(`${r} ${who} ${p} ${pn}`);
  }
  console.log(`PROBE total=${cases.length} nonDenied=${hangs.length}`);
  for (const h of hangs) console.log('PROBE', h);
});
