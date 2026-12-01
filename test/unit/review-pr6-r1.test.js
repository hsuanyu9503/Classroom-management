// PR #6 第 1 輪獨立審查（Reviewed Head 9344ab8）的反例：REV-022～027、029（工作階段，mock 層，確定性）。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR6-review-1.md。
// 斷言以行為為準（公開狀態、I/O 次數、退役時機），不依賴實作細節。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Phase, createSession } from '../../web/src/app/session.js';
import { AccessKind } from '../../web/src/data/account.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { bootstrapCommand } from '../../web/src/app/bootstrap-command.js';

const A = { uid: 'uid-a', email: 'a@example.test', displayName: 'A 老師', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const B = { uid: 'uid-b', email: 'b@example.test', displayName: 'B 老師', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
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

/** 公開狀態（畫面依據）中是否還有某個帳號的資料 */
function leaks(session, u) {
  const s = session.getState();
  const pub = JSON.stringify({ ...s, operations: s.operations.map((e) => ({ id: e.id, command: e.op.command })) });
  return pub.includes(u.uid) || pub.includes(u.email) || pub.includes(`ws_${u.uid}`);
}

function harness({ access = {}, submitPlan = [], terminate, signOut } = {}) {
  const log = [];
  let authCb = null;
  let currentUser = null;
  let dbs = 0;
  let inFlight = 0;
  const plan = [...submitPlan];
  const platform = {
    onAuthStateChanged(cb) { authCb = cb; return () => {}; },
    currentUser: () => currentUser,
    async signInWithGoogle() { log.push('signIn'); },
    async signOut() {
      log.push('signOut');
      if (signOut) await signOut();
      currentUser = null;
      queueMicrotask(() => authCb(null));
    },
    createDb() { dbs += 1; log.push(`createDb${dbs}`); return { id: dbs }; },
    async terminateDb(db) { log.push(`terminate${db.id}`); if (terminate) await terminate(db); },
  };
  const data = {
    async checkAccess(_db, user) {
      const a = access[user.uid];
      if (typeof a === 'function') return a();
      return a ?? ready(user);
    },
    async submitCommand(db, cmd) {
      inFlight += 1;
      log.push(`submit:${db?.id}:${cmd.principalId}`);
      try {
        const step = plan.shift() ?? { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };
        if (step.gate) await step.gate;
        return step.result ?? step;
      } finally { inFlight -= 1; }
    },
    async queryReceipt(db, cmd) { log.push(`query:${db?.id}:${cmd.principalId}`); return { status: SubmitStatus.UNKNOWN, code: 'not-found' }; },
    resetAttemptRegistry() {
      if (inFlight > 0) throw new Error('有操作執行中，不能清除嘗試紀錄');
      log.push('retire');
    },
    bootstrapCommand,
  };
  const session = createSession({ platform, data, options: { stuckAfterMs: 50 } });
  const emit = (u) => { currentUser = u; authCb(u); };
  return { session, log, emit, io: () => log.filter((x) => x.startsWith('submit:') || x.startsWith('query:')) };
}

describe('REV-022 帳號切換期間立即隔離', () => {
  it('A READY → Auth 通知 B → terminate 延遲：公開狀態立即沒有 A 的資料', async () => {
    const t = gate();
    const h = harness({ terminate: () => t.p });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    h.emit(B);
    await tick();
    assert.equal(leaks(h.session, A), false, JSON.stringify(h.session.getState()));
    assert.notEqual(h.session.getState().phase, Phase.READY);
    assert.equal(h.session.context().db, null); // 舊實例不再提供給頁面讀取
    t.release();
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
  });

  it('登出確認視窗等待中收到 B 的 Auth 事件：A 立即被遮蔽，確認視窗的結果不再生效', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] });
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    const dialog = gate();
    const out = h.session.logout({ confirm: () => dialog.p });
    await tick();
    h.emit(B);
    await tick();
    assert.equal(leaks(h.session, A), false, JSON.stringify(h.session.getState()));
    dialog.release(true);
    assert.equal(await out, false); // 被帳號改變取代，不是這次登出完成
    await until(() => h.session.getState().user?.uid === 'uid-b');
    assert.ok(!h.log.includes('signOut')); // 不會把 B 登出
  });

  it('新帳號要等前一個帳號安全清理完成才啟用', async () => {
    const t = gate();
    const h = harness({ terminate: () => t.p });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    h.emit(B);
    await tick();
    await tick();
    assert.ok(!h.log.includes('createDb2'), h.log.join(','));
    t.release();
    await until(() => h.log.includes('createDb2'));
  });
});

