// 登入工作階段（M3；SPEC §4.1 A1–A4、§4.2、§4.3 第 5、6 點；HANDOFF §4.1 REV-013-R3 Gate）。
// 不直接依賴 Firebase SDK：登入平台（platform）與資料層（data）由呼叫者注入，方便以 node:test 測試。
//
// 生命週期（REV-013-R3）：
//   - 登出（使用者按「登出」）：等進行中的送出結束 → 有結果尚未確認的操作時先請使用者確認 →
//     捨棄全部操作並**退役**（resetAttemptRegistry；之後送出舊 operationId 一律 OPERATION_RETIRED）→
//     結束 Firestore 實例（記憶體快取與進行中的請求一起結束）→ 清空畫面資料 → 回到登入頁。
//   - 重新登入（「目前無法存取」時的「重新登入」）與工作階段被動結束（例如其他分頁登出、登入失效）：
//     **保留**結果尚未確認的操作（不呼叫 resetAttemptRegistry，提交歷史留在資料層），其他資料清空。
//     之後以**同一個帳號**登入＝恢復這些操作，可以查詢或重送同一操作（SPEC §4.3 第 6 點）；
//     以其他帳號登入＝先捨棄並退役，再開始新的工作階段（SPEC §4.2 第 5 點）。
//   - 偵測到帳號改變（另一個分頁以其他帳號登入）：同「換帳號」，捨棄並退役。
//   - 退役一定在所有進行中的送出結束之後（resetAttemptRegistry 在有操作執行中時會拒絕）。
import { OperationPhase, createOperation } from '../data/operation.js';
import { SubmitStatus } from '../data/errors.js';
import { AccessKind, ReadError, ReadFailure } from '../data/account.js';

export const Phase = Object.freeze({
  STARTING: 'starting', // 等待 Firebase Auth 回報既有登入
  SIGNED_OUT: 'signed-out', // A1
  SIGNING_IN: 'signing-in', // A1：登入中
  CHECKING: 'checking', // 確認帳號中
  CHECK_FAILED: 'check-failed', // 確認帳號時讀取失敗（離線、額度用完）：可重試
  NOT_ACTIVATED: 'not-activated', // A3
  DISABLED: 'disabled', // 帳號已停用
  BOOTSTRAP: 'bootstrap', // A4：建立個人空間
  READY: 'ready',
});

export const Notice = Object.freeze({
  SIGNED_OUT: 'signed-out', // 已登出
  REAUTH: 'reauth', // 請以同一個帳號重新登入，以查詢先前的操作
  SESSION_ENDED: 'session-ended', // 登入已結束（其他分頁登出或登入失效）
  ACCOUNT_SWITCHED: 'account-switched', // 換帳號：先前帳號的資料與操作已清除
  PERMISSION_CHANGED: 'permission-changed', // SPEC §4.2 第 4 點
});

const UNRESOLVED = new Set([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN]);
const needsAttention = (op) => UNRESOLVED.has(op.getState().status) || op.getState().status === SubmitStatus.MISMATCH;
const isSending = (op) => op.getState().phase !== OperationPhase.READY;

/** 等操作的送出或查詢結束（不會觸發新的送出） */
export function waitSettled(op) {
  if (!isSending(op)) return Promise.resolve(op.getState());
  return new Promise((resolve) => {
    const off = op.subscribe((s) => {
      if (s.phase === OperationPhase.READY) { off(); resolve(s); }
    });
  });
}

const userInfo = (u) => ({
  uid: u.uid,
  email: u.email ?? null,
  displayName: u.displayName ?? null,
  emailVerified: !!u.emailVerified,
  providerIds: (u.providerData ?? []).map((p) => p.providerId),
});

/**
 * @param {{
 *   platform: { onAuthStateChanged: (cb) => () => void, signInWithGoogle: (o: {rememberDevice: boolean}) => Promise<unknown>,
 *               signOut: () => Promise<void>, createDb: () => object, terminateDb: (db) => Promise<void> },
 *   data: { checkAccess, submitCommand, queryReceipt, resetAttemptRegistry, bootstrapCommand: (user) => object },
 *   faults?: { hooks: (kind: string) => object } | null,
 * }} deps
 */
