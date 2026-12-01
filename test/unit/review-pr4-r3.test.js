// PR #4 第 3 輪針對性複驗（Reviewed Head f35b2d6）的反例：REV-013-R3（mock 層，確定性）。
// 以 module mock 取代 firebase/firestore，模擬 @firebase/firestore 4.20.0 TransactionRunner 的行為：
//   - callback 回傳後提交；提交錯誤碼為 aborted／failed-precondition／already-exists 或非永久性錯誤
//     （unavailable、deadline-exceeded、internal、unknown、cancelled、resource-exhausted、unauthenticated）時，
//     重新執行整個 callback，最多 5 次；
//   - callback 丟出的錯誤不重試；
//   - 提交時對「讀過但沒有寫」的文件做驗證（文件內容改變則 failed-precondition）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR4-review-3.md。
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
  reset() { this.docs = new Map(); this.denyRead = new Set(); this.commitPlan = []; this.beforeRead = null; this.commits = 0; this.callbackRuns = 0; },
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
    else if (plan === 'ok' || plan === 'lost') {
      if (writes.length) { for (const [p, d] of writes) server.docs.set(p, d); server.commits += 1; }
      if (plan === 'lost') code = 'unavailable';
    } else code = plan;
    if (!code) return result;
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
