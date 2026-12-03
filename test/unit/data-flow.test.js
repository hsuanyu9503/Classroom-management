// 資料層流程（不連 Emulator）：凍結操作、依序執行、名冊匯入計畫、多格課表
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { createOperation, createOperationSlot } from '../../web/src/data/operation.js';
import { RosterIssue, planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { createSequence } from '../../web/src/data/sequence.js';
import { planSlotEdits } from '../../web/src/data/timetable.js';
import { classArchive } from '../../web/src/data/commands.js';
import { decisionsFor } from './support/roster-decide.js';

const actor = { uid: 'u1', email: 'u1@example.test' };
const cmd = classArchive({ actor, workspaceId: 'ws_u1', classId: 'C1', expectedVersion: 1 });

function scripted(results) {
  const calls = [];
  const fn = async (c, opts) => {
    calls.push({ c, opts });
    const r = results.shift();
    if (!r) throw new Error('沒有更多預設結果');
    return typeof r === 'function' ? r(c, opts) : r;
  };
  fn.calls = calls;
  return fn;
}

describe('createOperation（SPEC §4.3）', () => {
  it('送出中再按：只送一次（第 9 項）', async () => {
    let resolve;
    const submit = scripted([() => new Promise((r) => { resolve = r; })]);
    const op = createOperation(cmd, { submit, query: scripted([]) });
    const p1 = op.send();
    const p2 = op.send();
    assert.equal(p1, p2);
    // submit 在取得執行鎖之後才呼叫（REV-016），等它被呼叫
    while (!resolve) await new Promise((r) => setTimeout(r, 1));
    resolve({ status: SubmitStatus.COMPLETED, receipt: { currentVersion: 2 } });
    await p1;
    await op.send();
    assert.equal(submit.calls.length, 1);
    assert.equal(op.getState().status, SubmitStatus.COMPLETED);
  });

  it('結果不明 → 查詢到收據 → 已完成（第 10 項）', async () => {
    const op = createOperation(cmd, {
      submit: scripted([{ status: SubmitStatus.UNKNOWN }]),
      query: scripted([{ status: SubmitStatus.COMPLETED, receipt: { currentVersion: 2 } }]),
    });
    await op.send();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN);
    await op.query();
    assert.equal(op.getState().status, SubmitStatus.COMPLETED);
    assert.equal(op.getState().receipt.currentVersion, 2);
  });

  it('結果不明 → 查不到 → 仍是尚未確認；重送沿用同一命令並標記 afterUnknown', async () => {
    const submit = scripted([{ status: SubmitStatus.UNKNOWN }, { status: SubmitStatus.COMPLETED, replayed: true }]);
    const op = createOperation(cmd, { submit, query: scripted([{ status: SubmitStatus.UNKNOWN, code: 'not-found' }]) });
    await op.send();
    await op.query();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN);
    await op.send();
    // 操作保存的是隔離的副本（REV-015）：內容與 operationId 相同
    assert.deepEqual(submit.calls[1].c, cmd);
    assert.equal(submit.calls[1].c.operationId, cmd.operationId);
    assert.equal(submit.calls[1].c, submit.calls[0].c);
    assert.equal(submit.calls[1].opts.afterUnknown, true);
    assert.equal(op.getState().status, SubmitStatus.COMPLETED);
  });

  it('結果不明之後被拒：目前無法存取，保留原操作，之後仍可查詢或重送（第 11 項）', async () => {
    const submit = scripted([{ status: SubmitStatus.UNKNOWN }, { status: SubmitStatus.UNKNOWN_FORBIDDEN }]);
    const op = createOperation(cmd, { submit, query: scripted([{ status: SubmitStatus.UNKNOWN_FORBIDDEN }]) });
    await op.send();
    await op.send();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN_FORBIDDEN);
    await op.query();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.deepEqual(op.command, cmd);
    assert.equal(op.command.operationId, cmd.operationId);
    assert.equal(op.isResolved(), false);
    assert.equal(op.needsAttention(), true);
  });

  it('衝突、未獲允許、MISMATCH 之後不再送出', async () => {
    for (const status of [SubmitStatus.CONFLICT, SubmitStatus.FORBIDDEN, SubmitStatus.MISMATCH]) {
      const submit = scripted([{ status }]);
      const op = createOperation(cmd, { submit, query: scripted([]) });
      await op.send();
      await op.send();
      assert.equal(submit.calls.length, 1, status);
      assert.equal(op.isResolved(), true);
    }
  });

  it('額度用完：尚未確認＋quota（第 15 項），不是已完成', async () => {
    const op = createOperation(cmd, { submit: scripted([{ status: SubmitStatus.UNKNOWN, quota: true }]), query: scripted([]) });
    await op.send();
    assert.equal(op.getState().status, SubmitStatus.UNKNOWN);
    assert.equal(op.getState().quota, true);
  });

  it('createOperationSlot：未解決的操作存在時不能開始新的操作', async () => {
    const slot = createOperationSlot();
    const op1 = createOperation(cmd, { submit: scripted([{ status: SubmitStatus.UNKNOWN }]), query: scripted([]) });
    slot.start(op1);
    await op1.send();
    assert.throws(() => slot.start(createOperation(cmd, { submit: scripted([]), query: scripted([]) })));
    assert.throws(() => slot.clear());
    slot.clear({ force: true }); // 登出或換帳號時（M3）
    assert.equal(slot.current, null);
  });
});

