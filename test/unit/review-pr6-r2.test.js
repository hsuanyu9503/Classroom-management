// PR #6 第 2 輪獨立複驗（Reviewed Head e4a9b42）的反例：REV-023-R2-A／B、REV-024-R2-A／B、REV-030-R2、延遲 query。
// 確定性 mock：Auth 事件、terminate、signOut、退役、submit／query 都由測試控制。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR6-review-2.md。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase, createSession } from '../../web/src/app/session.js';
import { AccessKind } from '../../web/src/data/account.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { bootstrapCommand } from '../../web/src/app/bootstrap-command.js';

const mk = (id) => ({ uid: `uid-${id}`, email: `${id}@example.test`, displayName: id, emailVerified: true, providerData: [{ providerId: 'google.com' }] });
const A = mk('a');
const B = mk('b');
const C = mk('c');
const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(fn, ms = 1500) {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('等待逾時');
    await tick();
  }
}
const gate = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const ready = (u) => ({ kind: AccessKind.READY, workspaceId: `ws_${u.uid}`, principal: { displayName: u.displayName, email: u.email, homeWorkspaceId: `ws_${u.uid}` } });

function harness({ access = {}, submitPlan = [], queryPlan = [], terminate, signOut, retire } = {}) {
  const log = [];
  let authCb = null;
  let currentUser = null;
  let dbs = 0;
  let inFlight = 0;
  const plan = [...submitPlan];
  const qplan = [...queryPlan];
  const platform = {
    onAuthStateChanged(cb) { authCb = cb; return () => {}; },
    currentUser: () => currentUser,
    async signInWithGoogle() { log.push('signIn'); },
    async signOut() {
      log.push(`signout:${currentUser?.uid ?? 'none'}`);
      if (signOut) await signOut();
      currentUser = null;
      queueMicrotask(() => authCb(null));
    },
    createDb() { dbs += 1; log.push(`create:${dbs}`); return { id: dbs }; },
    async terminateDb(db) { log.push(`terminate:${db.id}`); if (terminate) await terminate(db); },
  };
  const data = {
    async checkAccess(_db, user) {
      const a = access[user.uid];
      if (typeof a === 'function') return a();
      return a ?? ready(user);
    },
    async submitCommand(db, cmd) {
      inFlight += 1;
      log.push(`submit:${db.id}:${cmd.principalId}`);
      try {
        const step = plan.shift() ?? { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };
        if (step.gate) await step.gate;
        return step.result ?? step;
      } finally { inFlight -= 1; }
    },
    async queryReceipt(db, cmd) {
      inFlight += 1;
      log.push(`query:${db.id}:${cmd.principalId}`);
      try {
        const step = qplan.shift() ?? { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };
        if (step.gate) await step.gate;
        return step.result ?? step;
      } finally { inFlight -= 1; }
    },
    resetAttemptRegistry() {
      if (inFlight > 0) throw new Error('有操作執行中，不能清除嘗試紀錄');
      log.push('retire');
      if (retire) retire();
    },
    bootstrapCommand,
  };
  const session = createSession({ platform, data, options: { stuckAfterMs: 50 } });
  const emit = (u) => { currentUser = u; authCb(u); };
  // setCurrent：只改 Auth 的目前使用者，不送出事件（模擬另一個分頁已登入、但本分頁的事件尚未送到）
  return { session, log, emit, setCurrent: (u) => { currentUser = u; }, io: () => log.filter((x) => x.startsWith('submit:') || x.startsWith('query:')) };
}

const unknownBootstrap = (extra = {}) => harness({
  access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } },
  submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }],
  ...extra,
});
const isUnknown = (h) => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN;

