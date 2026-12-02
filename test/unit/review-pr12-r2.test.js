// PR #12 第 2 輪複驗：REV-036-R2-A（ERROR 的整體狀態）、REV-036-R2-B（混合狀態的動作矩陣與實際 I/O）。
// 先在 521aae4 上失敗，修正後通過。不修改 M2 sequence.js。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase, sequenceStatus } from '../../web/src/app/session.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { planSlotEdits } from '../../web/src/data/timetable.js';
import { sequenceModel } from '../../web/src/ui/sequence-card.js';
import { A, harness, until } from './support/session-harness.js';

const W = `ws_${A.uid}`;
const edits = (keys) => planSlotEdits({ actor: { uid: A.uid, email: A.email }, workspaceId: W, termId: '115-1', edits: keys.map((k) => ({ slotKey: k, classId: 'C1', subject: '國文', expectedVersion: 0 })) });
const OP = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const step = (key, status, extra = {}) => ({ key, status, command: { operationId: OP(key.slice(-1)) }, result: null, meta: null, ...extra });
const snapOf = (steps) => ({
  steps, total: steps.length, completed: steps.filter((x) => x.status === 'completed').length,
  pending: steps.filter((x) => x.status === 'pending').length, notSent: steps.filter((x) => x.status === 'not_sent').length,
  unresolved: steps.filter((x) => ['unknown', 'unknown_forbidden'].includes(x.status)).length,
  failed: steps.filter((x) => ['conflict', 'forbidden', 'mismatch', 'error'].includes(x.status)).length,
});
const state = (statuses) => {
  const snap = snapOf(statuses.map((s, i) => step(`1-${i + 1}`, s)));
  return { phase: 'ready', status: sequenceStatus(snap), quota: false, snapshot: snap };
};
const actions = (statuses, o = {}) => sequenceModel(state(statuses), { label: '課表', ...o }).actions.map(([id]) => id);
const statusOf = (statuses) => sequenceStatus(snapOf(statuses.map((s, i) => step(`1-${i + 1}`, s))));

async function readyA(plan) {
  const h = harness({ plan });
  h.emit(A);
  await until(() => h.session.getState().phase === Phase.READY);
  return h;
}
const settledSeq = (entry) => until(() => entry.op.getState().phase === 'ready' && entry.op.getState().snapshot.pending === 0);

