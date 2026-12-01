// M3 登入工作階段（web/src/app/session.js）：HANDOFF §4.1 REV-013-R3 Gate 與 SPEC §4.2、§4.3 第 6 點。
// 以假的登入平台與資料層測試生命週期；操作狀態機使用真正的 operation.js。
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Notice, Phase, createSession } from '../../web/src/app/session.js';
import { AccessKind, ReadError } from '../../web/src/data/account.js';
import { SubmitStatus } from '../../web/src/data/errors.js';
import { bootstrapCommand } from '../../web/src/app/bootstrap-command.js';

const A = { uid: 'uid-a', email: 'a@example.test', displayName: 'A 老師', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const B = { uid: 'uid-b', email: 'b@example.test', displayName: 'B 老師', emailVerified: true, providerData: [{ providerId: 'google.com' }] };
const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(fn, ms = 1000) {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('等待逾時');
    await tick();
  }
}

function harness({ access = {}, submitPlan = [] } = {}) {
  const log = [];
  let authCb = null;
  let dbs = 0;
  let inFlight = 0;
  const plan = [...submitPlan];
  const platform = {
    onAuthStateChanged(cb) { authCb = cb; return () => {}; },
    async signInWithGoogle() { log.push('signIn'); },
    async signOut() { log.push('signOut'); queueMicrotask(() => authCb(null)); },
    createDb() { dbs += 1; log.push(`createDb${dbs}`); return { id: dbs }; },
    async terminateDb(db) { log.push(`terminate${db.id}`); },
  };
  const data = {
    async checkAccess(_db, user) {
      const a = access[user.uid];
      if (typeof a === 'function') return a();
      return a ?? { kind: AccessKind.READY, workspaceId: `ws_${user.uid}`, principal: { displayName: user.displayName, email: user.email, homeWorkspaceId: `ws_${user.uid}` } };
    },
    async submitCommand(_db, cmd) {
      inFlight += 1;
      log.push(`submit:${cmd.operationId.slice(0, 4)}`);
      try {
        const step = plan.shift() ?? { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } };
        if (step.gate) await step.gate;
        return step.result ?? step;
      } finally { inFlight -= 1; }
    },
    async queryReceipt(_db, cmd) { log.push(`query:${cmd.operationId.slice(0, 4)}`); return { status: SubmitStatus.COMPLETED, receipt: { currentVersion: 1 } }; },
    resetAttemptRegistry() {
      if (inFlight > 0) throw new Error('有操作執行中，不能清除嘗試紀錄');
      log.push('retire');
    },
    bootstrapCommand,
  };
  const session = createSession({ platform, data });
  return { session, log, emit: (u) => authCb(u) };
}

describe('M3 工作階段：登入與帳號確認', () => {
  it('登入平台丟出錯誤：回到登入頁並保留錯誤碼，可以再登入', async () => {
    const err = Object.assign(new Error('x'), { code: 'auth/popup-closed-by-user' });
    const s2 = createSession({
      platform: { onAuthStateChanged: (cb) => { cb(null); return () => {}; }, signInWithGoogle: async () => { throw err; }, signOut: async () => {}, createDb: () => ({}), terminateDb: async () => {} },
      data: {},
    });
    await until(() => s2.getState().phase === Phase.SIGNED_OUT);
    await s2.signIn({ rememberDevice: false });
    assert.equal(s2.getState().phase, Phase.SIGNED_OUT);
    assert.deepEqual(s2.getState().signInError, { code: 'auth/popup-closed-by-user' });
    await s2.signIn({ rememberDevice: true }); // 可以重試
    assert.equal(s2.getState().signInError.code, 'auth/popup-closed-by-user');
  });

  it('不在白名單：A3；帳號停用：停用畫面；讀取失敗：可重試（額度用完標示 quota）', async () => {
    const h = harness({
      access: {
        'uid-a': { kind: AccessKind.NOT_ACTIVATED, reason: 'not-listed' },
        'uid-b': () => { throw new ReadError({ code: 'resource-exhausted' }); },
      },
    });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.NOT_ACTIVATED);
    const h2 = harness({ access: { 'uid-b': () => { throw new ReadError({ code: 'resource-exhausted' }); } } });
    h2.emit(B);
    await until(() => h2.session.getState().phase === Phase.CHECK_FAILED);
    assert.equal(h2.session.getState().quota, true);
    assert.equal(h2.session.getState().checkError.failure, 'quota');
    const h3 = harness({ access: { 'uid-a': { kind: AccessKind.DISABLED } } });
    h3.emit(A);
    await until(() => h3.session.getState().phase === Phase.DISABLED);
  });

  it('第一次登入：自動送出一個建立個人空間的操作；完成後重新讀取 → 已開通', async () => {
    let bootstrapped = false;
    const h = harness({
      access: {
        'uid-a': () => (bootstrapped
          ? { kind: AccessKind.READY, workspaceId: 'ws_uid-a', principal: { displayName: 'A 老師', email: A.email, homeWorkspaceId: 'ws_uid-a' } }
          : { kind: AccessKind.NEEDS_BOOTSTRAP }),
      },
      submitPlan: [{ get status() { bootstrapped = true; return SubmitStatus.COMPLETED; }, receipt: { currentVersion: 1 } }],
    });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    const st = h.session.getState();
    assert.equal(st.justActivated, true);
    assert.equal(st.operations.length, 1);
    assert.equal(st.operations[0].kind, 'bootstrap');
    assert.equal(st.operations[0].op.command.commandType, 'workspace.bootstrap');
    assert.equal(st.operations[0].op.command.intent.displayName, 'A 老師');
    assert.equal(h.log.filter((x) => x.startsWith('submit:')).length, 1);
  });
});