describe('REV-023-R2-A Firestore 結束失敗', () => {
  it('terminateDb(A) reject 後換帳號 B：不啟用 B，維持遮蔽並提供復原；重試成功後才啟用', async () => {
    let fail = true;
    const h = harness({ terminate: async () => { if (fail) throw new Error('terminate failed'); } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    h.emit(B);
    await until(() => h.session.getState().transition?.failed === true);
    assert.equal(h.session.getState().phase, Phase.TRANSITION);
    assert.ok(!h.log.includes('create:2'), h.log.join(','));
    assert.equal(h.session.getState().user, null);
    fail = false;
    h.session.retryCleanup();
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
    assert.ok(h.log.indexOf('create:2') > h.log.lastIndexOf('terminate:1'));
  });

  it('terminate 失敗後被動登出：仍維持遮蔽，不顯示一般的登入頁', async () => {
    const h = harness({ terminate: async () => { throw new Error('terminate failed'); } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    h.emit(null);
    await until(() => h.session.getState().transition?.failed === true);
    assert.equal(h.session.getState().phase, Phase.TRANSITION);
  });
});

describe('REV-023-R2-B 連續登入不得繞過退役等待', () => {
  it('A 保留操作 → 被動登出 → B 登入（退役中）→ C 登入：C 在退役完成之後才建立實例', async () => {
    const h = unknownBootstrap();
    const orig = h.session;
    h.emit(A);
    await until(() => isUnknown(h));
    h.emit(null);
    await until(() => orig.getState().phase === Phase.SIGNED_OUT && orig.heldFor()?.count === 1);
    h.emit(B);
    h.emit(C);
    await until(() => orig.getState().phase === Phase.READY && orig.getState().user?.uid === 'uid-c');
    const iRetire = h.log.indexOf('retire');
    const iC = h.log.indexOf('create:2');
    assert.ok(iRetire > -1 && iRetire < iC, h.log.join(','));
    assert.equal(h.log.filter((x) => x.startsWith('create:')).length, 2, h.log.join(',')); // B 沒有被啟用
  });

  it('退役期間再次被動登出：不啟用任何帳號，回到登入頁', async () => {
    const h = unknownBootstrap();
    h.emit(A);
    await until(() => isUnknown(h));
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT && h.session.heldFor()?.count === 1);
    h.emit(B);
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT && h.session.heldFor() === null);
    await tick();
    assert.equal(h.log.filter((x) => x.startsWith('create:')).length, 1, h.log.join(','));
  });

  it('退役與新工作階段的操作不交錯：retire 一律在新實例建立之前', async () => {
    const h = unknownBootstrap();
    h.emit(A);
    await until(() => isUnknown(h));
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT && h.session.heldFor()?.count === 1);
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY);
    assert.ok(h.log.indexOf('retire') < h.log.indexOf('create:2'), h.log.join(','));
  });
});