describe('REV-036-R2-A：序列的整體狀態（ERROR 與其他失敗分開）', () => {
  it('只有 ERROR：整體是 ERROR（不是 CONFLICT），不顯示完成', () => {
    assert.equal(statusOf(['error']), SubmitStatus.ERROR);
    assert.equal(statusOf(['completed', 'error']), SubmitStatus.ERROR);
    assert.notEqual(sequenceModel(state(['error']), { label: '課表' }).badge, '✓ 完成');
  });

  it('優先順序：MISMATCH ＞ 尚未確認且無法存取 ＞ 尚未確認 ＞ 未獲允許 ＞ 錯誤 ＞ 衝突 ＞ 完成', () => {
    assert.equal(statusOf(['error', 'mismatch']), SubmitStatus.MISMATCH);
    assert.equal(statusOf(['error', 'unknown_forbidden']), SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.equal(statusOf(['error', 'unknown']), SubmitStatus.UNKNOWN);
    assert.equal(statusOf(['error', 'forbidden']), SubmitStatus.FORBIDDEN);
    assert.equal(statusOf(['error', 'conflict']), SubmitStatus.ERROR);
    assert.equal(statusOf(['conflict', 'completed']), SubmitStatus.CONFLICT);
    assert.equal(statusOf(['completed', 'completed']), SubmitStatus.COMPLETED);
  });

  it('實際的 startSequence：資料層回 error（invalid-argument）→ 步驟與整體都是 ERROR', async () => {
    const h = await readyA({ '1-1': [{ status: SubmitStatus.ERROR, code: 'invalid-argument' }] });
    const { entry } = h.session.startSequence('timetable', '課表', edits(['1-1']), { origin: h.session.origin() });
    await settledSeq(entry);
    assert.equal(entry.op.getState().snapshot.steps[0].status, SubmitStatus.ERROR);
    assert.equal(entry.op.getState().status, SubmitStatus.ERROR);
  });
});

describe('REV-036-R2-B：混合狀態的動作矩陣', () => {
  it('尚未以同一個帳號恢復的 UNKNOWN_FORBIDDEN：不論混合哪種狀態，只有「重新登入」', () => {
    for (const other of ['conflict', 'forbidden', 'error', 'unknown', 'mismatch', 'completed']) {
      assert.deepEqual(actions(['unknown_forbidden', other]), ['reauth'], other);
    }
  });

  it('同一個帳號恢復後的 UNKNOWN_FORBIDDEN：查詢並續傳、重新登入；有衝突時另可重新讀取；不提供重送', () => {
    assert.deepEqual(actions(['unknown_forbidden'], { restored: true }), ['resume', 'reauth']);
    assert.deepEqual(actions(['unknown_forbidden', 'conflict'], { restored: true }), ['resume', 'reauth', 'reread']);
  });

  it('MISMATCH 與 UNKNOWN 混合：保留未確認步驟的安全確認（查詢並續傳、重新送出未確認），沒有關閉；說明不一致的步驟不會重送', () => {
    const m = sequenceModel(state(['mismatch', 'unknown']), { label: '課表' });
    assert.deepEqual(m.actions.map(([id]) => id), ['resume', 'resend-unconfirmed']);
    assert.ok(m.body.some((t) => /不一致的項目不會重送/.test(t)), m.body.join('\n'));
    assert.match(m.steps[0].small, new RegExp(OP(1))); // 保留原操作與錯誤資訊
  });

  it('只有 MISMATCH：沒有任何重試，也沒有關閉（請重新整理頁面）', () => {
    assert.deepEqual(actions(['mismatch']), []);
    assert.deepEqual(actions(['mismatch', 'conflict']), ['reread']);
  });

  it('只有 ERROR／ERROR 混合衝突：可以關閉；有衝突時另可重新讀取；沒有重送', () => {
    assert.deepEqual(actions(['error']), ['close']);
    assert.deepEqual(actions(['error', 'conflict']), ['close', 'reread']);
    assert.deepEqual(actions(['completed', 'error']), ['close']);
  });

  it('未確認與衝突混合：查詢並續傳、重新送出未確認、重新讀取', () => {
    assert.deepEqual(actions(['unknown', 'conflict']), ['resume', 'resend-unconfirmed', 'reread']);
  });
});

describe('REV-036-R2-B：實際 I/O（不重送 MISMATCH、ERROR、衝突、已完成的步驟）', () => {
  it('MISMATCH＋UNKNOWN＋ERROR＋CONFLICT＋COMPLETED：續傳只查詢未確認的那一步；重新送出未確認也只送那一步', async () => {
    const h = await readyA({
      '1-1': [{ status: SubmitStatus.MISMATCH, code: 'OPERATION_REUSE_MISMATCH' }],
      '1-2': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }],
      '1-3': [{ status: SubmitStatus.ERROR, code: 'invalid-argument' }],
      '1-4': [{ status: SubmitStatus.CONFLICT, code: 'VERSION_CONFLICT' }],
    });
    const { entry } = h.session.startSequence('timetable', '課表', edits(['1-1', '1-2', '1-3', '1-4', '1-5']), { origin: h.session.origin() });
    await settledSeq(entry);
    assert.equal(entry.op.getState().status, SubmitStatus.MISMATCH);
    const first = h.io().length;
    await entry.run();
    assert.deepEqual(h.io().slice(first), ['query:1:1-2']);
    // 查到收據 → 第 2 步完成；之後再續傳或重送都沒有任何 I/O
    const second = h.io().length;
    await entry.run();
    await entry.run({ resendUnconfirmed: true });
    assert.deepEqual(h.io().slice(second), []);
    assert.deepEqual(entry.op.getState().snapshot.steps.map((x) => x.status), ['mismatch', 'completed', 'error', 'conflict', 'completed']);
  });
});

