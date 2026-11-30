// 把虛構測資載入本機 Firebase Emulator（只接受 demo- 專案）。
//   npm run emulators   # 另一個終端機
//   npm run seed        # 清空 Emulator 後重新載入
// 使用 Admin SDK 連 Emulator，不需要任何金鑰；不會連到正式專案。
import { readFileSync } from 'node:fs';
import { buildSeed } from './data.js';

const config = JSON.parse(readFileSync(new URL('../config/firebase-config.emulator.json', import.meta.url), 'utf8'));
const { projectId } = config;
if (!projectId.startsWith('demo-')) {
  console.error(`拒絕執行：專案 ${projectId} 不是 demo- 專案。`);
  process.exit(1);
}

const fsHost = `${config.emulators.firestore.host}:${config.emulators.firestore.port}`;
const authHost = `${config.emulators.auth.host}:${config.emulators.auth.port}`;
// 一律指向本機 Emulator（覆蓋外部設定，避免連到其他位址）
process.env.FIRESTORE_EMULATOR_HOST = fsHost;
process.env.FIREBASE_AUTH_EMULATOR_HOST = authHost;
process.env.GCLOUD_PROJECT = projectId;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

const { initializeApp } = await import('firebase-admin/app');
const { getAuth } = await import('firebase-admin/auth');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');

async function resetEmulators() {
  const fsRes = await fetch(`http://${fsHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' });
  const authRes = await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/accounts`, { method: 'DELETE' });
  if (!fsRes.ok || !authRes.ok) throw new Error(`清空 Emulator 失敗（Firestore ${fsRes.status}、Auth ${authRes.status}）`);
}

const app = initializeApp({ projectId });
const db = getFirestore(app);
const auth = getAuth(app);

await resetEmulators();

const { users, docs } = buildSeed({ now: Timestamp.now() });

for (const u of users) {
  await auth.createUser({ uid: u.uid, email: u.email, emailVerified: true, displayName: u.displayName });
  // 模擬 Google 帳號：Auth Emulator 的 Google 登入會對應到這個帳號
  await auth.updateUser(u.uid, {
    providerToLink: { providerId: 'google.com', uid: `google-${u.uid}`, email: u.email, displayName: u.displayName },
  });
}

const BATCH = 400;
for (let i = 0; i < docs.length; i += BATCH) {
  const batch = db.batch();
  for (const { path, data } of docs.slice(i, i + BATCH)) batch.set(db.doc(path), data);
  await batch.commit();
}

console.log(`seed 完成：${users.length} 個 Auth 帳號、${docs.length} 份文件（${projectId}）。`);
await app.delete();