export function createSession({ platform, data, faults = null }) {
  const hooksFor = (kind) => (faults ? faults.hooks(kind) : {});
  const listeners = new Set();
  let state = {
    phase: Phase.STARTING,
    user: null,
    workspaceId: null,
    principal: null,
    access: null,
    signInError: null,
    checkError: null,
    notice: null,
    justActivated: false,
    quota: false,
    loggingOut: false, // 登出中（等進行中的送出結束）：畫面維持原狀
    operations: [], // [{ id, kind, label, op }]：目前帳號的操作（含恢復的）
  };
  let db = null;
  let epoch = 0; // 每個工作階段遞增；舊工作階段的非同步結果一律丟棄
  let held = null; // { uid, email, operations }：等待同一個帳號重新登入的操作
  let expectingSignOut = false;
  let checkSeq = 0; // 同一個工作階段中重疊的帳號確認：只採用最後一次
  let queue = Promise.resolve();
  const opWatchers = new Map(); // op → unsubscribe

  const emit = () => {
    for (const fn of [...listeners]) {
      try { fn(state); } catch { /* listener 錯誤不影響工作階段 */ }
    }
  };
  const set = (patch) => { state = { ...state, ...patch }; emit(); };
  // 依序處理登入事件、登出、重新登入，避免交錯
  const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

  // ───────────── 操作 ─────────────
  function watch(entry) {
    const off = entry.op.subscribe((s) => {
      if (s.quota) set({ quota: true });
      else emit();
      if (entry.kind === 'bootstrap' && s.phase === OperationPhase.READY && s.status === SubmitStatus.COMPLETED && entry.epoch === epoch) {
        // 完成後重新讀取（SPEC §4.3：依重新讀取的實際結果顯示）
        if (entry.epoch === epoch) void runCheck({ justActivated: true });
      }
    });
    opWatchers.set(entry.op, off);
  }
  function unwatchAll(list) {
    for (const e of list) { opWatchers.get(e.op)?.(); opWatchers.delete(e.op); }
  }

  function newOperation(kind, label, cmd) {
    const op = createOperation(cmd, {
      submit: (c, opts) => {
        if (!db) return Promise.reject(Object.assign(new Error('沒有登入工作階段'), { code: 'unavailable' }));
        return data.submitCommand(db, c, { ...opts, hooks: hooksFor('submit') });
      },
      query: (c) => {
        if (!db) return Promise.reject(Object.assign(new Error('沒有登入工作階段'), { code: 'unavailable' }));
        return data.queryReceipt(db, c, { hooks: hooksFor('query') });
      },
    });
    const entry = { id: cmd.operationId, kind, label, op, epoch };
    set({ operations: [...state.operations, entry] });
    watch(entry);
    return entry;
  }

  async function settleAll(list) {
    for (const e of list) await waitSettled(e.op);
  }

  /** 退役：所有進行中的送出都已結束之後才呼叫（REV-013-R3） */
  async function retire(list) {
    await settleAll(list);
    for (let i = 0; ; i++) {
      try { data.resetAttemptRegistry(); return; } catch (err) {
        if (i >= 50) throw err;
        await new Promise((r) => setTimeout(r, 20));
      }
    }
  }

  // ───────────── 工作階段 ─────────────
  /**
   * 結束目前的工作階段。
   * @param {{ keep: boolean, notice: string|null }} o keep：保留結果尚未確認的操作，等同一個帳號重新登入
   */
  async function endSession({ keep, notice }) {
    epoch += 1;
    const ops = state.operations;
    const user = state.user;
    const oldDb = db;
    db = null;
    if (oldDb) {
      try { await platform.terminateDb(oldDb); } catch { /* 已結束 */ }
    }
    await settleAll(ops);
    unwatchAll(ops);
    if (keep && user) {
      const kept = ops.filter((e) => needsAttention(e.op));
      held = kept.length ? { uid: user.uid, email: user.email, operations: kept } : null;
      if (!kept.length) await retire(ops);
    } else {
      const all = [...ops, ...(held ? held.operations : [])];
      held = null;
      await retire(all);
    }
    state = {
      ...state,
      phase: Phase.SIGNED_OUT,
      user: null,
      workspaceId: null,
      principal: null,
      access: null,
      checkError: null,
      justActivated: false,
      quota: false,
      loggingOut: false,
      operations: [],
      notice: notice ? { type: notice, email: user?.email ?? null } : null,
    };
    emit();
  }

  async function startSession(u) {
    const info = userInfo(u);
    let operations = [];
    let notice = null;
    if (held) {
      if (held.uid === info.uid) {
        operations = held.operations;
      } else {
        // 換帳號：保留給前一個帳號的操作一律捨棄並退役（SPEC §4.2 第 5 點）
        const old = held.operations;
        held = null;
        await retire(old);
        notice = { type: Notice.ACCOUNT_SWITCHED, email: null };
      }
      held = null;
    }
    epoch += 1;
    db = platform.createDb();
    // 恢復的操作：同一個帳號重新登入後可以查詢結果（SPEC §4.3 第 6 點）
    for (const e of operations) { e.epoch = epoch; e.restored = true; }
    state = { ...state, user: info, signInError: null, notice, operations };
    for (const e of operations) watch(e);
    // 不在登入事件的佇列中等待讀取：讀取很慢時，之後的登出或換帳號不能被擋住（以 epoch 丟棄舊結果）
    void runCheck({ justActivated: false });
  }

  async function runCheck({ justActivated }) {
    const my = epoch;
    const seq = ++checkSeq;
    const stale = () => my !== epoch || seq !== checkSeq;
    if (!state.user || !db) return;
    set({ phase: Phase.CHECKING, checkError: null });
    let access;
    try {
      access = await data.checkAccess(db, state.user, { hooks: hooksFor('read') });
    } catch (err) {
      if (stale()) return;
      const e = err instanceof ReadError ? err : new ReadError(err);
      set({ phase: Phase.CHECK_FAILED, checkError: { failure: e.failure, code: e.code }, quota: state.quota || e.failure === ReadFailure.QUOTA });
      return;
    }
    if (stale()) return;
    if (access.kind === AccessKind.NOT_ACTIVATED) return set({ phase: Phase.NOT_ACTIVATED, access, quota: false });
    if (access.kind === AccessKind.DISABLED) return set({ phase: Phase.DISABLED, access, quota: false });
    if (access.kind === AccessKind.NEEDS_BOOTSTRAP) {
      set({ phase: Phase.BOOTSTRAP, access, quota: false });
      // 已有（恢復的）建立個人空間操作：沿用，不產生新的 operationId（SPEC §4.3 第 4 點）
      if (!state.operations.some((e) => e.kind === 'bootstrap')) {
        const entry = newOperation('bootstrap', '建立個人空間', data.bootstrapCommand(state.user));
        entry.op.send();
      }
      return;
    }
    set({
      phase: Phase.READY,
      access,
      workspaceId: access.workspaceId,
      principal: access.principal,
      justActivated,
      quota: false,
    });
  }

  async function onAuth(u) {
    if (!u) {
      if (expectingSignOut) { expectingSignOut = false; return; }
      if (state.user) {
        // 被動結束（其他分頁登出、登入失效）：保留結果尚未確認的操作
        await endSession({ keep: true, notice: Notice.SESSION_ENDED });
      } else if (state.phase === Phase.STARTING || state.phase === Phase.SIGNING_IN) {
        set({ phase: Phase.SIGNED_OUT });
      }
      return;
    }
    if (state.user && state.user.uid === u.uid) return;
    if (state.user) {
      // 偵測到帳號改變：前一個帳號的資料與操作全部清除並退役
      await endSession({ keep: false, notice: null });
    }
    await startSession(u);
  }

  const unsubscribeAuth = platform.onAuthStateChanged((u) => serial(() => onAuth(u)));

  return {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** 目前工作階段的 Firestore 實例與測試注入（頁面讀取用）；工作階段結束後讀取結果一律丟棄 */
    context() { return { db, epoch, hooks: hooksFor('read') }; },
    isCurrent: (e) => e === epoch && !!db,
    hooksFor,

    async signIn({ rememberDevice = false } = {}) {
      if (state.phase !== Phase.SIGNED_OUT) return;
      set({ phase: Phase.SIGNING_IN, signInError: null });
      try {
        await platform.signInWithGoogle({ rememberDevice });
      } catch (err) {
        const code = typeof err?.code === 'string' ? err.code : 'unknown';
        await serial(async () => {
          if (state.phase === Phase.SIGNING_IN) set({ phase: Phase.SIGNED_OUT, signInError: { code } });
        });
      }
    },

    retryCheck: () => { void runCheck({ justActivated: false }); },

    /** 讀取時發現權限已變更（SPEC §4.2 第 4 點）：提示並重新確認帳號 */
    permissionChanged: () => {
      if (!state.user || state.phase === Phase.CHECKING) return;
      set({ notice: { type: Notice.PERMISSION_CHANGED, email: state.user.email } });
      void runCheck({ justActivated: false });
    },

    reportQuota: () => set({ quota: true }),
    clearQuota: () => { if (state.quota) set({ quota: false }); },

    /** 有進行中或結果尚未確認的操作（beforeunload 提醒用；SPEC §4.3 第 5 點） */
    hasPendingWork: () => [...state.operations, ...(held ? held.operations : [])].some((e) => isSending(e.op) || needsAttention(e.op)),

    /** 清除已結束的操作結果（結果尚未確認、送出中與 MISMATCH 不能清除） */
    dismissOperation(id) {
      const e = state.operations.find((x) => x.id === id);
      if (!e || isSending(e.op) || needsAttention(e.op)) return false;
      unwatchAll([e]);
      set({ operations: state.operations.filter((x) => x !== e) });
      return true;
    },

    /**
     * 登出（SPEC §4.2 第 5 點）。先等進行中的送出結束；有結果尚未確認的操作時呼叫 confirm()，
     * 回傳 false 就取消登出。
     * @param {{ confirm?: (n: number) => Promise<boolean> | boolean }} [o]
     * @returns {Promise<boolean>} 是否已登出
     */
    logout({ confirm = () => true } = {}) {
      return serial(async () => {
        if (!state.user) return false;
        set({ loggingOut: true });
        await settleAll(state.operations);
        const n = state.operations.filter((e) => needsAttention(e.op)).length;
        if (n > 0 && !(await confirm(n))) { set({ loggingOut: false }); return false; }
        expectingSignOut = true;
        await endSession({ keep: false, notice: Notice.SIGNED_OUT });
        try { await platform.signOut(); } catch { /* 已登出 */ }
        return true;
      });
    },

    /** 重新登入（「目前無法存取」）：保留結果尚未確認的操作，等同一個帳號登入後查詢 */
    reauth() {
      return serial(async () => {
        if (!state.user) return;
        expectingSignOut = true;
        await endSession({ keep: true, notice: Notice.REAUTH });
        try { await platform.signOut(); } catch { /* 已登出 */ }
      });
    },

    /** 等待登入時保留的操作數（登入頁提示用） */
    heldFor: () => (held ? { email: held.email, count: held.operations.length } : null),

    /** 測試與除錯：目前工作階段的記憶體狀態（不含 SDK 物件） */
    snapshot() {
      return JSON.parse(JSON.stringify({
        ...state,
        operations: state.operations.map((e) => ({ id: e.id, kind: e.kind, label: e.label, command: e.op.command, state: e.op.getState() })),
        held: held ? { uid: held.uid, email: held.email, operations: held.operations.map((e) => ({ id: e.id, command: e.op.command })) } : null,
      }));
    },

    dispose() { unsubscribeAuth?.(); },
  };
}
