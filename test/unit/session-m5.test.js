// M5：每一步送出前才凍結的序列（名冊匯入）也受來源工作階段約束（REV-033、REV-010）。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase } from '../../web/src/app/session.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { A, B, harness, until } from './support/session-harness.js';

const wsOf = (u) => `ws_${u.uid}`;
const plan = () => planRosterImport({ rows: [1, 2, 3, 4, 5].map((n) => ({ seatNo: n, displayName: `生${n}`, studentNumber: `N${n}` })), existing: [] });
async function readyAs(h, u) {
  h.emit(u);
  await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === u.uid);
}
const freezerFor = (u, reads = []) => rosterBatchFreezer({
  actor: { uid: u.uid, email: u.email }, workspaceId: wsOf(u), classId: 'C1', source: 'import',
  readRoster: async (step) => { reads.push(step.key); return { version: reads.length - 1, active: [], numbers: [] }; },
});

describe('凍結延後的序列', () => {
  it('宣告的範圍屬於來源：逐批凍結並送出（每批送出前讀一次名冊）', async () => {
    const h = harness();
    await readyAs(h, A);
    const reads = [];
    const p = plan();
    const { entry } = h.session.startSequence('roster', '匯入', rosterSteps(p), {
      origin: h.session.origin(), scope: { principalId: A.uid, workspaceId: wsOf(A) }, freeze: freezerFor(A, reads), stopOnFailure: false,
    });
    assert.ok(entry);
    await until(() => entry.op.getState().phase === 'ready' && entry.op.getState().snapshot.pending === 0);
    assert.equal(entry.op.getState().status, SubmitStatus.COMPLETED);
    assert.deepEqual(reads, ['batch-1', 'batch-2']);
    assert.equal(h.io().filter((x) => x.startsWith('submit')).length, 2);
  });

  it('沒有範圍或範圍不屬於來源、步驟已帶命令：擋下，不做任何 I/O', async () => {
    const h = harness();
    await readyAs(h, A);
    const o = h.session.origin();
    const steps = rosterSteps(plan());
    assert.equal(h.session.startSequence('roster', '匯入', steps, { origin: o, freeze: freezerFor(A) }).blocked, 'invalid');
    assert.equal(h.session.startSequence('roster', '匯入', steps, { origin: o, scope: { principalId: B.uid, workspaceId: wsOf(B) }, freeze: freezerFor(A) }).blocked, 'invalid');
    assert.equal(h.session.startSequence('roster', '匯入', [{ ...steps[0], command: { principalId: A.uid, workspaceId: wsOf(A) } }], { origin: o, scope: { principalId: A.uid, workspaceId: wsOf(A) }, freeze: freezerFor(A) }).blocked, 'invalid');
    assert.deepEqual(h.io(), []);
  });

  it('凍結出來的命令不屬於來源（例如以其他帳號組成）：這一步錯誤、不送出', async () => {
    const h = harness();
    await readyAs(h, A);
    const { entry } = h.session.startSequence('roster', '匯入', rosterSteps(plan()), {
      origin: h.session.origin(), scope: { principalId: A.uid, workspaceId: wsOf(A) }, freeze: freezerFor(B), stopOnFailure: false,
    });
    await until(() => entry.op.getState().phase === 'ready' && entry.op.getState().snapshot.pending === 0);
    assert.deepEqual(entry.op.getState().snapshot.steps.map((x) => [x.status, x.code]), [[SubmitStatus.ERROR, 'COMMAND_NOT_FROM_ORIGIN'], [SubmitStatus.ERROR, 'COMMAND_NOT_FROM_ORIGIN']]);
    assert.deepEqual(h.io(), []);
  });

  it('來源已失效（換成 B）：擋下', async () => {
    const h = harness();
    await readyAs(h, A);
    const o = h.session.origin();
    await readyAs(h, B);
    assert.equal(h.session.startSequence('roster', '匯入', rosterSteps(plan()), { origin: o, scope: { principalId: A.uid, workspaceId: wsOf(A) }, freeze: freezerFor(A) }).blocked, 'stale');
    assert.deepEqual(h.io(), []);
  });
});
