// 登入工作階段（M3；SPEC §4.1 A1–A4、§4.2、§4.3 第 5、6 點；HANDOFF §4.1 REV-013-R3 Gate）。
// 不直接依賴 Firebase SDK：登入平台（platform）與資料層（data）由呼叫者注入，方便以 node:test 測試。
//
// 兩個階段分開（PR #6 審查 REV-022、REV-023）：
//   1. **立即隔離**（同步）：Auth 回報帳號改變、被動結束、或使用者確認登出的那一刻，
//      epoch 失效、目前的工作階段與 Firestore 實例不再提供給頁面、操作不能再做 I/O，
//      公開狀態（畫面依據）清空成「轉換中」。不等 terminate、交易、退役或確認視窗。
//   2. **安全收尾**（非同步，依序，同一個收尾鎖）：等前一個工作階段所有進行中的送出／查詢自然結束（不以逾時或 terminate
//      推論未提交）→ terminate 舊實例（失敗時保持遮蔽、等「再試一次」或重新整理，不啟用下一個帳號）→
//      依情況退役（resetAttemptRegistry）或保留給同一個帳號。換帳號時捨棄保留的操作也在同一個收尾鎖中。
//      收尾完成後才啟用下一個帳號。收尾一直無法完成時標示 stuck，畫面提示重新整理頁面
//      （重新整理會清除記憶體中的全部操作；先前的送出結果無法自動確認，SPEC §4.3 第 5 點）。
//
// 生命週期（REV-013-R3）：
//   - 登出：先等送出結束 → 有結果尚未確認的操作時先確認 → 隔離 → 收尾（退役）→ Auth 登出成功才顯示「已登出」
//     （REV-024：登出失敗＝SIGN_OUT_FAILED，資料已清空，可以再試一次；登出完成前不能開始新的登入）。
//   - 重新登入（「目前無法存取」）與被動結束：保留結果尚未確認的操作，不退役；同一個帳號登入＝重新綁定並恢復。
//   - 換帳號（之後以其他帳號登入、或另一個分頁以其他帳號登入）：捨棄並退役。
//   - 每個操作綁定所屬帳號（uid）與工作階段（epoch）；不屬於目前工作階段的操作一律不做 I/O（REV-027）。
import { OperationPhase, createOperation } from '../data/operation.js';
import { createSequence } from '../data/sequence.js';
import { SubmitStatus } from '../data/errors.js';
import { AccessKind, ReadError, ReadFailure } from '../data/account.js';