describe('REV-036-R2-B：負責人指定的組合（動作矩陣）', () => {
  it('UNKNOWN_FORBIDDEN＋UNKNOWN：重新登入前只有「重新登入」；恢復後查詢並續傳、重新登入（不提供重送）', () => {
    assert.deepEqual(actions(['unknown_forbidden', 'unknown']), ['reauth']);
    assert.deepEqual(actions(['unknown_forbidden', 'unknown'], { restored: true }), ['resume', 'reauth']);
  });
  it('UNKNOWN_FORBIDDEN＋CONFLICT：重新登入前只有「重新登入」；恢復後查詢並續傳、重新登入、重新讀取', () => {
    assert.deepEqual(actions(['unknown_forbidden', 'conflict']), ['reauth']);
    assert.deepEqual(actions(['unknown_forbidden', 'conflict'], { restored: true }), ['resume', 'reauth', 'reread']);
  });
  it('ERROR＋UNKNOWN：查詢並續傳、重新送出未確認；沒有關閉；整體是 UNKNOWN', () => {
    assert.deepEqual(actions(['error', 'unknown']), ['resume', 'resend-unconfirmed']);
    assert.equal(statusOf(['error', 'unknown']), SubmitStatus.UNKNOWN);
  });
  it('COMPLETED＋CONFLICT：關閉、重新讀取；整體是 CONFLICT，不顯示完成', () => {
    assert.deepEqual(actions(['completed', 'conflict']), ['close', 'reread']);
    const m = sequenceModel(state(['completed', 'conflict']), { label: '課表' });
    assert.equal(m.status, SubmitStatus.CONFLICT);
    assert.notEqual(m.badge, '✓ 完成');
  });
});

describe('REV-036-R2-B：UNKNOWN_FORBIDDEN＋UNKNOWN 跨同一個帳號重新登入的實際 I/O', () => {
  it('重新登入前不做任何 I/O；恢復後以原 operationId 查詢兩步、沒有重送；凍結的命令不變', async () => {
    const h = await readyA({
      '1-1': [{ status: SubmitStatus.UNKNOWN_FORBIDDEN, code: 'permission-denied' }],
      '1-2': [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }],
      '1-3': [{ status: SubmitStatus.CONFLICT, code: 'VERSION_CONFLICT' }],
    });
    const { entry } = h.session.startSequence('timetable', '課表', edits(['1-1', '1-2', '1-3']), { origin: h.session.origin() });
    await settledSeq(entry);
    const ids = entry.op.getState().snapshot.steps.map((x) => x.command.operationId);
    assert.deepEqual(sequenceModel(entry.op.getState(), { label: '課表', restored: entry.restored }).actions.map(([id]) => id), ['reauth']);
    const before = h.io().length;
    h.emit(null); // 重新登入（保留操作）
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.io().length, before);
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().operations.length === 1);
    const back = h.session.getState().operations[0];
    assert.equal(back, entry);
    assert.equal(back.restored, true);
    assert.deepEqual(sequenceModel(back.op.getState(), { label: '課表', restored: back.restored }).actions.map(([id]) => id), ['resume', 'reauth', 'reread']);
    await back.run();
    assert.deepEqual(h.io().slice(before), ['query:2:1-1', 'query:2:1-2']); // 衝突的第 3 步不重送；沒有 submit
    assert.deepEqual(back.op.getState().snapshot.steps.map((x) => x.command.operationId), ids);
    assert.deepEqual(back.op.getState().snapshot.steps.map((x) => x.status), ['completed', 'completed', 'conflict']);
  });
});