describe('REV-023 Firestore 終止與操作等待', () => {
  it('被動登出時 submit 尚未完成：公開狀態立即清空；退役與 terminate 都在 submit 結束之後', async () => {
    const s = gate();
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ gate: s.p, result: { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } } }] });
    h.emit(A);
    await until(() => h.io().length === 1);
    h.emit(B);
    await tick();
    assert.equal(leaks(h.session, A), false);
    assert.equal(h.session.getState().operations.length, 0);
    assert.ok(!h.log.includes('retire'));
    assert.ok(!h.log.includes('terminate1')); // 不在交易進行中結束實例
    s.release();
    await until(() => h.log.includes('retire'));
    assert.ok(h.log.indexOf('terminate1') > -1);
  });

  it('清理一直無法完成：標示 stuck（提示重新整理），不推論未提交、不強制退役、不啟用新帳號', async () => {
    const s = gate();
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ gate: s.p, result: { status: SubmitStatus.UNKNOWN, code: 'unavailable' } }] });
    h.emit(A);
    await until(() => h.io().length === 1);
    h.emit(B);
    await until(() => h.session.getState().transition?.stuck === true);
    assert.ok(!h.log.includes('retire'));
    assert.ok(!h.log.includes('createDb2'));
    s.release();
    await until(() => h.session.getState().user?.uid === 'uid-b');
  });

  it('同帳號重新登入時有進行中的送出：等它結束才保留，之後以同一帳號登入可查詢', async () => {
    const s = gate();
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ gate: s.p, result: { status: SubmitStatus.UNKNOWN, code: 'unavailable' } }] });
    h.emit(A);
    await until(() => h.io().length === 1);
    h.emit(null); // 被動結束
    await tick();
    assert.equal(leaks(h.session, A), false);
    s.release();
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.session.heldFor()?.count, 1);
    assert.ok(!h.log.includes('retire'));
  });
});

