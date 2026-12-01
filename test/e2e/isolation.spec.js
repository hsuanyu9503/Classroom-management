// SPEC §5 第 12 項（沒有權限與不存在相同）、第 13 項（帳號隔離）。
import { expect, test } from '@playwright/test';
import { SEED, browserStorage, expectOnlySdkHeartbeat, gotoApp, signInReady } from './helpers.js';

test('SPEC §5 第 12 項：別人的班級與不存在的班級，畫面完全相同（E1）', async ({ page }) => {
  await gotoApp(page);
  await signInReady(page, SEED.sc01);
  const views = [];
  for (const path of [
    `/#/classes/${SEED.a17.workspaceId}/${SEED.a17.classId}`, // 別人的班級（沒有權限）
    `/#/classes/${SEED.sc01.workspaceId}/CLASS-NOT-EXIST`, // 自己空間中不存在的班級
    '/#/classes/WS-NOT-EXIST/CLASS-NOT-EXIST', // 不存在的空間
    '/#/classes/WS-SC01/bad%2Fid', // 不合法的 ID
  ]) {
    await page.goto(path);
    const e1 = page.getByTestId('inaccessible');
    await expect(e1).toBeVisible();
    views.push(await e1.innerHTML());
  }
  expect(new Set(views).size).toBe(1);
  await expect(page.getByTestId('inaccessible')).toContainText('這個頁面不存在，或你沒有權限查看。');
  await expect(page.locator('body')).not.toContainText(SEED.a17.className);
  // 自己的班級可以看
  await page.goto(`/#/classes/${SEED.sc01.workspaceId}/${SEED.sc01.classId}`);
  await expect(page.getByTestId('class-view')).toContainText(SEED.sc01.className);
});

test('SPEC §5 第 13 項：A 查看班級後登出、B 登入：畫面、記憶體、storage 都沒有 A 的資料', async ({ page }) => {
  await gotoApp(page);
  await signInReady(page, SEED.sc01, { remember: true });
  await page.getByRole('link', { name: new RegExp(SEED.sc01.className) }).click();
  await expect(page.getByTestId('class-view')).toContainText(SEED.sc01.className);
  const before = JSON.stringify(await page.evaluate(() => window.__cmTest.snapshot()));
  expect(before).toContain(SEED.sc01.email);

  await page.getByRole('button', { name: '登出' }).click();
  await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
  expect(page.url()).not.toContain(SEED.sc01.classId); // 網址也不留前一個帳號的班級
  // 登出後：storage 中沒有任何登入或資料
  const out = await browserStorage(page);
  expect({ local: out.local, session: out.session, cookie: out.cookie }).toEqual({ local: {}, session: {}, cookie: '' });
  expectOnlySdkHeartbeat(out);

  await signInReady(page, SEED.a17);
  await expect(page.getByTestId('class-list')).toContainText(SEED.a17.className);
  const body = await page.locator('body').innerText();
  for (const s of [SEED.sc01.className, SEED.sc01.email, SEED.sc01.name]) expect(body).not.toContain(s);
  // 記憶體：工作階段狀態沒有 A 的任何資料
  const mem = JSON.stringify(await page.evaluate(() => window.__cmTest.snapshot()));
  for (const s of [SEED.sc01.className, SEED.sc01.email, SEED.sc01.uid, SEED.sc01.workspaceId, SEED.sc01.classId]) expect(mem).not.toContain(s);
  // A 的班級網址：B 看到無法存取
  await page.goto(`/#/classes/${SEED.sc01.workspaceId}/${SEED.sc01.classId}`);
  await expect(page.getByTestId('inaccessible')).toBeVisible();
  // storage：只有 B 的 Firebase Auth 登入憑證，沒有班級或學生資料
  const s = await browserStorage(page);
  const all = JSON.stringify({ local: s.local, session: s.session });
  expect(Object.keys(s.local).concat(Object.keys(s.session)).every((k) => k.startsWith('firebase:authUser:'))).toBe(true);
  for (const x of [SEED.sc01.email, SEED.sc01.className, SEED.a17.className, '606']) expect(all).not.toContain(x);
  expect(s.cookie).toBe('');
  expectOnlySdkHeartbeat(s);
});

test('帳號列：目前帳號（名稱＋email）、目前班級、登出永遠可見；開發環境標示', async ({ page }) => {
  await gotoApp(page);
  await signInReady(page, SEED.multi);
  const bar = page.locator('.account-bar');
  await expect(bar).toContainText(SEED.multi.name);
  await expect(bar).toContainText(SEED.multi.email);
  await expect(bar.getByLabel('目前班級')).toBeVisible();
  await expect(bar.getByRole('button', { name: '登出' })).toBeVisible();
  await expect(page.getByRole('note')).toHaveText('開發環境｜虛構資料');
  // 切換班級後：資料換成另一班
  await bar.getByLabel('目前班級').selectOption({ label: '701（115-1）' });
  await expect(page.getByTestId('class-view')).toContainText('導師班');
  await bar.getByLabel('目前班級').selectOption({ label: '803（115-1）' });
  await expect(page.getByTestId('class-view')).toContainText('科任班');
  await expect(page.getByTestId('class-view')).not.toContainText('導師班');
});