describe('createSequence（REV-010、REV-012）', () => {
  const steps = (n) => Array.from({ length: n }, (_, i) => ({ key: `s${i}`, command: { id: i } }));

  it('stopOnFailure：停在第一個未完成的步驟，續傳時先查詢結果不明的步驟', async () => {
    const submit = scripted([{ status: SubmitStatus.COMPLETED }, { status: SubmitStatus.UNKNOWN }, { status: SubmitStatus.COMPLETED }]);
    const query = scripted([{ status: SubmitStatus.COMPLETED }]);
    const seq = createSequence(steps(3), { submit, query, stopOnFailure: true });
    let r = await seq.run();
    assert.deepEqual(r.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.UNKNOWN, 'pending']);
    assert.equal(r.done, false);
    r = await seq.run();
    assert.equal(query.calls.length, 1);
    assert.equal(query.calls[0].c.id, 1);
    assert.deepEqual(r.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.COMPLETED, SubmitStatus.COMPLETED]);
    assert.equal(submit.calls.length, 3); // 第 2 步沒有重送新操作
  });

  it('結果不明且查不到：以同一命令重送（afterUnknown）', async () => {
    const submit = scripted([{ status: SubmitStatus.UNKNOWN }, { status: SubmitStatus.COMPLETED, replayed: false }]);
    const query = scripted([{ status: SubmitStatus.UNKNOWN, code: 'not-found' }]);
    const seq = createSequence(steps(1), { submit, query, stopOnFailure: true });
    await seq.run();
    const r = await seq.run();
    assert.equal(submit.calls[1].c.id, 0);
    assert.equal(submit.calls[1].opts.afterUnknown, true);
    assert.equal(r.done, true);
  });

  it('不停止模式：一格衝突不阻擋其他格；衝突的格子不自動重送', async () => {
    const submit = scripted([{ status: SubmitStatus.COMPLETED }, { status: SubmitStatus.CONFLICT }, { status: SubmitStatus.COMPLETED }]);
    const seq = createSequence(steps(3), { submit, query: scripted([]), stopOnFailure: false });
    let r = await seq.run();
    assert.deepEqual(r.steps.map((s) => s.status), [SubmitStatus.COMPLETED, SubmitStatus.CONFLICT, SubmitStatus.COMPLETED]);
    r = await seq.run();
    assert.equal(submit.calls.length, 3);
    assert.equal(r.failed, 1);
  });

  it('freeze 只呼叫一次；freeze 回報衝突時不送出', async () => {
    let freezes = 0;
    const freeze = async (step) => { freezes += 1; return step.key === 's1' ? { status: SubmitStatus.CONFLICT, code: 'SEAT_TAKEN' } : { command: { id: step.key } }; };
    const submit = scripted([{ status: SubmitStatus.UNKNOWN }, { status: SubmitStatus.COMPLETED }]);
    // 第 1 步結果不明 → 伺服器確認收據不存在（not-found）→ 以同一命令重送（REV-018：查詢失敗則不自動重送）
    const seq = createSequence([{ key: 's0' }, { key: 's1' }], { freeze, submit, query: scripted([{ status: SubmitStatus.UNKNOWN, code: 'not-found' }]), stopOnFailure: true });
    await seq.run();
    const r = await seq.run();
    assert.equal(freezes, 2);
    assert.equal(r.steps[1].status, SubmitStatus.CONFLICT);
    assert.equal(r.steps[1].result.code, 'SEAT_TAKEN');
  });
});

