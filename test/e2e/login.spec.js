// SPEC §5 第 1、2 項；SPEC §4.2 第 2 點（D-43 登入保留方式）；A1、A3、A4；鍵盤操作。
import { expect, test } from '@playwright/test';
import { SEED, browserStorage, expectOnlySdkHeartbeat, freshAccount, gotoApp, principalByEmail, resultCard, signIn, signInReady } from './helpers.js';

test.describe('SPEC §5 第 1 項：未登入一律回到 A1；登入取消或失敗有說明且可重試', () => {
  for (const path of ['/', '/#/classes/WS-SC01/CLASS-606-SC01', '/#/不存在的頁面']) {
    test(`未登入開啟 ${path} → 登入頁，不顯示任何資料`, async ({ page }) => {
      await gotoApp(page, path);
      await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
      await expect(page.getByLabel('這是我的常用裝置')).not.toBeChecked(); // D-43：預設不勾
      await expect(page.getByTestId('account')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText('SC01 606');
      await expect(page.getByRole('note')).toHaveText('開發環境｜虛構資料');
    });
  }

  test('登入取消 → 說明；彈窗被擋 → 說明如何允許；網路錯誤 → 說明；之後重試成功', async ({ page }) => {
    await gotoApp(page);
    const button = page.getByRole('button', { name: '使用 Google 帳號登入' });
    for (const [code, title] of [
      ['auth/popup-closed-by-user', '已取消登入'],
      ['auth/popup-blocked', '登入視窗被瀏覽器阻擋'], // 說明中含「一律允許」
      ['auth/network-request-failed', '無法連線'],
    ]) {
      await page.evaluate((c) => window.__cmTest.failNextSignIn(c), code);
      await button.click();
      await expect(page.getByTestId('signin-error')).toContainText(title);
      await expect(button).toBeEnabled();
    }
    await signInReady(page, SEED.sc01);
    await expect(page.getByTestId('signin-error')).toHaveCount(0);
  });
});

test.describe('SPEC §5 第 2 項：白名單', () => {
  test('不在白名單 → A3（含 email）＋登出；直接以 SDK 讀寫任何資料都被拒絕', async ({ page }) => {
    await gotoApp(page);
    await signIn(page, SEED.stranger);
    const a3 = page.getByTestId('not-activated');
    await expect(a3).toContainText('這個帳號（stranger@example.test）尚未開通，請聯絡管理者。');
    await expect(a3.getByRole('button', { name: '登出' })).toBeVisible();
    const probe = await page.evaluate(() => window.__cmTest.probe());
    for (const [k, v] of Object.entries(probe)) expect(v, k).toBe('permission-denied');
    expect(Object.keys(probe).length).toBeGreaterThanOrEqual(10);
    await a3.getByRole('button', { name: '登出' }).click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await expect(page.getByText('已登出。')).toBeVisible();
  });

  test('白名單內第一次登入 → 自動建立個人空間（A4）→「已開通，現在可以建立班級」', async ({ page }) => {
    const acct = await freshAccount('a4');
    await gotoApp(page);
    await signIn(page, acct);
    await expect(page.getByTestId('activated')).toHaveText('已開通，現在可以建立班級。');
    await expect(resultCard(page)).toContainText('✓ 完成');
    await expect(resultCard(page)).toContainText('建立個人空間已完成（版本 1）');
    await expect(page.getByTestId('no-classes')).toBeVisible();
    const [p] = await principalByEmail(acct.email);
    expect(p.homeWorkspaceId).toBe(`ws_${p.id}`);
    expect(p.version).toBe(1);
    // 重新整理：仍登入（同一個分頁）、不會再建立
    await page.reload();
    await expect(page.getByTestId('account')).toContainText(acct.email);
    await expect(page.getByRole('heading', { level: 1, name: '我的班級' })).toBeVisible();
    expect((await principalByEmail(acct.email))[0].version).toBe(1);
  });
});

test.describe('SPEC §4.2 第 2 點（D-43）：登入保留方式', () => {
  test('未勾選：登入只存在這個分頁（sessionStorage），新分頁需要重新登入；不保存資料', async ({ context, page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01, { remember: false });
    const s = await browserStorage(page);
    expect(Object.keys(s.local)).toEqual([]);
    expect(Object.keys(s.session)).toEqual(['firebase:authUser:demo-api-key:[DEFAULT]']);
    expect(s.cookie).toBe('');
    expectOnlySdkHeartbeat(s);
    const other = await context.newPage();
    await gotoApp(other);
    await expect(other.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
  });

  test('勾選「這是我的常用裝置」：登入保存在瀏覽器（localStorage），新分頁仍是登入狀態', async ({ context, page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01, { remember: true });
    const s = await browserStorage(page);
    expect(Object.keys(s.local)).toEqual(['firebase:authUser:demo-api-key:[DEFAULT]']);
    expect(Object.keys(s.session)).toEqual([]);
    expectOnlySdkHeartbeat(s);
    const other = await context.newPage();
    await gotoApp(other);
    await expect(other.getByTestId('account')).toContainText(SEED.sc01.email);
  });
});

test.describe('鍵盤操作', () => {
  test('只用鍵盤：勾選常用裝置 → 登入 → 切換班級 → 登出；焦點看得見', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate((a) => window.__cmTest.useGoogleAccount(a), SEED.multi);
    await page.keyboard.press('Tab'); // 跳到主要內容
    await expect(page.getByRole('link', { name: '跳到主要內容' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('這是我的常用裝置')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByLabel('這是我的常用裝置')).toBeChecked();
    await page.keyboard.press('Tab');
    const signin = page.getByRole('button', { name: '使用 Google 帳號登入' });
    await expect(signin).toBeFocused();
    const outline = await signin.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('account')).toContainText(SEED.multi.email);
    await expect(page.getByTestId('class-list')).toBeVisible();
    // 帳號列的班級切換：鍵盤選擇
    const select = page.getByLabel('目前班級');
    await select.focus();
    await select.selectOption({ label: '803（115-1）' });
    await expect(page.getByTestId('class-view')).toContainText('英語');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('803');
    // 班級清單的連結可以用 Tab 與 Enter 進入
    await page.goto('/#/');
    await expect(page.getByTestId('class-list')).toBeVisible();
    await page.getByRole('link', { name: /701/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('701');
    const logout = page.getByRole('button', { name: '登出' });
    await logout.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
  });
});
