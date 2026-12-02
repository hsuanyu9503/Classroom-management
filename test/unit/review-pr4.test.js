// PR #4 獨立審查第 1 輪（Reviewed Head 84a5f9c）的反例：REV-015～REV-018（純 JavaScript）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR4-review-1.md。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { createOperation, createOperationSlot } from '../../web/src/data/operation.js';
import { planRosterImport, rosterBatchFreezer, rosterSteps } from '../../web/src/data/roster.js';
import { StepStatus, createSequence } from '../../web/src/data/sequence.js';
import { deepFreeze } from '../../web/src/data/values.js';

const actor = { uid: 'u1', email: 'u1@example.test' };
const rows = (n) => Array.from({ length: n }, (_, i) => ({ seatNo: 10 + i, displayName: `生${i}` }));
const cmd = C.classArchive({ actor, workspaceId: 'w', classId: 'c', expectedVersion: 1 });
const err = (code) => Object.assign(new Error(code), { code });

describe('REV-015 匯入計畫、命令與序列狀態必須真正不可變', () => {
  it('確認後不能修改計畫中的座號、姓名、ID、operationId、批次順序', () => {
    const plan = planRosterImport({ rows: rows(6), existing: [] });
    assert.throws(() => { plan.batches[0].items[0].seatNo = 99; }, TypeError);
    assert.throws(() => { plan.batches[0].items[0].displayName = 'x'; }, TypeError);
    assert.throws(() => { plan.batches[0].items[0].studentId = 'x'; }, TypeError);
    assert.throws(() => { plan.batches[0].operationId = 'x'; }, TypeError);
    assert.throws(() => { plan.batches.reverse(); }, TypeError);
    assert.throws(() => { plan.items[0].enrollmentId = 'x'; }, TypeError);
  });

  it('rosterSteps 的 metadata（operationId、items）不能修改', () => {
    const [step] = rosterSteps(planRosterImport({ rows: rows(2), existing: [] }));
    assert.throws(() => { step.meta.operationId = 'x'; }, TypeError);
    assert.throws(() => { step.meta.items[0].seatNo = 1; }, TypeError);
  });

  it('修改計畫後，送出的命令仍是原本確認的內容', async () => {
    const plan = planRosterImport({ rows: rows(2), existing: [] });
    const steps = rosterSteps(plan);
    try { steps[0].meta.items[0].seatNo = 77; } catch { /* 修正後會丟出 TypeError */ }
    const frozen = await rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'paste', readRoster: async () => ({ version: 1, active: [], named: [] }) /* PR #15 REV-045 */ })(steps[0]);
    assert.equal(frozen.command.intent.items[0].seatNo, 10);
    assert.equal(frozen.command.operationId, plan.batches[0].operationId);
  });

  it('deepFreeze 也凍結已凍結父物件內的子物件', () => {
    const inner = { a: 1 };
    deepFreeze(Object.freeze({ inner }));
    assert.ok(Object.isFrozen(inner));
  });

  it('命令與呼叫者的輸入隔離：不凍結、不共用呼叫者的物件', () => {
    const periods = { 1: { count: 7, amLastPeriod: 4 } };
    const c = C.scheduleUpdate({ actor, workspaceId: 'w', periodsByWeekday: periods, reviewTime: '12:00', expectedVersion: 0 });
    assert.equal(Object.isFrozen(periods), false);
    periods[1].count = 3;
    assert.equal(c.intent.periodsByWeekday[1].count, 7);
  });

  it('序列的 getState 快照不能修改，也不影響內部狀態', async () => {
    const seq = createSequence([{ key: 'a', command: cmd }], { submit: async () => ({ status: SubmitStatus.COMPLETED, receipt: { v: 1 } }), query: async () => ({}), stopOnFailure: true });
    const s = await seq.run();
    assert.throws(() => { s.steps[0].status = 'x'; }, TypeError);
    assert.throws(() => { s.steps[0].result.receipt.v = 2; }, TypeError);
    assert.equal(seq.getState().steps[0].result.receipt.v, 1);
  });

  it('操作的 getState 快照（含收據）不能修改', async () => {
    const op = createOperation(cmd, { submit: async () => ({ status: SubmitStatus.COMPLETED, receipt: { v: 1 } }), query: async () => ({}) });
    const s = await op.send();
    assert.throws(() => { s.receipt.v = 2; }, TypeError);
  });

  it('輸入邊界：batchSize 必須是 1–4 的整數；最新版本必須是 0 以上的整數', async () => {
    assert.throws(() => planRosterImport({ rows: rows(3), existing: [], batchSize: 2.5 }));
    assert.throws(() => planRosterImport({ rows: rows(3), existing: [], batchSize: '2' }));
    const [step] = rosterSteps(planRosterImport({ rows: rows(1), existing: [] }));
    for (const version of [-1, 1.5, '3', null]) {
      const freeze = rosterBatchFreezer({ actor, workspaceId: 'w', classId: 'c', source: 'paste', readRoster: async () => ({ version, active: [] }) });
      await assert.rejects(freeze(step));
    }
    assert.throws(() => rosterBatchFreezer({ actor, workspaceId: '', classId: 'c', source: 'paste', readRoster: async () => ({}) }));
  });
});

