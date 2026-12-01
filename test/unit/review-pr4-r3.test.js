// PR #4 第 3 輪針對性複驗（Reviewed Head f35b2d6）的反例：REV-013-R3（mock 層，確定性）。
// 以 module mock 取代 firebase/firestore，模擬 @firebase/firestore 4.20.0 TransactionRunner 的行為：
//   - callback 回傳後提交；提交錯誤碼為 aborted／failed-precondition／already-exists 或非永久性錯誤
//     （unavailable、deadline-exceeded、internal、unknown、cancelled、resource-exhausted、unauthenticated）時，
//     重新執行整個 callback，最多 5 次；
//   - callback 丟出的錯誤不重試；
//   - 提交時對「讀過但沒有寫」的文件做驗證（文件內容改變則 failed-precondition）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR4-review-3.md。
// 第 4 輪（REV-013-R4，Reviewed Head 60b5e24）新增：
//   - server.afterVerify：提交驗證成功之後、把結果交給應用程式之前的時序注入點；
//   - commitPlan 'delayed'：提交回 unavailable、伺服器端尚未套用，之後由測試以 applyDelayed() 延遲套用
//     （模擬「先前可能提交的 RPC 延遲套用」；只是 mock 情境，不是正式 Firestore 的實測）。
//   修正前的結果記錄在 docs/reviews/PR4-review-4.md。
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

const RETRYABLE = new Set(['aborted', 'failed-precondition', 'already-exists', 'unavailable', 'deadline-exceeded', 'internal', 'unknown', 'cancelled', 'resource-exhausted', 'unauthenticated']);
const fsErr = (code) => Object.assign(new Error(code), { name: 'FirebaseError', code });

// ───────────── 假的伺服器與 SDK ─────────────
const server = {
  docs: new Map(), // path → data
  denyRead: new Set(), // 讀取被拒的路徑前綴
  // 每次提交時呼叫：回傳 'ok'（套用）、'lost'（套用但回應遺失：unavailable）、或錯誤碼（不套用）
  commitPlan: [],
  beforeRead: null, // (path) => void：讀取前的時序注入（例如另一個請求在此時提交）
  afterVerify: null, // ({ writes }) => Promise：提交驗證成功之後、回傳結果之前（REV-013-R4）
  delayed: [], // commitPlan 'delayed' 留下、尚未套用的寫入（含讀取時的版本前提）
  reset() { this.docs = new Map(); this.denyRead = new Set(); this.commitPlan = []; this.beforeRead = null; this.afterVerify = null; this.delayed = []; this.commits = 0; this.callbackRuns = 0; },
  commits: 0,
  callbackRuns: 0,
};
const snapOf = (data) => ({ exists: () => data !== undefined, data: () => data, metadata: { fromCache: false, hasPendingWrites: false } });
const versionOf = (path) => JSON.stringify(server.docs.get(path) ?? null);

async function fakeRunTransaction(_db, fn) {
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    server.callbackRuns += 1;
    const read = new Map();
    const writes = [];
    const tx = {
      async get(ref) {
        if (server.beforeRead) await server.beforeRead(ref.path);
        if ([...server.denyRead].some((p) => ref.path.startsWith(p))) throw fsErr('permission-denied');
        read.set(ref.path, versionOf(ref.path));
        return snapOf(server.docs.get(ref.path));
      },
      set(ref, data) { writes.push([ref.path, data]); },
    };
    const result = await fn(tx); // callback 的錯誤不重試（直接丟出）
    // 提交：驗證讀過但沒有寫的文件
    const written = new Set(writes.map(([p]) => p));
    const stale = [...read].some(([p, v]) => !written.has(p) && versionOf(p) !== v);
    const staleWritten = [...read].some(([p, v]) => written.has(p) && versionOf(p) !== v);
    const plan = server.commitPlan.shift() ?? 'ok';
    let code = null;
    if (stale || staleWritten) code = 'failed-precondition';
    else if (plan === 'delayed') {
      // 回 unavailable；伺服器端尚未套用，之後可能在版本前提仍成立時套用
      server.delayed.push({ writes, read: new Map(read) });
      code = 'unavailable';
    } else if (plan === 'ok' || plan === 'lost') {
      if (writes.length) { for (const [p, d] of writes) server.docs.set(p, d); server.commits += 1; }
      if (plan === 'lost') code = 'unavailable';
    } else code = plan;
    if (!code) {
      if (server.afterVerify) await server.afterVerify({ writes });
      return result;
    }
    lastErr = fsErr(code);
    if (!RETRYABLE.has(code)) throw lastErr;
  }
  throw lastErr;
}

