import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache } from 'firebase/firestore';

/**
 * 依已驗證的設定初始化 Firebase。
 * Firestore 明確使用記憶體快取：不開離線快取，瀏覽器不保存學生資料（CLAUDE.md、ARCHITECTURE §3）。
 * Auth 使用 SDK 預設的登入保存（Q-04 預設：保存在瀏覽器）。
 * @param {{ options: object, emulators: null | { auth: {host: string, port: number}, firestore: {host: string, port: number} } }} config
 */
export function initFirebase(config) {
  const app = initializeApp({ ...config.options });
  const auth = getAuth(app);
  const db = initializeFirestore(app, { localCache: memoryLocalCache() });

  if (config.emulators) {
    const { auth: authEmu, firestore: fsEmu } = config.emulators;
    connectAuthEmulator(auth, `http://${authEmu.host}:${authEmu.port}`, { disableWarnings: true });
    connectFirestoreEmulator(db, fsEmu.host, fsEmu.port);
  }

  return { app, auth, db };
}
