// M5 E2E 的共用操作（畫面操作；虛構資料）。m5.spec.js 與 review-pr15-*.spec.js 共用。
import { expect } from '@playwright/test';
import { adminDb } from './helpers.js';
import { createClass, newTeacher, settled } from './m4-helpers.js';

export const io = (page) => page.evaluate(() => window.__cmTest.ioCount());

/** 新老師＋一個班；回傳空間、班級 ID 與名冊網址 */
export async function teacherWithClass(page, label, name = '701（虛構）', opts) {
  const t = await newTeacher(page, label, opts);
  await createClass(page, { name });
  const snap = await adminDb.collection(`workspaces/${t.w}/classes`).get();
  const c = snap.docs.find((d) => d.data().name === name).id;
  return { ...t, c, roster: `/#/classes/${t.w}/${c}/roster`, importUrl: `/#/classes/${t.w}/${c}/roster/import` };
}
export const students = async (w) => (await adminDb.collection(`workspaces/${w}/students`).get()).docs.map((d) => d.data());
export const enrollments = async (w, c) => (await adminDb.collection(`workspaces/${w}/enrollments`).where('classId', '==', c).get()).docs.map((d) => d.data());
export const rosterVersion = async (w, c) => (await adminDb.doc(`workspaces/${w}/classes/${c}/meta/roster`).get()).data()?.version ?? 0;

export async function pasteImport(page, url, text) {
  await page.goto(url);
  await settled(page);
  await page.getByLabel(/或貼上名冊/).fill(text);
  await page.getByTestId('import-read-paste').click();
  await expect(page.getByTestId('import-mapping')).toBeVisible();
  await page.getByTestId('import-preview').click();
  await expect(page.getByTestId('import-preview-form')).toBeVisible();
}
export async function uploadImport(page, url, name, buffer, mimeType = 'text/csv') {
  await page.goto(url);
  await settled(page);
  await page.getByLabel('名冊檔案（.xlsx、.csv）').setInputFiles({ name, mimeType, buffer });
  await page.getByTestId('import-read-file').click();
  await expect(page.getByTestId('import-mapping')).toBeVisible();
}
export const lines = (n, from = 1, num = (i) => `S${String(i).padStart(5, '0')}`) =>
  Array.from({ length: n }, (_, i) => `${from + i}\t虛構學生${from + i}\t${num(from + i)}`).join('\n');

/** 以管理身分直接加入一位在籍學生（模擬其他裝置），名冊版本 +1 */
export async function otherDevice(w, c, seatNo, name = '其他裝置（虛構）') {
  const sid = `S-other-${seatNo}-${Date.now()}`;
  const eid = `E-other-${seatNo}-${Date.now()}`;
  await adminDb.doc(`workspaces/${w}/students/${sid}`).set({ studentId: sid, workspaceId: w, displayName: name, studentNumber: null, status: 'active', createdAt: new Date(), createdBy: 'x', version: 1, lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
  await adminDb.doc(`workspaces/${w}/enrollments/${eid}`).set({ enrollmentId: eid, workspaceId: w, classId: c, studentId: sid, seatNo, status: 'active', validFrom: new Date(), validToExclusive: null, version: 1, createdBy: 'x', lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
  const ref = adminDb.doc(`workspaces/${w}/classes/${c}/meta/roster`);
  const cur = (await ref.get()).data();
  await ref.set({ workspaceId: w, classId: c, version: (cur?.version ?? 0) + 1, lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
}