export const Phase = Object.freeze({
  STARTING: 'starting', // 等待 Firebase Auth 回報既有登入
  SIGNED_OUT: 'signed-out', // A1
  SIGNING_IN: 'signing-in', // A1：登入中
  TRANSITION: 'transition', // 前一個工作階段已隔離、正在安全收尾（換帳號、登出、被動結束）
  SIGN_OUT_FAILED: 'sign-out-failed', // 資料已清空，但 Auth 登出沒有成功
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

/** 轉換的種類 */
export const Transition = Object.freeze({
  SWITCH: 'switch',
  SIGN_OUT: 'sign-out',
  REAUTH: 'reauth',
  SESSION_ENDED: 'session-ended',
});

/** 送出被 Rules 拒絕：重新確認帳號（SPEC §4.2 第 4 點） */
const DENIED = new Set([SubmitStatus.FORBIDDEN, SubmitStatus.UNKNOWN_FORBIDDEN]);
// 送出前的讀取被拒（步驟尚未送出；PR #15 REV-047）：與送出被拒一樣重新確認自己的帳號
const PERMISSION_CODES = new Set(['permission-denied', 'unauthenticated']);
const deniedStep = (x) => DENIED.has(x.status) || (x.status === 'not_sent' && PERMISSION_CODES.has(x.code));
const UNRESOLVED = new Set([SubmitStatus.UNKNOWN, SubmitStatus.UNKNOWN_FORBIDDEN]);
/** 建立個人空間確定沒有寫入的結果：可以讓使用者建立新的操作再試一次 */
const DEFINITELY_NOT_WRITTEN = new Set([SubmitStatus.FORBIDDEN, SubmitStatus.CONFLICT, SubmitStatus.ERROR]);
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

/** 給下一位使用者看的提示不揭露完整 email（REV-032）：t•••@example.test */
export function maskEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const [name, domain] = email.split('@');
  return `${name.slice(0, 1)}•••@${domain}`;
}

/**
 * 序列（多格課表、多筆日曆等）的整體狀態，與單一操作使用相同的狀態值（M4；HANDOFF §4.1 REV-012、REV-013-R3）。
 * 優先順序（PR #12 REV-036-R2-A）：
 *   MISMATCH（網站錯誤，不重試）＞ UNKNOWN_FORBIDDEN（尚未確認且目前無法存取）＞ UNKNOWN（有尚未確認、尚未送出的步驟）
 *   ＞ FORBIDDEN（未獲允許）＞ ERROR（無法送出，網站錯誤）＞ CONFLICT（版本衝突）＞ COMPLETED（全部步驟都完成）。
 * 整體狀態只決定標題與色調；各步驟的真實結果另外逐步顯示。只有全部步驟都完成才是 COMPLETED。
 */
export function sequenceStatus(snap) {
  if (snap.steps.some((x) => x.status === SubmitStatus.MISMATCH)) return SubmitStatus.MISMATCH;
  // 尚未確認且目前無法存取（REV-036）：需要以同一個帳號重新登入；仍算未解決
  if (snap.steps.some((x) => x.status === SubmitStatus.UNKNOWN_FORBIDDEN)) return SubmitStatus.UNKNOWN_FORBIDDEN;
  if (snap.unresolved > 0 || snap.pending > 0 || snap.notSent > 0) return SubmitStatus.UNKNOWN;
  if (snap.steps.some((x) => x.status === SubmitStatus.FORBIDDEN)) return SubmitStatus.FORBIDDEN;
  if (snap.steps.some((x) => x.status === SubmitStatus.ERROR)) return SubmitStatus.ERROR;
  if (snap.steps.some((x) => x.status === SubmitStatus.CONFLICT)) return SubmitStatus.CONFLICT;
  // 使用者結束了這個序列（REV-046）：其餘步驟沒有送出；不是完成，也不再需要處理
  if (snap.steps.some((x) => x.status === 'cancelled')) return 'cancelled';
  if (snap.steps.every((x) => x.status === SubmitStatus.COMPLETED)) return SubmitStatus.COMPLETED;
  return SubmitStatus.UNKNOWN; // 不認得的步驟狀態：不當成完成
}

const sessionClosed = () => Promise.reject(Object.assign(new Error('操作不屬於目前的登入工作階段'), { code: 'SESSION_CLOSED' }));

/**
 * @param {{
 *   platform: { onAuthStateChanged: (cb) => () => void, currentUser?: () => object|null,
 *               signInWithGoogle: (o: {rememberDevice: boolean}) => Promise<unknown>,
 *               signOut: () => Promise<void>, createDb: () => object, terminateDb: (db) => Promise<void> },
 *   data: { checkAccess, submitCommand, queryReceipt, resetAttemptRegistry, bootstrapCommand: (user) => object },
 *   faults?: { hooks: (kind: string) => object } | null,
 *   options?: { stuckAfterMs?: number, online?: boolean, afterReload?: boolean },
 * }} deps
 *   afterReload：頁面重新整理前有未確認或進行中的操作（SPEC §4.3 第 5 點）：不自動建立個人空間，由使用者確認
 */
export function createSession({ platform, data, faults = null, options = {} }) {
  const stuckAfterMs = options.stuckAfterMs ?? 10_000;
  const hooksFor = (kind) => (faults ? faults.hooks(kind) : {});
  const listeners = new Set();
  const emptyPublic = {
    user: null,
    workspaceId: null,
    principal: null,
    access: null,
    checkError: null,
    justActivated: false,
    quota: false,
    loggingOut: false,
    bootstrap: null, // { blocked?: string, waiting?: 'offline'|'manual' }
    operations: [],
  };
  let state = { phase: Phase.STARTING, signInError: null, notice: null, transition: null, signOutError: null, ...emptyPublic };
  let online = options.online ?? true;
  let manualBootstrap = !!options.afterReload;

  let current = null; // { epoch, uid, db }：目前的工作階段
  let epoch = 0; // 每次隔離或開始都遞增；舊的非同步結果一律丟棄
  let held = null; // { uid, email, operations }：等待同一個帳號重新登入的操作
  let desired; // Auth 最後回報的帳號（undefined＝尚未回報；null＝沒有登入）
  let signOutPending = false; // 本分頁正在登出（Auth 登出完成前不啟用任何帳號）
  let signOutIntent = null; // { uid, kind, gen }：登出意圖綁定原帳號與轉換世代（REV-024-R2-B）
  let intentGen = 0;
  let retryCleanupNow = null; // terminate 失敗時，等待使用者「再試一次」（REV-023-R2-A）
  const inCleanup = new Set(); // 收尾中的操作：不在公開狀態，但仍算 pending（REV-030-R2）
  let checkSeq = 0;
  const cleanups = []; // 依序執行的安全收尾
  let draining = null;
  const opWatchers = new Map(); // op → unsubscribe
  let seqN = 0;

  const emit = () => {
    for (const fn of [...listeners]) {
      try { fn(state); } catch { /* listener 錯誤不影響工作階段 */ }
    }
  };
  const set = (patch) => { state = { ...state, ...patch }; emit(); };

  // ───────────── 操作 ─────────────
  function watch(entry) {
    const off = entry.op.subscribe((s) => {
      if (!current || entry.epoch !== current.epoch) return; // 不屬於目前工作階段：不影響畫面
      if (s.quota) set({ quota: true });
      else emit();
      if (s.phase !== OperationPhase.READY) return;
      const denied = entry.seq ? s.snapshot.steps.some(deniedStep) : DENIED.has(s.status);
      if (entry.kind === 'bootstrap' && s.status === SubmitStatus.COMPLETED) {
        // 完成後重新讀取（SPEC §4.3：依重新讀取的實際結果顯示）
        void runCheck({ justActivated: true });
      } else if (denied) {
        // 送出被拒：重新確認自己的帳號（SPEC §4.2 第 4 點）；操作與提交歷史保留
        void runCheck({ fromDenial: true });
      }
    });
    opWatchers.set(entry.op, off);
  }
  function unwatch(list) {
    for (const e of list) { opWatchers.get(e.op)?.(); opWatchers.delete(e.op); }
  }

  /** 操作的 I/O 只在它所屬的工作階段中進行（REV-027） */
  const bound = (entry) => current && !entry.closed && entry.uid === current.uid && entry.epoch === current.epoch && current.db;

  function newOperation(kind, label, cmd) {
    const entry = { id: cmd.operationId, kind, label, op: null, uid: current.uid, epoch: current.epoch, closed: false, restored: false };
    entry.op = createOperation(cmd, {
      submit: (c, opts) => (bound(entry) ? data.submitCommand(current.db, c, { ...opts, hooks: hooksFor('submit') }) : sessionClosed()),
      query: (c) => (bound(entry) ? data.queryReceipt(current.db, c, { hooks: hooksFor('query') }) : sessionClosed()),
    });
    set({ operations: [...state.operations, entry] });
    watch(entry);
    return entry;
  }

  /**
   * 序列：每一步的送出與查詢也綁定工作階段（REV-027）；以 adapter 提供與單一操作相同的 getState／subscribe，
   * 隔離、收尾、保留、重新綁定與退役的規則因此一體適用（REV-013-R3：未完成的序列同帳號重新登入時保留並續傳，
   * 換帳號或登出時捨棄）。
   */
  function newSequence(kind, label, steps, { stopOnFailure = false, freeze, abandonable = false } = {}) {
    seqN += 1;
    // abandonable：可以由使用者結束（名冊的保守停止，REV-046）；M4 的序列沒有這個動作
    const entry = { id: `seq-${seqN}`, kind, label, op: null, seq: null, uid: current.uid, epoch: current.epoch, closed: false, restored: false, abandonable: !!abandonable };
    const subs = new Set();
    let running = null;
    const adapter = {
      command: null,
      getState() {
        const snapshot = entry.seq.getState();
        return {
          phase: running ? OperationPhase.SENDING : OperationPhase.READY,
          status: sequenceStatus(snapshot),
          quota: snapshot.steps.some((x) => x.quota),
          snapshot,
        };
      },
      subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    };
    const notify = () => {
      for (const fn of [...subs]) { try { fn(adapter.getState()); } catch { /* 忽略 */ } }
    };
    const io = (fn) => (...args) => (bound(entry) ? fn(...args) : sessionClosed()).finally(notify);
    /**
     * 凍結前的讀取（PR #15 REV-044）：綁定這個序列「目前所屬」的工作階段，而不是頁面開始時的 epoch，也不是全域的 context()。
     * 同一個帳號重新登入恢復（rebind）後以新的 Firestore 實例讀取；換帳號或登出後不開始新的讀取，
     * 讀取開始後才失效的（晚到的結果）一律丟棄，不凍結、不送出。
     * PR #15 REV-044-R2：fn 真正開始前（microtask 之後）再檢查一次；fn 取得 alive()，多段讀取在每一段開始前檢查，
     * 失效後不發出後面的查詢（資料層不依賴全域的工作階段狀態，只呼叫傳入的 alive）。
     */
    const read = (fn) => {
      if (!bound(entry)) return sessionClosed();
      const db = current.db;
      const alive = () => !!bound(entry) && current.db === db;
      return Promise.resolve()
        .then(() => (alive() ? fn(db, hooksFor('read'), alive) : sessionClosed()))
        .then((v) => (alive() ? v : sessionClosed()));
    };
    entry.seq = createSequence(steps, {
      stopOnFailure,
      freeze: freeze ? (step, ctx) => (bound(entry) ? freeze(step, { ...ctx, read }) : sessionClosed()) : undefined,
      submit: io((c, opts) => data.submitCommand(current.db, c, { ...opts, hooks: hooksFor('submit') })),
      query: io((c) => data.queryReceipt(current.db, c, { hooks: hooksFor('query') })),
    });
    entry.op = adapter;
    /** 執行或續傳（只在所屬的工作階段中；執行中再呼叫沿用同一個 promise） */
    entry.run = (opts = {}) => {
      if (running) return running;
      if (!bound(entry)) return Promise.resolve(entry.seq.getState());
      running = entry.seq.run(opts).finally(() => { running = null; notify(); });
      notify();
      return running;
    };
    /** 結束這個序列（REV-046）：只在所屬的工作階段、沒有執行中時；未凍結的步驟不再送出 */
    entry.abandon = () => {
      if (!entry.abandonable || running || !bound(entry)) return false;
      const ok = entry.seq.abandon();
      notify();
      return ok;
    };
    set({ operations: [...state.operations, entry] });
    watch(entry);
    return entry;
  }

  /** 來源仍是目前的工作階段：同一個帳號、同一次登入（epoch）、同一個空間，且可以送出（REV-033） */
  function originValid(o) {
    return !!o && !!current && state.phase === Phase.READY && !state.loggingOut
      && o.epoch === current.epoch && o.uid === current.uid && o.workspaceId === state.workspaceId;
  }
  /** 開始送出前的檢查；回傳擋下的原因（null＝可以送出）。命令必須是來源帳號在來源空間的命令 */
  function admit(origin, cmds) {
    if (!origin) return 'no-origin';
    if (!current || state.phase !== Phase.READY || state.loggingOut) return 'not-ready';
    if (!originValid(origin)) return 'stale';
    if (!online) return 'offline';
    if (!cmds.length || cmds.some((c) => !c || c.principalId !== origin.uid || c.workspaceId !== origin.workspaceId)) return 'invalid';
    return null;
  }

  /** 開始新的操作前：同時只能有一個未解決的操作或序列（SPEC §4.3 第 2 點）；已結束的結果先移除 */
  function prepareSlot() {
    if (state.operations.some((e) => isSending(e.op) || needsAttention(e.op))) return false;
    const done = state.operations;
    unwatch(done);
    for (const e of done) e.closed = true;
    set({ operations: [] });
    return true;
  }

  async function settleAll(list) {
    for (const e of list) await waitSettled(e.op);
  }

  /** 退役：所有進行中的送出都已結束之後才呼叫；不強制（REV-013-R3、REV-023） */
  async function retire(list) {
    for (const e of list) e.closed = true;
    await settleAll(list);
    for (let wait = 20; ; wait = Math.min(wait * 2, 1000)) {
      try { data.resetAttemptRegistry(); return; } catch {
        // 有其他操作仍在執行中：等它結束，不強制清除
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  // ───────────── 隔離與收尾 ─────────────
  /**
   * 立即隔離目前的工作階段（同步），並排入安全收尾。
   * @param {string} kind Transition
   * @param {{ keep: boolean }} o keep：保留結果尚未確認的操作，等同一個帳號重新登入
   */
  function isolate(kind, { keep }) {
    const old = current;
    epoch += 1;
    current = null;
    checkSeq += 1;
    const ops = state.operations;
    const user = state.user;
    for (const e of ops) e.epoch = -1; // 解除綁定：之後不能再做 I/O，直到同一個帳號重新綁定
    unwatch(ops);
    for (const e of ops) inCleanup.add(e);
    state = { ...state, ...emptyPublic, phase: Phase.TRANSITION, transition: { kind, stuck: false }, notice: null, signInError: null };
    emit();
    cleanups.push(async () => {
      const timer = setTimeout(() => {
        if (state.phase === Phase.TRANSITION && state.transition) set({ transition: { ...state.transition, stuck: true } });
      }, stuckAfterMs);
      try {
        await settleAll(ops); // 不以逾時或 terminate 推論未提交
        if (old?.db) await terminateUntilDone(old.db);
        if (keep && user) {
          const kept = ops.filter((e) => needsAttention(e.op));
          if (kept.length) {
            if (held && held.uid !== user.uid) await retire(held.operations);
            held = { uid: user.uid, email: user.email, operations: [...(held?.uid === user.uid ? held.operations : []), ...kept] };
          }
          for (const e of ops) if (!kept.includes(e)) e.closed = true;
          if (!kept.length && !held) await retire(ops);
        } else {
          const all = [...ops, ...(held ? held.operations : [])];
          held = null;
          await retire(all);
        }
        return { kind, user };
      } finally {
        clearTimeout(timer);
        for (const e of ops) inCleanup.delete(e);
      }
    });
    return drain();
  }

  /**
   * 結束舊實例；失敗時**不**啟用下一個帳號（收尾鎖保持持有），畫面維持遮蔽並提供「再試一次」與重新整理（REV-023-R2-A）。
   * 沒有 SDK 證據可以證明 terminate 失敗的實例已安全結束；重新整理頁面一定會結束所有實例。
   */
  async function terminateUntilDone(db) {
    for (;;) {
      try {
        await platform.terminateDb(db);
        if (state.transition?.failed) set({ transition: { ...state.transition, failed: false } });
        return;
      } catch (err) {
        set({ transition: { ...(state.transition ?? { kind: Transition.SWITCH }), failed: true, code: typeof err?.code === 'string' ? err.code : 'unknown' } });
        await new Promise((r) => { retryCleanupNow = r; });
        retryCleanupNow = null;
      }
    }
  }

  /** 換帳號時，保留給前一個帳號的操作在共用的收尾鎖中退役（REV-023-R2-B） */
  function queueHeldRetire() {
    cleanups.push(async () => {
      // 執行時再確認：期間 Auth 又回到原帳號就不退役
      if (!held || (desired && desired.uid === held.uid)) return null;
      const old = held.operations;
      held = null;
      await retire(old);
      return { kind: Transition.SWITCH, user: null };
    });
    if (state.phase !== Phase.TRANSITION) set({ ...emptyPublic, phase: Phase.TRANSITION, transition: { kind: Transition.SWITCH, stuck: false } });
    drain();
  }

  /** 依序執行收尾；全部完成後依 Auth 的最新狀態決定下一步 */
  function drain() {
    if (!draining) {
      draining = (async () => {
        let last = null;
        while (cleanups.length) {
          const r = await cleanups.shift()();
          last = r ?? last;
        }
        return last;
      })().finally(() => { draining = null; });
      draining.then((last) => afterCleanup(last), () => {});
    }
    return draining;
  }

  /** 收尾全部完成（包括收尾期間新排入的） */
  async function drainAll() {
    while (cleanups.length || draining) await drain();
  }

  function afterCleanup(last) {
    if (draining) return;
    if (cleanups.length) { drain(); return; } // 收尾期間又排入新的收尾
    if (signOutPending) return; // 登出流程自己決定結果
    if (state.phase === Phase.SIGN_OUT_FAILED) return;
    const notice = last ? noticeFor(last) : null;
    if (desired) {
      startSession(desired, notice);
    } else {
      state = { ...state, ...emptyPublic, phase: Phase.SIGNED_OUT, transition: null, notice };
      emit();
    }
  }

  function noticeFor({ kind, user }) {
    if (kind === Transition.SWITCH) return { type: Notice.ACCOUNT_SWITCHED, email: null };
    if (kind === Transition.SIGN_OUT) return { type: Notice.SIGNED_OUT, email: null };
    // 重新登入與被動結束：只有保留了操作時才提示同一個帳號（遮蔽 email）
    const hint = held && user && held.uid === user.uid ? maskEmail(user.email) : null;
    return { type: kind === Transition.REAUTH ? Notice.REAUTH : Notice.SESSION_ENDED, email: hint };
  }

  // ───────────── 工作階段 ─────────────
  function startSession(info, notice) {
    if (current || signOutPending || cleanups.length || draining) return;
    let operations = [];
    if (held) {
      if (held.uid !== info.uid) {
        // 換帳號：保留給前一個帳號的操作先在收尾鎖中捨棄並退役，完成後由 afterCleanup 依最新的 Auth 狀態啟用
        queueHeldRetire();
        return;
      }
      operations = held.operations;
      held = null;
    }
    epoch += 1;
    current = { epoch, uid: info.uid, db: platform.createDb() };
    // 同一個帳號重新登入：明確重新綁定到新的工作階段（SPEC §4.3 第 6 點）
    for (const e of operations) { e.epoch = current.epoch; e.restored = true; }
    state = { ...state, ...emptyPublic, phase: Phase.CHECKING, transition: null, user: info, signInError: null, notice, operations };
    for (const e of operations) watch(e);
    emit();
    void runCheck({ justActivated: false });
  }

  function maybeStartBootstrap() {
    if (state.phase !== Phase.BOOTSTRAP || !current) return;
    if (state.operations.some((e) => e.kind === 'bootstrap')) return; // 沿用既有的操作（不產生新的 operationId）
    if (state.bootstrap?.blocked) return;
    if (manualBootstrap) { set({ bootstrap: { waiting: 'manual' } }); return; }
    if (!online) { set({ bootstrap: { waiting: 'offline' } }); return; }
    set({ bootstrap: null });
    const entry = newOperation('bootstrap', '建立個人空間', data.bootstrapCommand(state.user));
    entry.op.send();
  }

  async function runCheck({ justActivated = false, fromDenial = false } = {}) {
    if (!current) return;
    const my = current.epoch;
    const seq = ++checkSeq;
    const stale = () => !current || current.epoch !== my || seq !== checkSeq;
    set({ phase: Phase.CHECKING, checkError: null });
    let access;
    try {
      access = await data.checkAccess(current.db, state.user, { hooks: hooksFor('read') });
    } catch (err) {
      if (stale()) return;
      const e = err instanceof ReadError ? err : new ReadError(err);
      set({ phase: Phase.CHECK_FAILED, workspaceId: null, principal: null, checkError: { failure: e.failure, code: e.code }, quota: state.quota || e.failure === ReadFailure.QUOTA });
      return;
    }
    if (stale()) return;
    const changed = fromDenial && access.kind !== AccessKind.READY;
    const notice = changed ? { type: Notice.PERMISSION_CHANGED, email: null } : state.notice;
    // 不是 READY：不再有權限的空間與帳號資料一律清除（操作與提交歷史保留；REV-026）
    const cleared = { workspaceId: null, principal: null, justActivated: false, quota: false, access, notice };
    if (access.kind === AccessKind.NOT_ACTIVATED) return set({ phase: Phase.NOT_ACTIVATED, ...cleared });
    if (access.kind === AccessKind.DISABLED) return set({ phase: Phase.DISABLED, ...cleared });
    if (access.kind === AccessKind.NEEDS_BOOTSTRAP) {
      // 已有建立個人空間的操作（任何狀態）或已標示 blocked：不自動建立新的操作（REV-029）
      set({ phase: Phase.BOOTSTRAP, ...cleared });
      maybeStartBootstrap();
      return;
    }
    set({ phase: Phase.READY, access, workspaceId: access.workspaceId, principal: access.principal, justActivated, quota: false, notice, bootstrap: null });
  }

  function onAuth(u) {
    desired = u ? userInfo(u) : null;
    if (signOutPending) return; // 登出流程進行中：完成後以 Auth 的最新狀態決定
    if (current) {
      if (desired && desired.uid === current.uid) return;
      // 帳號改變或被動結束：立即隔離（REV-022）
      void isolate(desired ? Transition.SWITCH : Transition.SESSION_ENDED, { keep: !desired });
      return;
    }
    if (cleanups.length || draining) return; // 收尾完成後由 afterCleanup 處理
    if (state.phase === Phase.SIGN_OUT_FAILED && signOutIntent) {
      if (!desired) { finishSignOut(signOutIntent); return; } // 已登出（例如另一個分頁登出）
      if (desired.uid === signOutIntent.uid) return; // 仍是原帳號：等使用者再試一次
      // 另一個分頁登入了其他帳號：這次登出不再適用，切換到新帳號（不得把新帳號登出；REV-024-R2-B）
      signOutIntent = null;
      set({ signOutError: null });
      startSession(desired, { type: Notice.ACCOUNT_SWITCHED, email: null });
      return;
    }
    if (desired) startSession(desired, null);
    else if (state.phase === Phase.STARTING || state.phase === Phase.SIGNING_IN || state.phase === Phase.TRANSITION) {
      set({ phase: Phase.SIGNED_OUT, transition: null });
    }
  }

  const unsubscribeAuth = platform.onAuthStateChanged((u) => onAuth(u));
  const commandsOf = (e) => (e.seq ? e.seq.getState().steps.map((x) => x.command) : e.op.command);

  /**
   * 隔離＋收尾＋Auth 登出（登出與重新登入共用）。
   * 登出意圖綁定原帳號（uid）與世代；隔離與收尾只做一次，失敗後的 retrySignOut 只重試 Auth 登出（REV-024-R2-A）。
   */
  async function signOutFlow(kind, keep) {
    const intent = { uid: state.user?.uid ?? null, kind, gen: ++intentGen };
    signOutIntent = intent;
    signOutPending = true;
    void isolate(kind, { keep });
    await drainAll();
    return attemptSignOut(intent);
  }

  /** 呼叫 Auth 登出前重新確認意圖仍適用：Auth 已是其他帳號就不登出，改為切換（REV-024-R2-B） */
  async function attemptSignOut(intent) {
    if (signOutIntent !== intent) return false;
    const cur = platform.currentUser ? platform.currentUser() : null;
    if (cur && cur.uid !== intent.uid) {
      signOutPending = false;
      signOutIntent = null;
      desired = userInfo(cur);
      state = { ...state, ...emptyPublic, phase: Phase.TRANSITION, transition: { kind: Transition.SWITCH, stuck: false }, signOutError: null };
      emit();
      startSession(desired, { type: Notice.ACCOUNT_SWITCHED, email: null });
      return false;
    }
    // 只有「Auth 已是其他帳號」時不登出；原帳號或已沒有登入時呼叫 signOut（沒有登入時呼叫也沒有副作用）
    try {
      await platform.signOut();
    } catch (err) {
      signOutPending = false;
      if (signOutIntent !== intent) return false;
      set({ ...emptyPublic, phase: Phase.SIGN_OUT_FAILED, transition: null, signOutError: { code: typeof err?.code === 'string' ? err.code : 'unknown', kind: intent.kind } });
      // 失敗期間 Auth 已改成其他帳號：意圖不再適用
      const now = platform.currentUser ? platform.currentUser() : null;
      if (now && now.uid !== intent.uid) onAuth(now);
      return false;
    }
    return finishSignOut(intent);
  }

  function finishSignOut(intent) {
    signOutPending = false;
    signOutIntent = null;
    const still = platform.currentUser ? platform.currentUser() : null;
    desired = still ? userInfo(still) : null;
    const notice = intent.kind === Transition.REAUTH
      ? { type: Notice.REAUTH, email: held ? maskEmail(held.email) : null }
      : { type: Notice.SIGNED_OUT, email: null }; // 一般登出不保留 email（REV-032）
    state = { ...state, ...emptyPublic, phase: Phase.SIGNED_OUT, transition: null, signOutError: null, notice };
    emit();
    if (desired) startSession(desired, null); // 例外：登出期間另一個分頁登入了
    return true;
  }

  return {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** 目前工作階段的 Firestore 實例與測試注入（頁面讀取用）；隔離後 db 為 null，舊結果以 isCurrent 丟棄 */
    context() { return { db: current?.db ?? null, epoch, hooks: hooksFor('read') }; },
    isCurrent: (e) => !!current && e === current.epoch,
    hooksFor,

    async signIn({ rememberDevice = false } = {}) {
      if (state.phase !== Phase.SIGNED_OUT || signOutPending || current || cleanups.length || draining) return;
      set({ phase: Phase.SIGNING_IN, signInError: null });
      try {
        await platform.signInWithGoogle({ rememberDevice });
      } catch (err) {
        const code = typeof err?.code === 'string' ? err.code : 'unknown';
        if (state.phase === Phase.SIGNING_IN) set({ phase: Phase.SIGNED_OUT, signInError: { code } });
      }
    },

    retryCheck: () => { void runCheck({ justActivated: false }); },

    /** 讀取自己空間的資料被拒（SPEC §4.2 第 4 點）：獨立確認自己的帳號；結果改變時才提示「權限已變更」 */
    permissionChanged: () => {
      if (!current || state.phase === Phase.CHECKING) return;
      void runCheck({ fromDenial: true });
    },

    /** 連線狀態（E2）：離線時不自動送出建立個人空間 */
    setOnline(value) {
      online = !!value;
      if (online && state.bootstrap?.waiting === 'offline') { set({ bootstrap: null }); maybeStartBootstrap(); }
    },

    /** 建立個人空間：使用者明確要求（確定未寫入之後再試一次，或重新整理之後） */
    startBootstrap() {
      if (state.phase !== Phase.BOOTSTRAP || !current || !online) return false;
      const prev = state.operations.find((e) => e.kind === 'bootstrap');
      if (prev && !DEFINITELY_NOT_WRITTEN.has(prev.op.getState().status)) return false; // 結果不明或送出中：不建新的操作
      if (prev) { unwatch([prev]); prev.closed = true; set({ operations: state.operations.filter((x) => x !== prev) }); }
      manualBootstrap = false;
      set({ bootstrap: null });
      maybeStartBootstrap();
      return true;
    },

    /**
     * 頁面準備送出時的來源（REV-033）：使用者按下的那一刻所屬的工作階段。之後的讀取、確認視窗返回時以 isOrigin 核對；
     * startOperation／startSequence 只接受仍然有效的來源。不在可送出的狀態時為 null。
     * @returns {{ uid: string, email: string|null, epoch: number, workspaceId: string, isAdmin: boolean } | null}
     */
    origin() {
      if (!current || state.phase !== Phase.READY || state.loggingOut || !state.workspaceId) return null;
      return Object.freeze({ uid: current.uid, email: state.user?.email ?? null, epoch: current.epoch, workspaceId: state.workspaceId, isAdmin: !!state.access?.isAdmin });
    },
    isOrigin: (o) => originValid(o),

    /**
     * 頁面的受控寫入（M4）：凍結的命令以一個操作送出，結果顯示在 P4。
     * @param {{ origin: object }} o  origin：session.origin()（必填；REV-033）
     * @returns {{ entry?: object, blocked?: string }} blocked：no-origin／not-ready／stale（來源已失效）／offline／
     *   invalid（命令的操作者或空間與來源不同）／pending（有未解決的操作，SPEC §4.3 第 2 點）
     */
    startOperation(kind, label, cmd, { origin } = {}) {
      const blocked = admit(origin, [cmd]);
      if (blocked) return { blocked };
      if (!prepareSlot()) return { blocked: 'pending' };
      const entry = newOperation(kind, label, cmd);
      entry.op.send();
      return { entry };
    },

    /**
     * 多步的受控寫入（多格課表、多筆日曆）：每一步各自凍結 operationId，逐步顯示結果（REV-012）。
     * @param {{ key: string, command: object, meta?: object }[]} steps
     */
    startSequence(kind, label, steps, { origin, scope, ...options } = {}) {
      // 每一步送出前才凍結的序列（M5 名冊匯入，REV-010）：開始時還沒有命令，改為核對宣告的範圍（scope），
      // 並在每一步凍結後再核對命令屬於來源（帳號與空間）；不屬於＝這一步錯誤，不送出
      const frozenLater = typeof options.freeze === 'function';
      const blocked = admit(origin, frozenLater ? [scope ? { principalId: scope.principalId, workspaceId: scope.workspaceId } : null] : steps.map((x) => x.command));
      if (blocked) return { blocked };
      if (frozenLater && steps.some((x) => x.command)) return { blocked: 'invalid' };
      if (!prepareSlot()) return { blocked: 'pending' };
      if (frozenLater) {
        const freeze = options.freeze;
        options = {
          ...options,
          freeze: async (step, ctx) => {
            const r = await freeze(step, ctx);
            const c = r?.command;
            if (c && (c.principalId !== origin.uid || c.workspaceId !== origin.workspaceId)) {
              return { status: SubmitStatus.ERROR, code: 'COMMAND_NOT_FROM_ORIGIN' };
            }
            return r;
          },
        };
      }
      const entry = newSequence(kind, label, steps, options);
      entry.run();
      return { entry };
    },

    reportQuota: () => set({ quota: true }),
    clearQuota: () => { if (state.quota) set({ quota: false }); },

    /** 有進行中或結果尚未確認的操作（beforeunload 與重新整理提示；SPEC §4.3 第 5 點） */
    // 收尾中的操作不在公開狀態，但仍算（REV-030-R2）
    hasPendingWork: () => [...state.operations, ...(held ? held.operations : []), ...inCleanup].some((e) => isSending(e.op) || needsAttention(e.op)),

    /** 清除已結束的操作結果（結果尚未確認、送出中與 MISMATCH 不能清除） */
    dismissOperation(id) {
      const e = state.operations.find((x) => x.id === id);
      if (!e || isSending(e.op) || needsAttention(e.op)) return false;
      unwatch([e]);
      if (e.kind === 'bootstrap' && state.phase === Phase.BOOTSTRAP && DEFINITELY_NOT_WRITTEN.has(e.op.getState().status)) {
        // 關閉建立個人空間的失敗結果：保留「確定未寫入」的狀態，畫面改為「再試一次」（REV-029）
        set({ operations: state.operations.filter((x) => x !== e), bootstrap: { blocked: e.op.getState().status } });
        e.closed = true;
        return true;
      }
      e.closed = true;
      set({ operations: state.operations.filter((x) => x !== e) });
      if (e.kind === 'bootstrap' && state.phase === Phase.BOOTSTRAP) void runCheck({});
      return true;
    },

    /**
     * 登出（SPEC §4.2 第 5 點）。先等進行中的送出結束；有結果尚未確認的操作時呼叫 confirm()，
     * 回傳 false 就取消登出。期間帳號改變時，這次登出不再生效（回傳 false）。
     * @param {{ confirm?: (n: number) => Promise<boolean> | boolean }} [o]
     * @returns {Promise<boolean>} 是否已登出（Auth 登出成功）
     */
    async logout({ confirm = () => true } = {}) {
      if (!current || state.loggingOut || signOutPending) return false;
      const my = current.epoch;
      const alive = () => current && current.epoch === my;
      set({ loggingOut: true });
      await settleAll(state.operations);
      if (!alive()) return false;
      const n = state.operations.filter((e) => needsAttention(e.op)).length;
      if (n > 0) {
        const ok = await confirm(n);
        if (!alive()) return false;
        if (!ok) { set({ loggingOut: false }); return false; }
      }
      return signOutFlow(Transition.SIGN_OUT, false);
    },

    /** 重新登入（「目前無法存取」）：保留結果尚未確認的操作，等同一個帳號登入後查詢 */
    async reauth() {
      if (!current || signOutPending) return false;
      return signOutFlow(Transition.REAUTH, true);
    },

    /** 登出失敗後再試一次（REV-024） */
    async retrySignOut() {
      if (state.phase !== Phase.SIGN_OUT_FAILED || !signOutIntent) return false;
      signOutPending = true;
      set({ ...emptyPublic, phase: Phase.TRANSITION, transition: { kind: signOutIntent.kind, stuck: false }, signOutError: null });
      return attemptSignOut(signOutIntent); // 只重試 Auth 登出；隔離與收尾已完成，不重做
    },

    /** 舊實例結束失敗後再試一次（REV-023-R2-A） */
    retryCleanup() {
      if (!retryCleanupNow) return false;
      set({ transition: { ...state.transition, failed: false } });
      retryCleanupNow();
      return true;
    },

    /** 等待登入時保留的操作數（登入頁提示用；email 已遮蔽） */
    heldFor: () => (held ? { email: maskEmail(held.email), count: held.operations.length } : null),

    /** 測試與除錯：目前工作階段的記憶體狀態（不含 SDK 物件） */
    snapshot() {
      return JSON.parse(JSON.stringify({
        ...state,
        operations: state.operations.map((e) => ({ id: e.id, kind: e.kind, label: e.label, uid: e.uid, command: commandsOf(e), state: e.op.getState() })),
        held: held ? { uid: held.uid, email: held.email, operations: held.operations.map((e) => ({ id: e.id, command: commandsOf(e) })) } : null,
        current: current ? { epoch: current.epoch, uid: current.uid } : null,
        pendingCleanups: cleanups.length + (draining ? 1 : 0),
      }));
    },

    dispose() { unsubscribeAuth?.(); },
  };
}