describe('planRosterImport（REV-010；SPEC §5 第 5 項）', () => {
  let n = 0;
  const ids = (p) => `${p}-${++n}`;
  const existing = [{ seatNo: 1, displayName: '甲', studentId: 'S-old-1' }];

  it('檢查空白姓名、座號格式、來源中重複座號、座號已被占用；有錯誤時不分批', () => {
    // D-44（M5）：沒有學號、座號與名冊相同的列先由老師選擇；選「不同人」時才是座號已被占用
    const rows = [{ seatNo: 2, displayName: ' ' }, { seatNo: 0, displayName: '乙' }, { seatNo: 3, displayName: '丙' }, { seatNo: 3, displayName: '丁' }, { seatNo: 1, displayName: '戊' }];
    // PR #15 第 2 輪（REV-045-R2）預期變更：決定以 bindDecision 綁定候選人（原本是文字 'same'／'different'）
    const plan = planRosterImport({ rows, existing, decisions: decisionsFor({ rows, existing }, { 4: 'different' }), idFactory: ids });
    assert.deepEqual(plan.errors.map((e) => e.code).sort(), [RosterIssue.BLANK_NAME, RosterIssue.DUPLICATE_SEAT_IN_SOURCE, RosterIssue.INVALID_SEAT, RosterIssue.SEAT_TAKEN].sort());
    assert.equal(plan.batches.length, 0);
  });

  it('重新匯入相同資料（D-44）：沒有學號＝逐筆由老師選擇，選「同一人」不建立；有學號＝同學號直接視為同一人', () => {
    const asked = planRosterImport({ rows: [{ seatNo: 1, displayName: '甲' }, { seatNo: 2, displayName: '乙' }], existing, idFactory: ids });
    assert.deepEqual(asked.pending.map((d) => [d.index, d.code]), [[0, RosterIssue.NEEDS_DECISION]]);
    assert.equal(asked.batches.length, 0); // 還沒選擇：不分批
    const two = [{ seatNo: 1, displayName: '甲' }, { seatNo: 2, displayName: '乙' }];
    const plan = planRosterImport({ rows: two, existing, decisions: decisionsFor({ rows: two, existing }, { 0: 'same' }), idFactory: ids }); // REV-045-R2：綁定的決定
    assert.equal(plan.errors.length, 0);
    assert.deepEqual(plan.duplicates.map((d) => d.code), [RosterIssue.SAME_PERSON]);
    assert.equal(plan.items.length, 1);
    const withNo = planRosterImport({ rows: [{ seatNo: 1, displayName: '甲', studentNumber: 'A1' }], existing: [{ ...existing[0], studentNumber: 'A1' }], idFactory: ids });
    assert.deepEqual(withNo.duplicates.map((d) => d.code), [RosterIssue.ALREADY_IN_ROSTER]);
    assert.equal(withNo.items.length, 0);
  });

  it('每批最多 4 人；計畫一次凍結批次、operationId、學生與在籍 ID', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ seatNo: i + 10, displayName: `生${i}` }));
    const plan = planRosterImport({ rows, existing: [] });
    assert.deepEqual(plan.batches.map((b) => b.items.length), [4, 4, 2]);
    assert.equal(new Set(plan.batches.map((b) => b.operationId)).size, 3);
    assert.equal(new Set(plan.items.map((x) => x.studentId)).size, 10);
    assert.ok(Object.isFrozen(plan));
    assert.throws(() => planRosterImport({ rows, existing: [], batchSize: 5 }));
  });

  it('rosterBatchFreezer：以最新版本為 expectedVersion；座號被他人占用時這批衝突', async () => {
    const plan = planRosterImport({ rows: [{ seatNo: 20, displayName: '甲' }], existing: [] });
    const [step] = rosterSteps(plan);
    const ok = await rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'paste', readRoster: async () => ({ version: 7, active: [], named: [] }) })(step); // PR #15 REV-045：沒有學號的列需要 named
    assert.equal(ok.command.expectedVersion, 7);
    assert.equal(ok.command.operationId, plan.batches[0].operationId);
    const taken = await rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'paste', readRoster: async () => ({ version: 7, active: [{ seatNo: 20, studentId: 'other' }], named: [] }) })(step);
    assert.equal(taken.status, SubmitStatus.CONFLICT);
    assert.equal(taken.code, RosterIssue.SEAT_TAKEN);
    // 沒有學號的列：讀取結果缺少 named（無法重新辨識）＝格式錯誤，不凍結（fail closed）
    await assert.rejects(rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'paste', readRoster: async () => ({ version: 7, active: [] }) })(step));
  });
});

describe('planSlotEdits（REV-012）', () => {
  it('每格一個凍結命令；同一格不能出現兩次', () => {
    const steps = planSlotEdits({ actor, workspaceId: 'w', termId: '115-1', edits: [
      { slotKey: '1-1', classId: 'C1', subject: '國文', expectedVersion: 0 },
      { slotKey: '1-2', status: 'removed', expectedVersion: 3 },
    ] });
    assert.deepEqual(steps.map((s) => [s.key, s.command.expectedVersion, s.command.intent.status]), [['1-1', 0, 'active'], ['1-2', 3, 'removed']]);
    assert.throws(() => planSlotEdits({ actor, workspaceId: 'w', termId: '115-1', edits: [{ slotKey: '1-1', expectedVersion: 0 }, { slotKey: '1-1', expectedVersion: 0 }] }));
  });
});