mock.module('firebase/firestore', {
  namedExports: {
    doc: (_db, path) => ({ path }),
    collection: (...a) => ({ a }), query: (...a) => ({ a }), where: (...a) => ({ a }),
    runTransaction: fakeRunTransaction,
    serverTimestamp: () => 'SERVER_TS',
    getDocFromServer: async (ref) => {
      if ([...server.denyRead].some((p) => ref.path.startsWith(p))) throw fsErr('permission-denied');
      return snapOf(server.docs.get(ref.path));
    },
    getDocsFromServer: async () => ({ docs: [], metadata: { fromCache: false, hasPendingWrites: false } }),
  },
});

/** 延遲套用先前留下的提交：版本前提（讀過的文件）仍成立才套用，與 Firestore 的交易前提相同 */
function applyDelayed() {
  let applied = 0;
  for (const { writes, read } of server.delayed.splice(0)) {
    if ([...read].some(([p, v]) => versionOf(p) !== v)) continue;
    for (const [p, d] of writes) server.docs.set(p, d);
    server.commits += 1;
    applied += 1;
  }
  return applied;
}

const C = await import('../../web/src/data/commands.js');
const { SubmitStatus } = await import('../../web/src/data/errors.js');
const S = await import('../../web/src/data/submit.js');
const { submitCommand, queryReceipt } = S;

const actor = { uid: 'u1', email: 'u1@example.test' };
const W = 'ws_u1';
const CLASS = `workspaces/${W}/classes/C1`;
const receiptOf = (cmd) => `workspaces/${W}/operationReceipts/${cmd.operationId}`;
const seedClass = (version = 1) => server.docs.set(CLASS, { workspaceId: W, classId: 'C1', name: 'A', termId: '115-1', subject: null, teachingRole: 'homeroom_teacher', status: 'active', version });
const rename = (name, extra = {}) => C.classUpdate({ actor, workspaceId: W, classId: 'C1', name, termId: '115-1', subject: null, expectedVersion: 1, ...extra });

beforeEach(() => {
  server.reset();
  seedClass(1);
  S.resetAttemptRegistry?.({ force: true });
});

describe('REV-013-R3 A：SDK 內部重試（先前可能已提交，後續被拒）', () => {
  it('第一次 callback 的提交已套用但回應遺失 → SDK 重試時讀取被拒 → 確認讀取也被拒：不得回報未獲允許', async () => {
    const cmd = rename('B');
    server.commitPlan = ['lost'];
    let runs = 0;
    server.beforeRead = (p) => { if (p === receiptOf(cmd)) { runs += 1; if (runs === 2) server.denyRead.add(`workspaces/${W}`); } };
    const r = await submitCommand({}, cmd);
    assert.equal(server.docs.get(CLASS).version, 2); // 實際上已提交
    assert.equal(server.docs.get(receiptOf(cmd)).operationId, cmd.operationId);
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.equal(r.status, SubmitStatus.UNKNOWN_FORBIDDEN);
  });

  it('同上，但確認讀取可行：相同收據 → 已完成', async () => {
    const cmd = rename('B');
    server.commitPlan = ['lost'];
    let runs = 0;
    server.beforeRead = (p) => { if (p === receiptOf(cmd)) { runs += 1; if (runs === 2) throw fsErr('permission-denied'); } };
    const r = await submitCommand({}, cmd);
    assert.equal(r.status, SubmitStatus.COMPLETED);
  });

  it('SDK 重試後成功讀到自己的收據：已完成（重送確認），只提交一次', async () => {
    const cmd = rename('B');
    server.commitPlan = ['lost'];
    const r = await submitCommand({}, cmd);
    assert.equal(r.status, SubmitStatus.COMPLETED);
    assert.equal(server.commits, 1);
  });
});

