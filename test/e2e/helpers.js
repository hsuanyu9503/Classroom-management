// E2E 輔助：以 Admin SDK 連 Emulator 準備虛構帳號（email 一律 example.test），以及在畫面上登入。
// 只接受 demo- 專案；不連正式專案、不需要任何金鑰。
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';

const config = JSON.parse(readFileSync(new URL('../../config/firebase-config.emulator.json', import.meta.url), 'utf8'));
if (!config.projectId.startsWith('demo-')) throw new Error('E2E 只能使用 demo- 專案');
process.env.FIRESTORE_EMULATOR_HOST = `${config.emulators.firestore.host}:${config.emulators.firestore.port}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${config.emulators.auth.host}:${config.emulators.auth.port}`;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

const { initializeApp, getApps } = await import('firebase-admin/app');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
const app = getApps()[0] ?? initializeApp({ projectId: config.projectId });
export const adminDb = getFirestore(app);

/** seed 的帳號（seed/data.js）；sub 對應 seed 連結的模擬 Google 帳號 */
export const SEED = {
  sc01: { sub: 'google-seed-teacher-sc01', email: 'teacher.sc01@example.test', name: 'SC01 導師（虛構）', uid: 'seed-teacher-sc01', workspaceId: 'WS-SC01', className: 'SC01 606', classId: 'CLASS-606-SC01' },
  a17: { sub: 'google-seed-teacher-a17', email: 'teacher.a17@example.test', name: 'A17 導師（虛構）', uid: 'seed-teacher-a17', workspaceId: 'WS-A17', className: 'A17 606', classId: 'CLASS-606-A17' },
  multi: { sub: 'google-seed-teacher-multi', email: 'teacher.multi@example.test', name: '多班老師（虛構）', uid: 'seed-teacher-multi', workspaceId: 'ws_seed-teacher-multi' },
  admin: { sub: 'google-seed-admin', email: 'admin@example.test', name: '平台管理者（虛構）', uid: 'seed-admin', workspaceId: 'ws_seed-admin' },
  nobody: { sub: 'google-seed-nobody', email: 'nobody@example.test', name: '沒有班級（虛構）', uid: 'seed-nobody' },
  stranger: { sub: 'google-seed-stranger', email: 'stranger@example.test', name: '不在白名單（虛構）' },
};

let n = 0;
/** 新的白名單帳號（還沒有 principal）：每個測試各自一個，平行執行互不影響 */
export async function freshAccount(label) {
  n += 1;
  const id = `${label}-${process.pid}-${Date.now().toString(36)}-${n}`.toLowerCase();
  const email = `fresh.${id}@example.test`;
  await setAllowlist(email, 'active');
  return { sub: `google-${id}`, email, name: `新老師 ${n}（虛構）` };
}

export async function setAllowlist(email, status) {
  await adminDb.doc(`allowlist/${email}`).set({
    email, status, platformAdmin: false, note: 'E2E 虛構測資', addedBy: 'seed-admin', addedAt: Timestamp.now(), version: 1,
  });
}

export async function setPrincipalStatus(uid, status) {
  await adminDb.doc(`principals/${uid}`).update({ status });
}

/** 在使用者自己的空間放一個虛構班級（Admin SDK；模擬 M4 之後才有的建班） */
export async function addClass(uid, { classId = 'CLASS-E2E', name = 'E2E 班（虛構）' } = {}) {
  const w = `ws_${uid}`;
  await adminDb.doc(`workspaces/${w}/classes/${classId}`).set({
    workspaceId: w, classId, name, termId: '115-1', teachingRole: 'homeroom_teacher', subject: null, status: 'active', version: 1,
  });
  return { workspaceId: w, classId, name };
}

export async function principalByEmail(email) {
  const snap = await adminDb.collection('principals').where('email', '==', email).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function gotoApp(page, path = '/') {
  await page.goto(path);
  await expect(page.locator('#main')).not.toContainText('載入中…', { timeout: 15_000 });
}

/**
 * 在登入頁按「使用 Google 帳號登入」（測試建置以模擬的 Google 帳號取代彈出視窗）。
 * 「這是我的常用裝置」只在 remember === true 時由測試勾選；其他情況**不碰**勾選框，
 * 畫面的預設狀態由測試自己驗證（REV-031：helper 不得自動修正待驗證的介面狀態）。
 */
export async function signIn(page, account, { remember } = {}) {
  await page.evaluate((a) => window.__cmTest.useGoogleAccount(a), account);
  if (remember === true) await page.getByLabel('這是我的常用裝置').check();
  await page.getByRole('button', { name: '使用 Google 帳號登入' }).click();
}

export async function signInReady(page, account, options) {
  await signIn(page, account, options);
  await expect(page.getByTestId('account')).toContainText(account.email);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('正在確認帳號');
}

export const arm = (page, kind, fault, options = {}) =>
  page.evaluate(([k, f, o]) => { window.__cmTest.arm(k, f, o); }, [kind, fault, options]);

export const resultCard = (page) => page.locator('.result-card');

export async function noHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * 瀏覽器 storage：只允許 Firebase Auth 的登入憑證（CLAUDE.md 例外），不得有學生或班級資料。
 * IndexedDB：Firebase SDK（@firebase/app）會自行建立 `firebase-heartbeat-database`，只存「上次送出使用統計的日期」；
 * 這裡讀出全部內容回傳（heartbeat），由測試確認其中沒有任何帳號或資料。
 */
export async function browserStorage(page) {
  return page.evaluate(async () => {
    const dump = (s) => Object.fromEntries(Object.keys(s).map((k) => [k, s.getItem(k)]));
    const names = indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : [];
    const readAll = (name) => new Promise((resolve) => {
      const req = indexedDB.open(name);
      req.onsuccess = () => {
        const db = req.result;
        const stores = [...db.objectStoreNames];
        if (!stores.length) { db.close(); resolve({}); return; }
        const tx = db.transaction(stores, 'readonly');
        const out = {};
        let left = stores.length;
        for (const st of stores) {
          const g = tx.objectStore(st).getAll();
          g.onsuccess = () => { out[st] = g.result; if (--left === 0) { db.close(); resolve(out); } };
        }
      };
      req.onerror = () => resolve({ error: true });
    });
    const idb = {};
    for (const n of names) idb[n] = await readAll(n);
    return { local: dump(localStorage), session: dump(sessionStorage), cookie: document.cookie, indexedDB: names, idbContent: idb };
  });
}

/** IndexedDB 只能有 SDK 的使用統計日期 */
export function expectOnlySdkHeartbeat(s) {
  expect(s.indexedDB.filter((n) => n !== 'firebase-heartbeat-database')).toEqual([]);
  for (const store of Object.values(s.idbContent)) {
    for (const rows of Object.values(store)) {
      for (const row of rows) {
        expect(Object.keys(row).sort()).toEqual(['heartbeats', 'lastSentHeartbeatDate']);
        for (const hb of row.heartbeats) expect(Object.keys(hb).sort()).toEqual(['agent', 'date']);
      }
    }
  }
  expect(JSON.stringify(s.idbContent)).not.toMatch(/@|example\.test|workspaces|classes/);
}
