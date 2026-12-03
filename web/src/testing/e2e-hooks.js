// E2E 測試建置專用（REV-021）。只在 Vite 以 `--mode e2e` 建置或啟動時被 main.js 動態匯入；
// 正式建置（mode production）中 `import.meta.env.MODE === 'e2e'` 是常數 false，這個模組與 faults.js 不會被打包
// （scripts/check-bundle.mjs 檢查 dist/ 不含注入標記與 __cmTest）。
//
// window.__cmTest：
//   arm(kind, fault, options)  kind：submit／query／read；fault：loseResponse／quota／hold／unavailable／denied
//   snapshot()                 工作階段的記憶體狀態（SPEC §5 第 13 項）
//   probe()                    以目前登入者直接用 SDK 讀寫（SPEC §5 第 2 項：未開通帳號一律被拒）
//   useGoogleAccount(account)  下一次按「使用 Google 帳號登入」時使用的模擬 Google 帳號
//   failNextSignIn(code)       下一次登入以 Firebase Auth 的錯誤碼失敗（例如 auth/popup-closed-by-user）
//   failNextSignOut(code, times)／holdSignOut()／holdTerminate()／failNextTerminate(code, times)
//                              登出失敗、登出延遲、實例結束延遲、實例結束失敗（REV-023、024 與第 2 輪）
//   keepOperations()／sendKept()／queryKept()            保存目前操作的參照，之後實際呼叫（REV-027）
//   ioCount()                  資料層送出與查詢的次數（submit／query 的注入點被取用的次數）
//   uiSnapshot()               畫面的快取（班級清單、班級摘要；REV-031 第 9 點）
//   signInAs(account, remember) 不經畫面直接登入（模擬「另一個分頁登入了其他帳號」）
//   setToday(date)             「今天」改為指定日期（M4：今天的課；正式建置沒有這個入口）
//
// 登入：Auth Emulator 的彈出視窗需要載入 apis.google.com 的程式，E2E 不依賴外部網站，
// 因此測試建置以模擬的 Google 憑證（signInWithCredential）取代 signInWithPopup；
// 登入保留方式（D-43）與正式程式相同，先呼叫同一個 applyPersistence。
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction, setDoc } from 'firebase/firestore';
import { FAULT_INJECTION_MARKER, holdQuery, holdRead, holdSubmit, loseResponse, queryUnavailable, quotaExhausted, readFault } from '../data/testing/faults.js';
import { FirebaseConfigError, isDemoProject } from '../firebase/config.js';

const gate = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };

/** @param {{ options: { projectId: string }, emulators: object|null }} config 已驗證的設定 */
export function installTestHooks(config) {
  // REV-028：注入只能用在 demo- Emulator 專案；正式設定一律拒絕（不安裝、不啟動）
  if (!config || !config.emulators || !isDemoProject(config.options?.projectId)) {
    throw new FirebaseConfigError('測試注入只能在 demo- Emulator 專案啟用');
  }
  const armed = { submit: [], query: [], read: [] };
  let session = null;
  let ui = null;
  let nextAccount = null;
  let nextSignInError = null;
  let nextSignOutError = null; // { code, times }
  let nextTerminateError = null; // { code, times }
  let signOutGate = null;
  let terminateGate = null;
  let kept = [];
  let keptEntries = [];
  let fbRef = null;
  let todayOverride = null;
  const verifiedHolidays = new Set();
  const io = { submit: 0, query: 0 };

  const merge = (list) => {
    const hooks = {};
    for (const f of list) {
      for (const [name, fn] of Object.entries(f)) {
        if (typeof fn !== 'function' || name === 'release' || name === 'reached') continue;
        const prev = hooks[name];
        hooks[name] = prev ? async (...a) => { await prev(...a); return fn(...a); } : fn;
      }
    }
    return hooks;
  };

  const api = {
    marker: FAULT_INJECTION_MARKER,
    arm(kind, fault, options = {}) {
      if (!armed[kind]) throw new Error(`未知的注入對象：${kind}`);
      let f;
      if (fault === 'loseResponse') f = loseResponse(options);
      else if (fault === 'quota') f = kind === 'submit' ? quotaExhausted(options) : readFault('resource-exhausted', options);
      else if (fault === 'unavailable') f = kind === 'query' ? queryUnavailable(options) : readFault('unavailable', options);
      else if (fault === 'denied') f = readFault('permission-denied', options);
      else if (fault === 'hold') f = kind === 'query' ? holdQuery() : kind === 'read' ? holdRead(options) : holdSubmit(options);
      else throw new Error(`未知的注入：${fault}`);
      armed[kind].push(f);
      return typeof f.release === 'function' ? { release: () => f.release() } : {};
    },
    /** 讀取的暫停已經生效（讀取已送出；after＝伺服器已回應） */
    readHoldReached: () => armed.read.some((f) => typeof f.reached === 'function' && f.reached()),
    submitHoldReached: () => armed.submit.some((f) => typeof f.reached === 'function' && f.reached()),
    // e2e 透過 page.evaluate 呼叫 release：保存最後一個 hold
    releaseAll() {
      for (const f of [...armed.submit, ...armed.query, ...armed.read]) if (typeof f.release === 'function') f.release();
    },
    useGoogleAccount(account) { nextAccount = account; },
    failNextSignIn(code) { nextSignInError = code; },
    failNextSignOut(code, times = 1) { nextSignOutError = { code, times }; },
    failNextTerminate(code = 'internal', times = 1) { nextTerminateError = { code, times }; },
    holdSignOut() { signOutGate = gate(); },
    releaseSignOut() { signOutGate?.release(); signOutGate = null; },
    holdTerminate() { terminateGate = gate(); },
    releaseTerminate() { terminateGate?.release(); terminateGate = null; },
    keepOperations() { keptEntries = session.getState().operations.slice(); kept = keptEntries.map((e) => e.op); return kept.length; },
    /** 保存的序列以舊參照續傳（REV-041：換帳號後不得對新的 Firestore 實例做 I/O） */
    async runKept() { for (const e of keptEntries) if (typeof e.run === 'function') { await e.run(); await e.run({ resendUnconfirmed: true }); } return keptEntries.length; },
    async sendKept() { for (const op of kept) await op.send(); return kept.map((op) => op.getState().status); },
    async queryKept() { for (const op of kept) await op.query(); return kept.map((op) => op.getState().status); },
    ioCount: () => ({ ...io }),
    async signInAs(account, remember = true) {
      await fbRef.applyPersistence(remember);
      const { sub, email, name } = account;
      await signInWithCredential(fbRef.auth, GoogleAuthProvider.credential(JSON.stringify({ sub, email, email_verified: true, name })));
    },
    uiSnapshot: () => (ui ? JSON.parse(JSON.stringify({ cache: Object.fromEntries(ui.cache ?? []), route: ui.route, rememberDevice: ui.rememberDevice })) : null),
    setToday(date) { todayOverride = date; },
    /** 國定假日清單當作已核對（虛構的核對紀錄，只在測試建置；測試預覽與差異用） */
    useVerifiedHolidays(year) { verifiedHolidays.add(String(year)); },
    disarm() { for (const k of Object.keys(armed)) armed[k] = []; },
    snapshot: () => session?.snapshot() ?? null,
    async probe() {
      const db = session?.context().db;
      if (!db) return { error: 'no-session' };
      const { uid } = session.getState().user;
      const email = session.getState().user.email.toLowerCase();
      const createDoc = (d, path, data) => runTransaction(d, async (tx) => {
        const ref = doc(d, path);
        await tx.get(ref).catch(() => null); // 讀取被拒也繼續：寫入本身要被 Rules 拒絕
        tx.set(ref, data);
      }, { maxAttempts: 1 });
      // 各步驟有逾時：沒有回應不等於被拒（回報 'timeout'，讓測試失敗）
      const attempt = async (fn) => {
        let timer;
        const timeout = new Promise((r) => { timer = setTimeout(() => r('timeout'), 20000); });
        try {
          return await Promise.race([fn().then(() => 'allowed', (e) => e.code ?? String(e)), timeout]);
        } finally { clearTimeout(timer); }
      };
      return {
        readOtherAllowlist: await attempt(() => getDocFromServer(doc(db, 'allowlist/teacher.sc01@example.test'))),
        readOtherPrincipal: await attempt(() => getDocFromServer(doc(db, 'principals/seed-teacher-sc01'))),
        readOtherWorkspace: await attempt(() => getDocFromServer(doc(db, 'workspaces/WS-SC01'))),
        listOtherClasses: await attempt(() => getDocsFromServer(collection(db, 'workspaces/WS-SC01/classes'))),
        readOtherClass: await attempt(() => getDocFromServer(doc(db, 'workspaces/WS-SC01/classes/CLASS-606-SC01'))),
        writeOtherClass: await attempt(() => setDoc(doc(db, 'workspaces/WS-SC01/classes/CLASS-606-SC01'), { name: 'x' })),
        // 自己開通：以「先讀後寫」的交易建立（exists: false 前提＝只評估 create 規則）。
        // 註：不帶前提的 setDoc（upsert）曾讓 Emulator 在 allowlist 的 update 規則內部錯誤而一直重試；
        // PR #8 已改寫該規則並以 test/rules/upsert*.test.js 涵蓋 upsert。這裡只探測「建立」。
        createOwnAllowlist: await attempt(() => createDoc(db, `allowlist/${email}`, { email, status: 'active', platformAdmin: false })),
        createOwnPrincipal: await attempt(() => createDoc(db, `principals/${uid}`, { uid, email, status: 'active', homeWorkspaceId: `ws_${uid}` })),
        createOwnWorkspace: await attempt(() => createDoc(db, `workspaces/ws_${uid}`, { ownerUid: uid, type: 'personal' })),
        createPlatformAdmin: await attempt(() => createDoc(db, `platformAdmins/${uid}`, { uid })),
      };
    },
  };

  return {
    hooks: (kind) => {
      if (kind in io) io[kind] += 1; // session 只在實際呼叫資料層時取用 submit／query 的注入點
      return merge(armed[kind] ?? []);
    },
    async signOut(fb) {
      fbRef = fb;
      if (signOutGate) await signOutGate.p;
      if (nextSignOutError) {
        const { code } = nextSignOutError;
        nextSignOutError.times -= 1;
        if (nextSignOutError.times <= 0) nextSignOutError = null;
        throw Object.assign(new Error(code), { code });
      }
      return fb.signOut();
    },
    async terminateDb(fb, db) {
      if (terminateGate) await terminateGate.p;
      if (nextTerminateError) {
        const { code } = nextTerminateError;
        nextTerminateError.times -= 1;
        if (nextTerminateError.times <= 0) nextTerminateError = null;
        throw Object.assign(new Error(code), { code });
      }
      return fb.terminateDb(db);
    },
    attachUi(u) { ui = u; },
    /** 測試建置的「今天」：有指定時用指定日期，否則交給正式的計算 */
    today: (fallback) => todayOverride ?? fallback(),
    holidays: (year, builtin) => {
      const list = builtin(year);
      if (!list || !verifiedHolidays.has(String(year))) return list;
      return { ...list, verified: true, checkedAt: '2026-12-02', sources: [{ title: 'E2E 測試用的虛構核對紀錄', url: '' }] };
    },
    async signIn(fb, { rememberDevice }) {
      fbRef = fb;
      await fb.applyPersistence(rememberDevice);
      if (nextSignInError) {
        const code = nextSignInError;
        nextSignInError = null;
        throw Object.assign(new Error(code), { code });
      }
      if (!nextAccount) throw Object.assign(new Error('沒有指定模擬帳號'), { code: 'auth/popup-closed-by-user' });
      const { sub, email, name, emailVerified = true } = nextAccount;
      const token = JSON.stringify({ sub, email, email_verified: emailVerified, name });
      return signInWithCredential(fb.auth, GoogleAuthProvider.credential(token));
    },
    attach(s, fb) {
      session = s;
      fbRef = fb;
      window.__cmTest = api;
    },
  };
}