describe('REV-013-R3 B：callback 提前結案（版本衝突、已建立）', () => {
  it('讀收據時不存在 → 讀取期間同一操作由另一請求提交 → 讀到較新版本：不得回報衝突', async () => {
    const cmd = rename('B');
    server.beforeRead = (p) => {
      if (p === CLASS && !server.docs.has(receiptOf(cmd))) {
        // 另一個請求（同一操作）在此時提交
        server.docs.set(CLASS, { ...server.docs.get(CLASS), name: 'B', version: 2, lastOperationId: cmd.operationId });
        server.docs.set(receiptOf(cmd), { operationId: cmd.operationId, principalId: 'u1', workspaceId: W, classId: 'C1', commandType: cmd.commandType, targetType: cmd.targetType, targetId: cmd.targetId, expectedVersion: 1, intent: cmd.intent, status: 'committed', previousVersion: 1, currentVersion: 2 });
      }
    };
    const r = await submitCommand({}, cmd);
    assert.notEqual(r.status, SubmitStatus.CONFLICT);
    assert.equal(r.status, SubmitStatus.COMPLETED);
    assert.equal((await queryReceipt({}, cmd)).status, SubmitStatus.COMPLETED);
  });

  it('同上，但另一請求是不同命令（同一 operationId）：MISMATCH', async () => {
    const cmd = rename('B');
    server.beforeRead = (p) => {
      if (p === CLASS && !server.docs.has(receiptOf(cmd))) {
        server.docs.set(CLASS, { ...server.docs.get(CLASS), version: 2 });
        server.docs.set(receiptOf(cmd), { operationId: cmd.operationId, principalId: 'u1', workspaceId: W, classId: 'C1', commandType: 'class.archive', targetType: 'class', targetId: 'classes/C1', expectedVersion: 1, intent: {}, status: 'committed', previousVersion: 1, currentVersion: 2 });
      }
    };
    assert.equal((await submitCommand({}, cmd)).status, SubmitStatus.MISMATCH);
  });

  it('真正未提交的正常版本衝突：仍是衝突（不改成尚未確認）', async () => {
    seedClass(2);
    const r = await submitCommand({}, rename('過期'));
    assert.equal(r.status, SubmitStatus.CONFLICT);
  });

  it('已結果不明的原操作收到版本衝突、伺服器驗證收據不存在：衝突', async () => {
    const cmd = rename('B');
    server.commitPlan = ['unavailable', 'unavailable', 'unavailable', 'unavailable', 'unavailable']; // 第一次呼叫：提交都沒套用、最後回 unavailable
    assert.equal((await submitCommand({}, cmd)).status, SubmitStatus.UNKNOWN);
    seedClass(2); // 另一個操作改了班級
    const r = await submitCommand({}, cmd, { afterUnknown: true });
    assert.equal(r.status, SubmitStatus.CONFLICT);
  });

  it('已結果不明的原操作：讀收據不存在、讀取期間同一操作被提交、讀到較新版本：已完成（不得回報衝突）', async () => {
    const cmd = rename('B');
    server.commitPlan = Array(5).fill('unavailable');
    assert.equal((await submitCommand({}, cmd)).status, SubmitStatus.UNKNOWN);
    server.commitPlan = [];
    server.beforeRead = (p) => {
      if (p === CLASS && !server.docs.has(receiptOf(cmd))) {
        server.docs.set(CLASS, { ...server.docs.get(CLASS), name: 'B', version: 2, lastOperationId: cmd.operationId });
        server.docs.set(receiptOf(cmd), { operationId: cmd.operationId, principalId: 'u1', workspaceId: W, classId: 'C1', commandType: cmd.commandType, targetType: cmd.targetType, targetId: cmd.targetId, expectedVersion: 1, intent: cmd.intent, status: 'committed', previousVersion: 1, currentVersion: 2 });
      }
    };
    const r = await submitCommand({}, cmd, { afterUnknown: true });
    assert.equal(r.status, SubmitStatus.COMPLETED);
  });

  it('驗證提交本身無法完成（一直 unavailable）：結果尚未確認，不結案', async () => {
    seedClass(2);
    server.commitPlan = Array(5).fill('unavailable');
    const r = await submitCommand({}, rename('過期'));
    assert.equal(r.status, SubmitStatus.UNKNOWN);
  });

  it('驗證後判定衝突、但同一操作另有嘗試在進行中：結果尚未確認（不結案）', async () => {
    const cmd = rename('B');
    seedClass(2);
    let release;
    const other = submitCommand({}, cmd, { hooks: { beforeSend: () => new Promise((r) => { release = r; }) } });
    await new Promise((r) => setTimeout(r, 5));
    const r = await submitCommand({}, cmd);
    assert.equal(r.status, SubmitStatus.UNKNOWN);
    release();
    await other;
  });

  it('結果不明之後被拒、伺服器驗證收據不存在：目前無法存取（SPEC §4.3），不回報未獲允許', async () => {
    const cmd = rename('B');
    const netDown = { beforeSend() { throw fsErr('unavailable'); } };
    assert.equal((await submitCommand({}, cmd, { hooks: netDown })).status, SubmitStatus.UNKNOWN);
    server.commitPlan = ['permission-denied'];
    const r = await submitCommand({}, cmd, { afterUnknown: true });
    assert.equal(r.status, SubmitStatus.UNKNOWN_FORBIDDEN);
  });

  it('bootstrap：principal 已存在（另一個操作建立）→ 已建立：衝突；同一操作 → 已完成', async () => {
    const a = C.bootstrap({ actor, displayName: 'A' });
    assert.equal((await submitCommand({}, a)).status, SubmitStatus.COMPLETED);
    assert.equal((await submitCommand({}, C.bootstrap({ actor, displayName: 'B' }))).status, SubmitStatus.CONFLICT);
    assert.equal((await submitCommand({}, a)).status, SubmitStatus.COMPLETED);
  });
});