describe('REV-024-R2-A 重新登入失敗後重試不得遺失原操作', () => {
  it('reauth → signOut 失敗兩次 → 再試成功：原操作仍保留，不退役；同帳號登入後可查詢與重送原命令', async () => {
    let fails = 2;
    const h = unknownBootstrap({ signOut: async () => { if (fails > 0) { fails -= 1; throw Object.assign(new Error('x'), { code: 'auth/network-request-failed' }); } } });
    h.emit(A);
    await until(() => isUnknown(h));
    const opId = h.session.getState().operations[0].id;
    assert.equal(await h.session.reauth(), false);
    assert.equal(h.session.heldFor()?.count, 1);
    assert.equal(await h.session.retrySignOut(), false);
    assert.equal(h.session.heldFor()?.count, 1);
    assert.equal(await h.session.retrySignOut(), true);
    assert.equal(h.session.heldFor()?.count, 1);
    assert.ok(!h.log.includes('retire'), h.log.join(','));
    h.emit(A);
    await until(() => h.session.getState().operations.length === 1 && h.session.getState().phase === Phase.BOOTSTRAP);
    const e = h.session.getState().operations[0];
    assert.equal(e.id, opId);
    await e.op.send(); // 重送原命令（同一個 operationId）
    assert.ok(h.io().includes('submit:2:uid-a'), h.io().join(','));
    assert.equal(e.op.command.operationId, opId);
  });

  it('retrySignOut 不重複執行隔離與收尾（只重試 Auth 登出）', async () => {
    let fails = 1;
    const h = harness({ signOut: async () => { if (fails > 0) { fails -= 1; throw new Error('x'); } } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    await h.session.logout();
    const terminates = h.log.filter((x) => x.startsWith('terminate')).length;
    const retires = h.log.filter((x) => x === 'retire').length;
    assert.equal(await h.session.retrySignOut(), true);
    assert.equal(h.log.filter((x) => x.startsWith('terminate')).length, terminates);
    assert.equal(h.log.filter((x) => x === 'retire').length, retires);
  });
});

describe('REV-024-R2-B 登出意圖綁定原帳號', () => {
  it('A 確認登出、收尾等待中另一分頁登入 B：不得把 B 登出；改為切換到 B', async () => {
    const t = gate();
    const h = harness({ terminate: () => t.p });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const out = h.session.logout();
    await until(() => h.log.includes('terminate:1'));
    h.emit(B); // 另一個分頁登入 B
    t.release();
    assert.equal(await out, false);
    assert.ok(!h.log.some((x) => x.startsWith('signout:')), h.log.join(','));
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
  });

  it('登出失敗後（SIGN_OUT_FAILED）另一分頁登入 B：不得把 B 登出', async () => {
    let fails = 1;
    const h = harness({ signOut: async () => { if (fails > 0) { fails -= 1; throw new Error('x'); } } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    assert.equal(await h.session.logout(), false);
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
    assert.equal(await h.session.retrySignOut(), false);
    assert.equal(h.log.filter((x) => x === 'signout:uid-b').length, 0, h.log.join(','));
  });

  it('呼叫 signOut 前 Auth 已是 B（事件尚未送到本分頁）：不呼叫 signOut', async () => {
    const t = gate();
    const h = harness({ terminate: () => t.p });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const out = h.session.logout();
    await until(() => h.log.includes('terminate:1'));
    // 模擬：另一個分頁已登入 B，但本分頁的 auth 事件尚未送到
    h.setCurrent(B);
    t.release();
    assert.equal(await out, false);
    assert.equal(h.log.filter((x) => x === 'signout:uid-b').length, 0, h.log.join(','));
    h.emit(B); // 事件送到後切換到 B
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
  });
});

describe('REV-030-R2 安全收尾期間的 pending', () => {
  it('A 送出中 → 換帳號 B → 收尾中：hasPendingWork 仍為 true，公開狀態沒有原操作', async () => {
    const s = gate();
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ gate: s.p, result: { status: SubmitStatus.UNKNOWN, code: 'unavailable' } }] });
    h.emit(A);
    await until(() => h.io().length === 1);
    assert.equal(h.session.hasPendingWork(), true);
    h.emit(B);
    await tick();
    assert.equal(h.session.getState().phase, Phase.TRANSITION);
    assert.equal(h.session.getState().operations.length, 0);
    assert.equal(h.session.hasPendingWork(), true);
    s.release();
    await until(() => h.session.getState().phase === Phase.READY);
    assert.equal(h.session.hasPendingWork(), false); // 已退役
  });
});

describe('延遲 query 的安全收尾', () => {
  it('查詢中換帳號：立即遮蔽；查詢結束後才退役與啟用 B', async () => {
    const q = gate();
    const h = unknownBootstrap({ queryPlan: [{ gate: q.p, result: { status: SubmitStatus.UNKNOWN, code: 'not-found' } }] });
    h.emit(A);
    await until(() => isUnknown(h));
    void h.session.getState().operations[0].op.query();
    await until(() => h.io().some((x) => x.startsWith('query:')));
    h.emit(B);
    await tick();
    assert.equal(h.session.getState().phase, Phase.TRANSITION);
    assert.ok(!h.log.includes('retire'));
    assert.ok(!h.log.includes('create:2'));
    q.release();
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
    assert.ok(h.log.indexOf('retire') < h.log.indexOf('create:2'));
  });
});
