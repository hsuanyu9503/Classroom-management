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
//
// 登入：Auth Emulator 的彈出視窗需要載入 apis.google.com 的程式，E2E 不依賴外部網站，
// 因此測試建置以模擬的 Google 憑證（signInWithCredential）取代 signInWithPopup；
// 登入保留方式（D-43）與正式程式相同，先呼叫同一個 applyPersistence。
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction, setDoc } from 'firebase/firestore';
import { FAULT_INJECTION_MARKER, holdSubmit, loseResponse, queryUnavailable, quotaExhausted, readFault } from '../data/testing/faults.js';

export function installTestHooks() {
  const armed = { submit: [], query: [], read: [] };
  let session = null;
  let nextAccount = null;
  let nextSignInError = null;

  const merge = (list) => {
    const hooks = {};
    for (const f of list) {
      for (const [name, fn] of Object.entries(f)) {
        if (typeof fn !== 'function' || name === 'release') continue;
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
      else if (fault === 'hold') f = holdSubmit();
      else throw new Error(`未知的注入：${fault}`);
      armed[kind].push(f);
      return typeof f.release === 'function' ? { release: () => f.release() } : {};
    },
    // e2e 透過 page.evaluate 呼叫 release：保存最後一個 hold
    releaseAll() {
      for (const f of armed.submit) if (typeof f.release === 'function') f.release();
    },
    useGoogleAccount(account) { nextAccount = account; },
    failNextSignIn(code) { nextSignInError = code; },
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
    hooks: (kind) => merge(armed[kind] ?? []),
    async signIn(fb, { rememberDevice }) {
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
    attach(s) {
      session = s;
      window.__cmTest = api;
    },
  };
}