describe('REV-013-R3 真正首次未獲允許', () => {
  it('讀收據就被拒（從未進入提交）：未獲允許', async () => {
    server.denyRead.add(`workspaces/${W}`);
    assert.equal((await submitCommand({}, rename('B'))).status, SubmitStatus.FORBIDDEN);
  });

  it('提交時被 Rules 拒絕（只有一次 callback、錯誤是永久性的）、確認讀取可行且收據不存在：未獲允許', async () => {
    server.commitPlan = ['permission-denied'];
    assert.equal((await submitCommand({}, rename('B'))).status, SubmitStatus.FORBIDDEN);
  });
});

describe('REV-013-R3 C：嘗試紀錄的生命週期契約', () => {
  it('有操作執行中時不能清除紀錄', async () => {
    const cmd = rename('B');
    let release;
    server.beforeRead = () => new Promise((r) => { release = r; });
    const p = submitCommand({}, cmd);
    await new Promise((r) => setTimeout(r, 5));
    assert.throws(() => S.resetAttemptRegistry(), /執行中/);
    release();
    server.beforeRead = null;
    await p;
  });

  it('清除紀錄（換帳號）後，舊 operationId 不能再被送出，也不會被當成全新的首次操作', async () => {
    const cmd = rename('B');
    server.commitPlan = Array(5).fill('unavailable');
    assert.equal((await submitCommand({}, cmd)).status, SubmitStatus.UNKNOWN);
    S.resetAttemptRegistry();
    const before = server.callbackRuns;
    const r = await submitCommand({}, cmd, { afterUnknown: true });
    assert.equal(r.status, SubmitStatus.ERROR);
    assert.equal(r.code, 'OPERATION_RETIRED');
    assert.equal(server.callbackRuns, before); // 沒有送出
    // 新的操作可以送出
    assert.equal((await submitCommand({}, rename('C'))).status, SubmitStatus.COMPLETED);
  });

  it('同帳號重新登入（不清除紀錄）：保留提交歷史，舊操作可查詢與重送', async () => {
    const cmd = rename('B');
    server.commitPlan = ['ok'];
    server.beforeRead = null;
    // 第一次：提交套用但呼叫最後失敗 → 結果不明
    const lost = { afterCommit() { throw fsErr('unavailable'); } };
    assert.equal((await submitCommand({}, cmd, { hooks: lost })).status, SubmitStatus.UNKNOWN);
    // （同帳號重新登入：不呼叫 resetAttemptRegistry）
    assert.equal((await queryReceipt({}, cmd)).status, SubmitStatus.COMPLETED);
    assert.equal((await submitCommand({}, cmd, { afterUnknown: true })).status, SubmitStatus.COMPLETED);
  });
});