describe('REV-024 登出失敗不得回報成功', () => {
  it('signOut reject：logout 回 false，不顯示「已登出」，也不能直接登入新帳號', async () => {
    let fail = true;
    const h = harness({ signOut: async () => { if (fail) { fail = false; throw Object.assign(new Error('x'), { code: 'auth/network-request-failed' }); } } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    assert.equal(await h.session.logout(), false);
    const st = h.session.getState();
    assert.notEqual(st.notice?.type, 'signed-out');
    assert.equal(st.phase, Phase.SIGN_OUT_FAILED);
    assert.equal(leaks(h.session, A), false); // 資料仍清空
    await h.session.signIn({ rememberDevice: false });
    assert.ok(!h.log.includes('signIn'));
    assert.equal(await h.session.retrySignOut(), true);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.session.getState().notice?.type, 'signed-out');
  });

  it('signOut 延遲：登出期間保持遮蔽；完成前不能開始登入', async () => {
    const so = gate();
    const h = harness({ signOut: () => so.p });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const out = h.session.logout();
    await until(() => h.log.includes('signOut'));
    assert.equal(leaks(h.session, A), false);
    await h.session.signIn({ rememberDevice: false });
    assert.ok(!h.log.includes('signIn'));
    so.release();
    assert.equal(await out, true);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    await h.session.signIn({ rememberDevice: false }); // 快速重登入：現在才可以
    assert.ok(h.log.includes('signIn'));
  });

  it('auth 的 null 事件比 signOut 的 promise 先到或晚到：結果都只有一次「已登出」', async () => {
    const h = harness();
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    assert.equal(await h.session.logout(), true);
    await tick();
    h.emit(null); // 重複的 null 事件
    await tick();
    assert.equal(h.session.getState().phase, Phase.SIGNED_OUT);
    assert.equal(h.session.getState().notice?.type, 'signed-out');
  });
});

describe('REV-026 權限撤銷後清除不再有權限的公開狀態', () => {
  it('READY → 權限變更 → NOT_ACTIVATED：workspaceId 與 principal 清除；未確認的操作保留', async () => {
    let revoked = false;
    const h = harness({ access: { 'uid-a': () => (revoked ? { kind: AccessKind.NOT_ACTIVATED, reason: 'revoked' } : ready(A)) } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    revoked = true;
    h.session.permissionChanged();
    await until(() => h.session.getState().phase === Phase.NOT_ACTIVATED);
    assert.equal(h.session.getState().workspaceId, null);
    assert.equal(h.session.getState().principal, null);
    assert.equal(h.session.getState().notice?.type, 'permission-changed');
  });

  it('送出被拒（FORBIDDEN／UNKNOWN_FORBIDDEN）：重新確認帳號', async () => {
    let calls = 0;
    const h = harness({
      access: { 'uid-a': () => { calls += 1; return calls === 1 ? { kind: AccessKind.NEEDS_BOOTSTRAP } : { kind: AccessKind.NOT_ACTIVATED, reason: 'revoked' }; } },
      submitPlan: [{ status: SubmitStatus.FORBIDDEN, code: 'permission-denied' }],
    });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.NOT_ACTIVATED);
    assert.equal(h.session.getState().operations.length, 1); // 結果保留顯示
  });
});

describe('REV-027 舊操作的執行邊界', () => {
  it('換帳號後保存的舊操作參照：send／query 都不會進入資料層', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] });
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    const old = h.session.getState().operations[0].op;
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user?.uid === 'uid-b');
    const before = h.io().length;
    await old.query();
    await old.send();
    assert.equal(h.io().length, before, h.io().join(','));
  });

  it('同帳號重新登入：恢復的操作重新綁定到新的工作階段（使用新的實例）', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] });
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    await h.session.reauth();
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    const op = h.session.heldOperationsForTest?.()[0] ?? null;
    h.emit(A);
    await until(() => h.session.getState().operations.length === 1 && h.log.includes('createDb2'));
    const e = h.session.getState().operations[0];
    if (op) assert.equal(e.op, op);
    await e.op.query();
    assert.ok(h.io().includes('query:2:uid-a'), h.io().join(','));
  });

  it('被動結束後（登入頁）：保留的操作不能送出或查詢', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] });
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    const op = h.session.getState().operations[0].op;
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    const before = h.io().length;
    await op.query();
    await op.send();
    assert.equal(h.io().length, before);
  });
});

describe('REV-029 A4 失敗復原', () => {
  it('建立個人空間 FORBIDDEN 後關閉結果：不會停在「正在建立」且沒有任何操作的畫面', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ status: SubmitStatus.FORBIDDEN, code: 'permission-denied' }] });
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.FORBIDDEN);
    await until(() => h.session.getState().phase !== Phase.CHECKING);
    const id = h.session.getState().operations[0].id;
    assert.equal(h.session.dismissOperation(id), true);
    await until(() => h.session.getState().phase !== Phase.CHECKING);
    const st = h.session.getState();
    assert.ok(!(st.phase === Phase.BOOTSTRAP && st.operations.length === 0 && !st.bootstrap?.blocked), JSON.stringify({ phase: st.phase, bootstrap: st.bootstrap }));
    assert.equal(h.io().length, 1); // 沒有自動再送出新的操作
  });

  it('離線時不自動送出建立個人空間；恢復連線後才送出', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } } });
    h.session.setOnline?.(false);
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.BOOTSTRAP);
    await tick();
    assert.equal(h.io().length, 0);
    h.session.setOnline(true);
    await until(() => h.io().length === 1);
  });

  it('結果不明（UNKNOWN）：重新確認帳號也不建立新的 operationId', async () => {
    const h = harness({ access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } }, submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }] });
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    const id = h.session.getState().operations[0].id;
    h.session.retryCheck();
    await until(() => h.session.getState().phase === Phase.BOOTSTRAP);
    assert.deepEqual(h.session.getState().operations.map((e) => e.id), [id]);
    assert.equal(h.io().length, 1);
  });
});
