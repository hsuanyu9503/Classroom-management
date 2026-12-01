// PR #4 第 2 輪複驗（Reviewed Head 66ddc9e）的反例：REV-015-R2、REV-016-R2、REV-018-R2（純 JavaScript）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR4-review-2.md。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as C from '../../web/src/data/commands.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { createSequence } from '../../web/src/data/sequence.js';
import { planSlotEdits } from '../../web/src/data/timetable.js';
import { deepCopy, deepFreeze, immutableCopy } from '../../web/src/data/values.js';

const actor = { uid: 'u1', email: 'u1@example.test' };
const cmd = C.classArchive({ actor, workspaceId: 'w', classId: 'c', expectedVersion: 1 });
const err = (code) => Object.assign(new Error(code), { code });
const tick = () => new Promise((r) => setTimeout(r, 10));

describe('REV-015-R2 planSlotEdits 與非普通物件的契約', () => {
  const plan = () => planSlotEdits({ actor, workspaceId: 'w', termId: '115-1', edits: [
    { slotKey: '1-1', classId: 'C1', subject: '國文', expectedVersion: 0 },
    { slotKey: '1-2', classId: 'C1', subject: '數學', expectedVersion: 0 },
  ] });

  it('不能替換整份 command、修改 operationId 或格子', () => {
    const steps = plan();
    assert.throws(() => { steps[0].command = cmd; }, TypeError);
    assert.throws(() => { steps[0].key = '7-7'; }, TypeError);
    assert.throws(() => { steps[0].command.operationId = 'x'; }, TypeError);
    assert.throws(() => { steps[0].command.intent.slotKey = '7-7'; }, TypeError);
  });

  it('不能調整格子順序、新增或刪除 step', () => {
    const steps = plan();
    assert.throws(() => { steps.reverse(); }, TypeError);
    assert.throws(() => { steps.push({ key: '3-3', command: cmd }); }, TypeError);
    assert.throws(() => { steps.splice(0, 1); }, TypeError);
    assert.throws(() => { steps.length = 0; }, TypeError);
  });

  it('Timestamp（不可變的值物件）：保留原物件並凍結，比較結果不變', () => {
    // 以與 Firestore Timestamp 相同介面的物件代替（values.js 不依賴 SDK）
    class Timestamp { constructor(s, n) { this.seconds = s; this.nanoseconds = n; } toMillis() { return this.seconds * 1000; } isEqual(o) { return o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; } }
    const t = new Timestamp(1, 2);
    const copy = immutableCopy({ at: t, list: [t] });
    assert.equal(copy.at, t);
    assert.ok(Object.isFrozen(t));
    assert.ok(copy.at.isEqual(new Timestamp(1, 2)));
  });

  it('不支援的類別物件（Date、Map、Set、一般類別）：拒絕，不宣稱已隔離', () => {
    class Custom { constructor() { this.x = 1; } }
    for (const v of [new Date(0), new Map(), new Set(), new Custom()]) {
      assert.throws(() => deepCopy({ v }), /不支援/);
      assert.throws(() => immutableCopy([v]), /不支援/);
    }
  });

  it('deepFreeze 仍可凍結任何物件（凍結不等於隔離）', () => {
    const o = { d: new Date(0) };
    deepFreeze(o);
    assert.ok(Object.isFrozen(o.d));
  });
});

describe('REV-016-R2 sequence.run 先建立執行鎖', () => {
  it('freeze 同步重入 run：同一個 promise，I/O 不重複', async () => {
    let seq;
    const seen = [];
    let freezes = 0;
    let submits = 0;
    seq = createSequence([{ key: 'a' }], {
      freeze: () => { freezes += 1; seen.push(seq.run()); return { command: cmd }; },
      submit: async () => { submits += 1; return { status: SubmitStatus.COMPLETED }; },
      query: async () => ({}),
      stopOnFailure: true,
    });
    const p = seq.run();
    await p;
    await tick();
    assert.equal(freezes, 1);
    assert.equal(submits, 1);
    assert.ok(seen.every((x) => x === p));
  });

  it('submit 同步重入 run：同一個 promise，submit 只執行一次', async () => {
    let seq;
    const seen = [];
    let submits = 0;
    seq = createSequence([{ key: 'a', command: cmd }], {
      submit: () => { submits += 1; seen.push(seq.run()); return Promise.resolve({ status: SubmitStatus.COMPLETED }); },
      query: async () => ({}),
      stopOnFailure: true,
    });
    const p = seq.run();
    const p2 = seq.run();
    assert.equal(p, p2);
    await p;
    await tick();
    assert.equal(submits, 1);
    assert.ok(seen.every((x) => x === p));
  });

  it('query 同步重入 run：同一個 promise，query 只執行一次', async () => {
    let seq;
    const seen = [];
    let queries = 0;
    let submits = 0;
    seq = createSequence([{ key: 'a', command: cmd }], {
      submit: async () => { submits += 1; return { status: SubmitStatus.UNKNOWN }; },
      query: () => { queries += 1; seen.push(seq.run()); return Promise.resolve({ status: SubmitStatus.COMPLETED }); },
      stopOnFailure: true,
    });
    await seq.run();
    const p = seq.run();
    await p;
    await tick();
    assert.equal(queries, 1);
    assert.equal(submits, 1);
    assert.ok(seen.every((x) => x === p));
  });

  it('同步連續呼叫 run：同一個 promise', () => {
    const seq = createSequence([{ key: 'a', command: cmd }], { submit: async () => ({ status: SubmitStatus.COMPLETED }), query: async () => ({}), stopOnFailure: true });
    assert.equal(seq.run(), seq.run());
  });
});

describe('REV-018-R2 query 丟出例外時不得視為確認不存在', () => {
  const mk = (query) => {
    let submits = 0;
    const seq = createSequence([{ key: 'a', command: cmd }], {
      submit: async () => { submits += 1; return submits === 1 ? { status: SubmitStatus.UNKNOWN } : { status: SubmitStatus.COMPLETED }; },
      query,
      stopOnFailure: true,
    });
    return { seq, sends: () => submits };
  };

  it('query 同步丟出 code not-found：不自動重送', async () => {
    const { seq, sends } = mk(() => { throw err('not-found'); });
    await seq.run();
    const r = await seq.run();
    assert.equal(sends(), 1);
    assert.equal(r.steps[0].status, SubmitStatus.UNKNOWN);
    assert.notEqual(r.steps[0].code, 'not-found');
  });

  it('query reject code not-found：不自動重送', async () => {
    const { seq, sends } = mk(async () => { throw err('not-found'); });
    await seq.run();
    const r = await seq.run();
    assert.equal(sends(), 1);
    assert.equal(r.steps[0].status, SubmitStatus.UNKNOWN);
  });

  it('query 丟出例外之後，使用者明確要求仍可重送同一操作', async () => {
    const { seq, sends } = mk(async () => { throw err('not-found'); });
    await seq.run();
    const r = await seq.run({ resendUnconfirmed: true });
    assert.equal(sends(), 2);
    assert.equal(r.steps[0].status, SubmitStatus.COMPLETED);
  });

  it('只有 query 正常回傳的伺服器確認不存在才自動重送', async () => {
    const { seq, sends } = mk(async () => ({ status: SubmitStatus.UNKNOWN, code: 'not-found' }));
    await seq.run();
    const r = await seq.run();
    assert.equal(sends(), 2);
    assert.equal(r.steps[0].status, SubmitStatus.COMPLETED);
  });
});