describe('REV-016 operation：先取得執行鎖再通知；例外不中斷狀態', () => {
  it('subscribe callback 同步重入 send：只送出一次', async () => {
    let submits = 0;
    const op = createOperation(cmd, { submit: async () => { submits += 1; return { status: SubmitStatus.COMPLETED }; }, query: async () => ({}) });
    op.subscribe(() => { op.send(); });
    await op.send();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(submits, 1);
  });

  it('subscribe callback 同步重入 query：只查詢一次', async () => {
    let queries = 0;
    const op = createOperation(cmd, { submit: async () => ({ status: SubmitStatus.UNKNOWN }), query: async () => { queries += 1; return { status: SubmitStatus.UNKNOWN }; } });
    await op.send();
    op.subscribe(() => { op.query(); });
    await op.query();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(queries, 1);
  });

  it('listener 丟出例外：送出照常完成，其他 listener 照常收到通知', async () => {
    const op = createOperation(cmd, { submit: async () => ({ status: SubmitStatus.COMPLETED }), query: async () => ({}) });
    let seen = 0;
    op.subscribe(() => { throw new Error('listener bug'); });
    op.subscribe(() => { seen += 1; });
    const s = await op.send();
    assert.equal(s.status, SubmitStatus.COMPLETED);
    assert.ok(seen >= 1);
  });

  it('submit 同步丟出或 Promise rejection：成為結果尚未確認，不中斷', async () => {
    for (const submit of [() => { throw err('unavailable'); }, async () => { throw err('unavailable'); }]) {
      const op = createOperation(cmd, { submit, query: async () => ({}) });
      const s = await op.send();
      assert.equal(s.status, SubmitStatus.UNKNOWN);
      assert.equal(op.getState().phase, 'ready');
    }
  });

  it('query 同步丟出：仍是尚未確認', async () => {
    const op = createOperation(cmd, { submit: async () => ({ status: SubmitStatus.UNKNOWN }), query: () => { throw err('unavailable'); } });
    await op.send();
    const s = await op.query();
    assert.equal(s.status, SubmitStatus.UNKNOWN);
  });

  it('MISMATCH 不重試，但原操作必須保留：不能直接清除或開始新操作', async () => {
    const slot = createOperationSlot();
    const op = createOperation(cmd, { submit: async () => ({ status: SubmitStatus.MISMATCH }), query: async () => ({}) });
    slot.start(op);
    await op.send();
    assert.throws(() => slot.start(createOperation(cmd, { submit: async () => ({}), query: async () => ({}) })));
    assert.throws(() => slot.clear());
    slot.clear({ acknowledgeMismatch: true });
    assert.equal(slot.current, null);
  });
});

