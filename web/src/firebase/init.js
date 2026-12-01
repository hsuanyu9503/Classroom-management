import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  connectAuthEmulator,
  initializeAuth,
  setPersistence,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, terminate } from 'firebase/firestore';

/**
 * 依已驗證的設定初始化 Firebase。
 *
 * 登入保留方式（D-43、SPEC §4.2 第 2 點）：
 *   - 啟動時依序找 localStorage、sessionStorage 中既有的登入。順序必須是 local 在前（PR #6 審查第 1 輪）：
 *     SDK 只在啟動時選定的保存方式上監聽其他分頁的 storage 事件，之後 setPersistence 不會移動監聽；
 *     session 在前時，未登入開啟、之後勾選常用裝置登入的分頁收不到其他分頁的登出或換帳號。
 *     sessionStorage 中找到的登入不會被搬到 localStorage（browserSessionPersistence 沒有 _shouldAllowMigration，
 *     找到就直接使用；已核對 @firebase/auth 原始碼）；
 *   - 每次登入前依「這是我的常用裝置」設定：勾選＝browserLocalPersistence，未勾選＝browserSessionPersistence。
 *   - 兩者都只保存 Firebase Auth 的登入憑證；不使用 IndexedDB。
 *
 * Firestore：每個登入工作階段一個實例（createDb），登出或換帳號時 terminate，
 * 記憶體快取與進行中的請求一起結束（SPEC §4.2 第 5 點）。明確使用記憶體快取，不開離線快取。
 * 另外也避開已知 SDK 行為：同一個實例讀取被拒後，權限改變再讀仍被拒（ARCHITECTURE §6.1）。
 *
 * @param {{ options: object, emulators: null | { auth: {host: string, port: number}, firestore: {host: string, port: number} } }} config
 */
export function initFirebase(config) {
  const app = initializeApp({ ...config.options });
  const auth = initializeAuth(app, {
    persistence: [browserLocalPersistence, browserSessionPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  if (config.emulators) {
    const { auth: authEmu } = config.emulators;
    connectAuthEmulator(auth, `http://${authEmu.host}:${authEmu.port}`, { disableWarnings: true });
  }

  function createDb() {
    const db = initializeFirestore(app, { localCache: memoryLocalCache() });
    if (config.emulators) {
      const { firestore: fsEmu } = config.emulators;
      connectFirestoreEmulator(db, fsEmu.host, fsEmu.port);
    }
    return db;
  }

  /** D-43：勾選「這是我的常用裝置」＝browserLocalPersistence，未勾選＝browserSessionPersistence */
  const applyPersistence = (rememberDevice) =>
    setPersistence(auth, rememberDevice ? browserLocalPersistence : browserSessionPersistence);

  /** @param {{ rememberDevice: boolean }} options */
  async function signInWithGoogle({ rememberDevice }) {
    await applyPersistence(rememberDevice);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return signInWithPopup(auth, provider);
  }

  return {
    app,
    auth,
    createDb,
    terminateDb: (db) => terminate(db),
    applyPersistence,
    signInWithGoogle,
    signOut: () => signOut(auth),
  };
}