describe('REV-013-R4：確定未提交的證據不能只看當下的 inFlight', () => {
  const NOT_CLOSED = [SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN];

  it('反例一：A 提交被拒 → 一致確認驗證完成（收據不存在、版本 1）→ 回傳前 B 送出相同命令並完成 → A 收到較早的驗證結果：不得回報未獲允許', async () => {
    const cmd = rename('B');
    server.commitPlan = ['permission-denied']; // A 的提交被 Rules 拒絕
    let other = null;
    server.afterVerify = async ({ writes }) => {
      if (other || writes.length) return; // 只在 A 的唯讀確認交易驗證成功之後
      other = submitCommand({}, cmd); // B：同一個資料層模組、完全相同的命令
      assert.equal((await other).status, SubmitStatus.COMPLETED); // B 結束，inFlight 回到 1
    };
    const r = await submitCommand({}, cmd);
    assert.ok(other, '注入點沒有觸發');
    assert.equal(server.docs.get(CLASS).version, 2);
    assert.equal((await queryReceipt({}, cmd)).status, SubmitStatus.COMPLETED);
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.ok(NOT_CLOSED.includes(r.status), r.status);
  });

  it('反例一（變形）：A 送出前就被拒（從未進入提交），驗證後 B 完成：也不得回報未獲允許', async () => {
    const cmd = rename('B');
    let other = null;
    server.afterVerify = async ({ writes }) => {
      if (other || writes.length) return;
      other = submitCommand({}, cmd);
      await other;
    };
    const r = await submitCommand({}, cmd, { hooks: { beforeSend() { throw fsErr('permission-denied'); } } });
    assert.ok(other);
    assert.equal(server.docs.get(CLASS).version, 2);
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.ok(NOT_CLOSED.includes(r.status), r.status);
  });

  it('反例二：第一次提交回 unavailable（伺服器未定）→ SDK 重試被拒 → 確認時收據不存在、版本仍允許 → 不得回報未獲允許（延遲套用後確實寫入）', async () => {
    const cmd = rename('B');
    server.commitPlan = ['delayed', 'permission-denied'];
    const r = await submitCommand({}, cmd);
    assert.equal(server.docs.get(CLASS).version, 1); // 確認當下：尚未套用
    assert.equal(applyDelayed(), 1); // 先前提交延遲套用，原始版本前提仍成立
    assert.equal(server.docs.get(CLASS).version, 2);
    assert.equal((await queryReceipt({}, cmd)).status, SubmitStatus.COMPLETED);
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.equal(r.status, SubmitStatus.UNKNOWN_FORBIDDEN);
  });

  it('反例二（跨呼叫）：前一次呼叫的提交結果不明（unavailable、伺服器未定），之後未標 afterUnknown 重送被拒：不得回報未獲允許', async () => {
    const cmd = rename('B');
    server.commitPlan = ['delayed', ...Array(4).fill('unavailable')];
    assert.equal((await submitCommand({}, cmd)).status, SubmitStatus.UNKNOWN);
    server.commitPlan = ['permission-denied'];
    const r = await submitCommand({}, cmd); // 呼叫者沒有傳 afterUnknown
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.ok(NOT_CLOSED.includes(r.status), r.status);
    assert.equal(applyDelayed(), 1);
  });

  it('先前提交結果不明，但目標版本已不允許該命令：仍是正常衝突（延遲套用也不可能成功）', async () => {
    const cmd = rename('B');
    server.commitPlan = ['delayed', 'permission-denied'];
    // 第二次 callback 之前，另一個操作改了班級
    let runs = 0;
    server.beforeRead = (p) => { if (p === receiptOf(cmd) && ++runs === 2) seedClass(2); };
    const r = await submitCommand({}, cmd);
    assert.equal(r.status, SubmitStatus.CONFLICT);
    assert.equal(applyDelayed(), 0); // 版本前提已不成立
    assert.equal(server.docs.has(receiptOf(cmd)), false);
  });

  it('衝突路徑：提交驗證成功之後、回傳之前，同一 operationId 的另一次嘗試開始並完成：不結案為衝突', async () => {
    const cmd = rename('B');
    seedClass(2);
    const other = C.classUpdate({ actor, workspaceId: W, classId: 'C1', name: 'X', termId: '115-1', subject: null, expectedVersion: 2, operationId: cmd.operationId });
    let o = null;
    server.afterVerify = async ({ writes }) => {
      if (o || writes.length) return;
      o = await submitCommand({}, other);
    };
    const r = await submitCommand({}, cmd);
    assert.equal(o.status, SubmitStatus.COMPLETED);
    assert.notEqual(r.status, SubmitStatus.CONFLICT);
    assert.ok(NOT_CLOSED.includes(r.status), r.status);
  });

  it('沒有任何可能的寫入、沒有其他嘗試：真正首次未獲允許與正常衝突不受影響', async () => {
    server.commitPlan = ['permission-denied'];
    assert.equal((await submitCommand({}, rename('B'))).status, SubmitStatus.FORBIDDEN);
    server.commitPlan = [];
    seedClass(3);
    assert.equal((await submitCommand({}, rename('C'))).status, SubmitStatus.CONFLICT);
    server.commitPlan = ['permission-denied'];
    seedClass(1);
    assert.equal((await submitCommand({}, rename('D'))).status, SubmitStatus.FORBIDDEN);
  });
});