describe('REV-017 sequence：凍結前讀取失敗形成可用的部分完成結果', () => {
  const steps = [{ key: 'b1' }, { key: 'b2' }, { key: 'b3' }];
  const mk = (freezeErr) => {
    let n = 0;
    const queries = [];
    return {
      queries,
      seq: createSequence(steps, {
        freeze: async (s) => { n += 1; if (s.key === 'b2' && n === 2) throw freezeErr; return { command: { ...cmd, k: s.key } }; },
        submit: async () => ({ status: SubmitStatus.COMPLETED }),
        query: async (c) => { queries.push(c); return { status: SubmitStatus.COMPLETED }; },
        stopOnFailure: true,
      }),
    };
  };

  for (const [name, code, quota] of [['權限不足', 'permission-denied', false], ['斷線', 'unavailable', false], ['額度不足', 'resource-exhausted', true]]) {
    it(`第 2 批凍結前${name}：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行`, async () => {
      const { seq, queries } = mk(err(code));
      const r = await seq.run();
      assert.deepEqual(r.steps.map((s) => s.status), [StepStatus.COMPLETED, StepStatus.NOT_SENT, StepStatus.PENDING]);
      assert.equal(r.steps[1].stage, 'freeze');
      assert.equal(r.steps[1].code, code);
      assert.equal(r.steps[1].quota, quota);
      assert.equal(r.steps[1].command, null);
      assert.equal(queries.length, 0); // 沒有命令的批次不查詢收據
      const again = await seq.run(); // 再次執行：重新凍結第 2 批
      assert.equal(again.done, true);
    });
  }

  it('submit／query 本身 rejection：run 不丟出例外，該步成為結果尚未確認', async () => {
    const seq = createSequence([{ key: 'a', command: cmd }], { submit: async () => { throw err('internal'); }, query: async () => ({}), stopOnFailure: true });
    const r = await seq.run();
    assert.equal(r.steps[0].status, SubmitStatus.UNKNOWN);
    assert.equal(r.steps[0].stage, 'submit');
  });
});

describe('REV-018 sequence：查詢失敗不等於收據不存在', () => {
  const run2 = async (queryResult) => {
    let submits = 0;
    const seq = createSequence([{ key: 'a', command: cmd }], {
      submit: async () => { submits += 1; return submits === 1 ? { status: SubmitStatus.UNKNOWN } : { status: SubmitStatus.COMPLETED }; },
      query: async () => queryResult,
      stopOnFailure: true,
    });
    await seq.run();
    const r = await seq.run();
    return { r, submits, seq };
  };

  it('查詢被拒（UNKNOWN_FORBIDDEN）：不自動重送，保留目前無法存取', async () => {
    const { r, submits } = await run2({ status: SubmitStatus.UNKNOWN_FORBIDDEN, code: 'permission-denied' });
    assert.equal(submits, 1);
    assert.equal(r.steps[0].status, SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.equal(r.steps[0].stage, 'query');
  });

  it('查詢失敗（斷線）：不自動重送，保留結果尚未確認', async () => {
    const { r, submits } = await run2({ status: SubmitStatus.UNKNOWN, code: 'unavailable' });
    assert.equal(submits, 1);
    assert.equal(r.steps[0].status, SubmitStatus.UNKNOWN);
  });

  it('伺服器確認收據不存在：以同一命令自動重送', async () => {
    const { r, submits } = await run2({ status: SubmitStatus.UNKNOWN, code: 'not-found' });
    assert.equal(submits, 2);
    assert.equal(r.steps[0].status, SubmitStatus.COMPLETED);
  });

  it('查到不同收據：MISMATCH，不重送', async () => {
    const { r, submits } = await run2({ status: SubmitStatus.MISMATCH });
    assert.equal(submits, 1);
    assert.equal(r.steps[0].status, SubmitStatus.MISMATCH);
  });

  it('使用者明確要求重新送出同一操作：查詢失敗時也以同一命令重送', async () => {
    const { seq } = await run2({ status: SubmitStatus.UNKNOWN, code: 'unavailable' });
    const r = await seq.run({ resendUnconfirmed: true });
    assert.equal(r.steps[0].status, SubmitStatus.COMPLETED);
  });
});
