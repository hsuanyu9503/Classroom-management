// M4：頁面的受控寫入與序列（web/src/app/session.js startOperation／startSequence）。
// SPEC §4.3 第 2 點（同時只有一個未解決的操作）、HANDOFF §4.1 REV-012（逐步結果）、REV-013-R3（未完成的序列）。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase, sequenceStatus } from '../../web/src/app/session.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { A, B, until, harness } from './support/session-harness.js';
import * as C from '../../web/src/data/commands.js';
import { planSlotEdits } from '../../web/src/data/timetable.js';

const W = 'ws_uid-a';
const edits = (keys) => planSlotEdits({ actor: { uid: A.uid, email: A.email }, workspaceId: W, termId: '115-1', edits: keys.map((k) => ({ slotKey: k, classId: 'C1', subject: '國文', expectedVersion: 0 })) });
const rename = () => C.classUpdate({ actor: { uid: A.uid, email: A.email }, workspaceId: W, classId: 'C1', name: '新名', termId: '115-1', subject: null, expectedVersion: 1 });

describe('startOperation', () => {
  it('READY 時送出；結果尚未確認時不能開始另一個操作（SPEC §4.3 第 2 點）；結束後可以', async () => {
    const h = harness({ plan: { 'class.update': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const { entry } = h.session.startOperation('class.update', '修改班級', rename(), { origin: h.session.origin() });
    await until(() => entry.op.getState().status === SubmitStatus.UNKNOWN);
    assert.deepEqual(h.session.startOperation('class.update', '修改班級', rename(), { origin: h.session.origin() }), { blocked: 'pending' });
    await entry.op.query();
    const next = h.session.startOperation('class.update', '修改班級', rename(), { origin: h.session.origin() });
    assert.ok(next.entry);
    assert.equal(h.session.getState().operations.length, 1); // 已結束的結果先移除
  });

  it('不在 READY：不送出', async () => {
    const h = harness();
    assert.deepEqual(h.session.startOperation('x', 'x', rename(), { origin: h.session.origin() }), { blocked: 'no-origin' }); // 不在 READY：沒有來源
  });
});

describe('startSequence（REV-012）', () => {
  it('逐步送出；部分完成時整體是「尚未確認」並逐步顯示；續傳只查詢與重送未確認的步驟', async () => {
    const h = harness({ plan: { '1-2': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }], '1-3': [{ status: SubmitStatus.CONFLICT, code: 'VERSION_CONFLICT' }] } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const { entry } = h.session.startSequence('timetable', '修改課表', edits(['1-1', '1-2', '1-3']), { origin: h.session.origin() });
    await until(() => entry.op.getState().phase === 'ready' && entry.op.getState().snapshot.steps.every((s) => s.status !== 'pending'));
    const snap = entry.op.getState().snapshot;
    assert.deepEqual(snap.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.UNKNOWN, SubmitStatus.CONFLICT]);
    assert.equal(entry.op.getState().status, SubmitStatus.UNKNOWN); // 不得整體顯示成功
    assert.deepEqual(h.session.startOperation('x', 'x', rename(), { origin: h.session.origin() }), { blocked: 'pending' });
    await entry.run();
    assert.deepEqual(entry.op.getState().snapshot.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.COMPLETED, SubmitStatus.CONFLICT]);
    assert.deepEqual(h.io(), ['submit:1:1-1', 'submit:1:1-2', 'submit:1:1-3', 'query:1:1-2']); // 衝突的格子不重送
    assert.equal(entry.op.getState().status, SubmitStatus.CONFLICT);
  });

  it('REV-013-R3：未完成的序列在同帳號重新登入後保留並以新的實例續傳；凍結的 operationId 不變', async () => {
    const h = harness({ plan: { '1-2': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const { entry } = h.session.startSequence('timetable', '修改課表', edits(['1-1', '1-2']), { origin: h.session.origin() });
    await until(() => entry.op.getState().phase === 'ready' && entry.op.getState().status === SubmitStatus.UNKNOWN);
    const ids = entry.op.getState().snapshot.steps.map((s) => s.command.operationId);
    h.emit(null); // 被動結束
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.session.heldFor()?.count, 1);
    assert.ok(!h.log.includes('retire'));
    h.emit(A);
    await until(() => h.session.getState().operations.length === 1 && h.session.getState().phase === Phase.READY);
    const back = h.session.getState().operations[0];
    assert.equal(back, entry);
    await back.run();
    assert.deepEqual(back.op.getState().snapshot.steps.map((s) => s.command.operationId), ids);
    assert.ok(h.io().includes('query:2:1-2'), h.io().join(','));
  });

  it('換帳號：未完成的序列捨棄並退役；保存的舊參照不能再送出或查詢', async () => {
    const h = harness({ plan: { '1-1': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const { entry } = h.session.startSequence('timetable', '修改課表', edits(['1-1']), { origin: h.session.origin() });
    await until(() => entry.op.getState().phase === 'ready' && entry.op.getState().status === SubmitStatus.UNKNOWN);
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user.uid === 'uid-b');
    assert.ok(h.log.includes('retire'));
    assert.equal(h.session.getState().operations.length, 0);
    const before = h.io().length;
    await entry.run();
    await entry.run({ resendUnconfirmed: true });
    assert.equal(h.io().length, before);
  });

  it('sequenceStatus：MISMATCH ＞ 未完成 ＞ 未獲允許 ＞ 衝突 ＞ 完成', () => {
    const s = (statuses, extra = {}) => ({ steps: statuses.map((status) => ({ status })), unresolved: statuses.filter((x) => x === 'unknown').length, pending: statuses.filter((x) => x === 'pending').length, notSent: 0, failed: statuses.filter((x) => ['conflict', 'forbidden', 'mismatch'].includes(x)).length, ...extra });
    assert.equal(sequenceStatus(s(['completed', 'mismatch', 'unknown'])), SubmitStatus.MISMATCH);
    assert.equal(sequenceStatus(s(['completed', 'pending'])), SubmitStatus.UNKNOWN);
    assert.equal(sequenceStatus(s(['completed', 'forbidden', 'conflict'])), SubmitStatus.FORBIDDEN);
    assert.equal(sequenceStatus(s(['completed', 'conflict'])), SubmitStatus.CONFLICT);
    assert.equal(sequenceStatus(s(['completed', 'completed'])), SubmitStatus.COMPLETED);
  });
});
