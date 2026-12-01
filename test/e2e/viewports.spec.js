// 介面驗收（SPEC §5「介面」、DESIGN §3、§6）：四種尺寸都沒有水平溢出；SCREENSHOT_DIR 有設定時存截圖。
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SEED, arm, freshAccount, gotoApp, noHorizontalOverflow, resultCard, signIn, signInReady } from './helpers.js';

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'classroom', width: 1024, height: 768 },
];
const DIR = process.env.SCREENSHOT_DIR;
if (DIR) mkdirSync(DIR, { recursive: true });

async function shot(page, vp, name) {
  await noHorizontalOverflow(page);
  await expect(page.getByText('暫定色票')).toBeVisible();
  if (DIR) await page.screenshot({ path: `${DIR}/m3-${name}-${vp.name}-${vp.width}x${vp.height}.png`, fullPage: true });
}

for (const vp of VIEWPORTS) {
  test.describe(`${vp.name}（${vp.width}×${vp.height}）`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('A1 登入（含登入失敗說明）、A3 尚未開通', async ({ page }) => {
      await gotoApp(page);
      await shot(page, vp, 'a1-signin');
      await page.evaluate(() => window.__cmTest.failNextSignIn('auth/popup-blocked'));
      await page.getByRole('button', { name: '使用 Google 帳號登入' }).click();
      await expect(page.getByTestId('signin-error')).toBeVisible();
      await shot(page, vp, 'a1-error');
      await signIn(page, SEED.stranger);
      await expect(page.getByTestId('not-activated')).toBeVisible();
      await shot(page, vp, 'a3-not-activated');
    });

    test('A4 第一次登入（結果尚未確認 → 已完成）、E3 額度用完', async ({ page }) => {
      await gotoApp(page);
      await arm(page, 'submit', 'loseResponse');
      await signIn(page, await freshAccount(`vp-${vp.name}`));
      await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
      await shot(page, vp, 'p4-unknown');
      await resultCard(page).getByRole('button', { name: '查詢結果' }).click();
      await expect(page.getByTestId('activated')).toBeVisible();
      await shot(page, vp, 'a4-activated');
    });

    test('E3 額度用完', async ({ page }) => {
      await gotoApp(page);
      await arm(page, 'submit', 'quota');
      await signIn(page, await freshAccount(`vpq-${vp.name}`));
      await expect(page.getByTestId('quota-banner')).toBeVisible();
      await shot(page, vp, 'e3-quota');
    });

    test('我的班級、班級切換、E1 無法存取、E2 離線、登出確認', async ({ context, page }) => {
      await gotoApp(page);
      await signInReady(page, SEED.multi);
      await expect(page.getByTestId('class-list')).toBeVisible();
      await shot(page, vp, 'home-classes');
      await page.getByLabel('目前班級').selectOption({ label: '803（115-1）' });
      await expect(page.getByTestId('class-view')).toBeVisible();
      await shot(page, vp, 'class-view');
      await page.goto(`/#/classes/${SEED.sc01.workspaceId}/${SEED.sc01.classId}`);
      await expect(page.getByTestId('inaccessible')).toBeVisible();
      await shot(page, vp, 'e1-inaccessible');
      await context.setOffline(true);
      await expect(page.getByTestId('offline-banner')).toBeVisible();
      await shot(page, vp, 'e2-offline');
      await context.setOffline(false);
      await expect(page.getByTestId('recovered-banner')).toBeVisible();
    });

    test('PR #6 第 1 輪新增的畫面：轉換中（實例結束延遲）、登出沒有完成、重新整理後的說明', async ({ page }) => {
      await gotoApp(page);
      await signInReady(page, SEED.sc01);
      await page.evaluate(() => { window.__cmTest.holdTerminate(); window.__cmTest.failNextSignOut('auth/network-request-failed'); });
      await page.getByTestId('logout').click();
      await expect(page.getByTestId('transition')).toBeVisible();
      await shot(page, vp, 'transition');
      await page.evaluate(() => window.__cmTest.releaseTerminate());
      await expect(page.getByTestId('sign-out-failed')).toBeVisible();
      await shot(page, vp, 'sign-out-failed');
      await page.getByTestId('retry-sign-out').click();
      await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
      await arm(page, 'submit', 'quota');
      await signIn(page, await freshAccount(`vpr-${vp.name}`));
      await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
      page.on('dialog', (d) => d.accept());
      await page.reload();
      await expect(page.getByTestId('bootstrap-manual')).toBeVisible();
      await shot(page, vp, 'after-reload');
    });

    test('登出確認對話框（有結果尚未確認的操作）', async ({ page }) => {
      await gotoApp(page);
      await arm(page, 'submit', 'loseResponse');
      await signIn(page, await freshAccount(`vpd-${vp.name}`));
      await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
      await page.getByTestId('logout').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('第一次登入'); // 登出中畫面維持原狀
      await shot(page, vp, 'logout-confirm');
    });
  });
}