describe('REV-013-R3 Gate：同帳號重新登入保留、換帳號清除並退役', () => {
  // 第一次登入的建立個人空間操作結果不明（例如回應遺失），之後重送被拒 → 目前無法存取
  function unresolvedBootstrap() {
    return harness({
      access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP }, 'uid-b': undefined },
      submitPlan: [{ status: SubmitStatus.UNKNOWN, code: 'unavailable' }],
    });
  }

  it('同帳號重新登入：保留結果尚未確認的操作與提交歷史（不呼叫 resetAttemptRegistry），之後可以查詢', async () => {
    const h = unresolvedBootstrap();
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    const opId = h.session.getState().operations[0].id;
    await h.session.reauth();
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.session.getState().notice.type, Notice.REAUTH);
    assert.equal(h.session.getState().operations.length, 0); // 畫面不顯示
    assert.deepEqual(h.session.heldFor(), { email: 'a•••@example.test', count: 1 }); // REV-032：遮蔽 email
    assert.ok(!h.log.includes('retire'));
    assert.ok(h.log.includes('terminate1')); // Firestore 實例結束
    h.emit(A);
    await until(() => h.session.getState().operations.length === 1);
    const e = h.session.getState().operations[0];
    assert.equal(e.id, opId); // 同一個 operationId，沒有建立新操作
    assert.equal(e.restored, true);
    assert.equal(h.log.filter((x) => x.startsWith('submit:')).length, 1);
    assert.ok(!h.log.includes('retire'));
    await e.op.query();
    assert.equal(e.op.getState().status, SubmitStatus.COMPLETED);
    assert.ok(h.log.includes(`query:${opId.slice(0, 4)}`));
  });

  it('重新登入時改用其他帳號：保留的操作全部捨棄並退役，畫面與記憶體沒有前一個帳號的資料', async () => {
    const h = unresolvedBootstrap();
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    await h.session.reauth();
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY);
    assert.equal(h.log.filter((x) => x === 'retire').length, 1);
    assert.equal(h.session.heldFor(), null);
    assert.equal(h.session.getState().notice.type, Notice.ACCOUNT_SWITCHED);
    const snap = JSON.stringify(h.session.snapshot());
    assert.ok(!snap.includes('a@example.test'), snap);
    assert.ok(!snap.includes('A 老師'), snap);
    assert.ok(!snap.includes('uid-a'), snap);
  });

  it('使用者按登出且有結果尚未確認的操作：先確認；取消則不登出，確認後捨棄並退役', async () => {
    const h = unresolvedBootstrap();
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    let asked = 0;
    assert.equal(await h.session.logout({ confirm: (n) => { asked = n; return false; } }), false);
    assert.equal(asked, 1);
    assert.equal(h.session.getState().phase, Phase.BOOTSTRAP);
    assert.equal(h.session.getState().loggingOut, false);
    assert.ok(!h.log.includes('retire'));
    assert.equal(await h.session.logout({ confirm: () => true }), true);
    await until(() => h.log.includes('signOut'));
    assert.equal(h.session.getState().phase, Phase.SIGNED_OUT);
    assert.equal(h.session.getState().notice.type, Notice.SIGNED_OUT);
    assert.equal(h.session.heldFor(), null);
    assert.ok(h.log.indexOf('retire') < h.log.indexOf('signOut'));
    // 之後同一個帳號登入：沒有保留的操作，也不會重送舊操作
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.BOOTSTRAP && h.session.getState().operations.length === 1);
    assert.equal(h.log.filter((x) => x.startsWith('submit:')).length, 2);
  });

  it('送出中按登出：等送出結束才退役（resetAttemptRegistry 不會在執行中被呼叫）', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const h = harness({
      access: { 'uid-a': { kind: AccessKind.NEEDS_BOOTSTRAP } },
      submitPlan: [{ gate, result: { status: SubmitStatus.UNKNOWN, code: 'unavailable' } }],
    });
    h.emit(A);
    await until(() => h.log.some((x) => x.startsWith('submit:')));
    let confirmed = 0;
    const p = h.session.logout({ confirm: () => { confirmed += 1; return true; } });
    await tick();
    assert.equal(h.session.getState().loggingOut, true);
    assert.equal(h.session.getState().phase, Phase.BOOTSTRAP); // 畫面維持原狀
    assert.ok(!h.log.includes('retire'));
    release();
    assert.equal(await p, true);
    assert.equal(confirmed, 1); // 送出結束後結果尚未確認 → 仍請使用者確認
    assert.ok(h.log.includes('retire'));
  });

  it('偵測到帳號改變（另一個分頁以其他帳號登入）：前一個帳號的操作捨棄並退役', async () => {
    const h = unresolvedBootstrap();
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user.uid === 'uid-b');
    assert.equal(h.log.filter((x) => x === 'retire').length, 1);
    assert.equal(h.session.getState().operations.length, 0);
    assert.ok(!JSON.stringify(h.session.snapshot()).includes('uid-a'));
  });

  it('登入被動結束（其他分頁登出、登入失效）：保留結果尚未確認的操作，等同一個帳號重新登入', async () => {
    const h = unresolvedBootstrap();
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    h.emit(null);
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.session.getState().notice.type, Notice.SESSION_ENDED);
    assert.deepEqual(h.session.heldFor(), { email: 'a•••@example.test', count: 1 }); // REV-032：遮蔽 email
    assert.ok(!h.log.includes('retire'));
  });

  it('沒有未確認的操作時重新登入：不保留任何東西（直接退役）', async () => {
    const h = harness();
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.READY);
    await h.session.reauth();
    await until(() => h.session.getState().phase === Phase.SIGNED_OUT);
    assert.equal(h.session.heldFor(), null);
    assert.ok(h.log.includes('retire'));
  });

  it('工作階段結束後，舊工作階段的帳號確認結果被丟棄', async () => {
    let resolve;
    const slow = new Promise((r) => { resolve = r; });
    const h = harness({ access: { 'uid-a': () => slow } });
    h.emit(A);
    await until(() => h.session.getState().phase === Phase.CHECKING);
    h.emit(B);
    await until(() => h.session.getState().phase === Phase.READY && h.session.getState().user.uid === 'uid-b');
    resolve({ kind: AccessKind.NOT_ACTIVATED });
    await tick();
    assert.equal(h.session.getState().phase, Phase.READY);
    assert.equal(h.session.getState().user.uid, 'uid-b');
  });

  it('已結束的結果可以關閉；結果尚未確認的操作不能關閉', async () => {
    const h = unresolvedBootstrap();
    h.emit(A);
    await until(() => h.session.getState().operations[0]?.op.getState().status === SubmitStatus.UNKNOWN);
    const id = h.session.getState().operations[0].id;
    assert.equal(h.session.dismissOperation(id), false);
    assert.equal(h.session.hasPendingWork(), true);
    await h.session.getState().operations[0].op.query();
    assert.equal(h.session.dismissOperation(id), true);
    assert.equal(h.session.hasPendingWork(), false);
  });
});

describe('建立個人空間的命令', () => {
  it('名稱取自 Google 帳號；沒有時用 email 的帳號部分；最多 100 字', () => {
    assert.equal(bootstrapCommand({ uid: 'u', email: 'x.y@example.test', displayName: '  王老師 ' }).intent.displayName, '王老師');
    assert.equal(bootstrapCommand({ uid: 'u', email: 'x.y@example.test', displayName: null }).intent.displayName, 'x.y');
    assert.equal(bootstrapCommand({ uid: 'u', email: 'x@example.test', displayName: 'a'.repeat(150) }).intent.displayName.length, 100);
    const c = bootstrapCommand({ uid: 'u', email: 'x@example.test', displayName: 'x' });
    assert.equal(c.workspaceId, 'ws_u');
    assert.equal(c.actor.email, 'x@example.test');
  });
});