// PR #4 最終獨立審查（docs/reviews/PR4-review-4.md 變異 M3 存活）要求的合併後測試維護：
// runCommandTransaction catch 區塊的防護
//   if (commitPending && err?.code !== 'permission-denied') entry.mayHaveWritten = true;
// 只在「SDK 用完 5 次嘗試、最後一次 callback 走到提交、提交回非 permission-denied 的錯誤」時才有作用：
// 前 4 次 callback 沒有走到提交，callback 重新執行時的那一處記錄（M2）不會觸發。
describe('REV-013-R4 M3：最後一次提交結果不明、SDK 不再重試', () => {
  it('前 4 次只做唯讀版本檢查且驗證失敗 → 第 5 次提交回 unavailable（未套用）→ 未傳 afterUnknown 重送被拒：目前無法存取，不得回報未獲允許', async () => {
    const cmd = rename('B');
    // mock 構造：第 1～4 次 callback 讀到的版本不允許（只讀、不寫），提交驗證失敗（failed-precondition）而重試；
    // 第 5 次讀到允許的版本、產生寫入，提交回 unavailable、伺服器端尚未套用（'delayed'）。
    server.beforeRead = (p) => { if (p === CLASS) seedClass(server.callbackRuns <= 4 ? 2 : 1); };
    server.commitPlan = [...Array(4).fill('failed-precondition'), 'delayed'];
    const first = await submitCommand({}, cmd);
    assert.equal(server.callbackRuns, 5); // SDK 已用完 5 次嘗試，沒有再執行 callback
    assert.equal(server.delayed.length, 1); // 只有第 5 次走到提交
    assert.equal(server.delayed[0].writes.length > 0, true);
    assert.equal(first.status, SubmitStatus.UNKNOWN);

    server.beforeRead = null;
    server.commitPlan = ['permission-denied'];
    const r = await submitCommand({}, cmd); // 呼叫者沒有傳 afterUnknown
    assert.equal(server.docs.get(CLASS).version, 1); // 確認當下：尚未套用
    assert.notEqual(r.status, SubmitStatus.FORBIDDEN);
    assert.equal(r.status, SubmitStatus.UNKNOWN_FORBIDDEN);
    assert.equal(applyDelayed(), 1); // 先前提交延遲套用：確實可能已寫入
    assert.equal((await queryReceipt({}, cmd)).status, SubmitStatus.COMPLETED);
  });
});
