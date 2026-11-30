import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// docs/DESIGN.md §3 的四種驗收尺寸。
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'classroom', width: 1024, height: 768 },
];

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR;
if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });

for (const vp of VIEWPORTS) {
  test(`M0 骨架頁在 ${vp.name}（${vp.width}×${vp.height}）可載入、無水平溢出`, async ({ page }) => {
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');

    await expect(page).toHaveTitle('Classroom Management');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant');
    await expect(page.getByRole('status')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByRole('status')).toHaveText('網站骨架已就緒，功能尚未提供。');
    // 開發環境標示永遠可見（DESIGN §3）
    await expect(page.getByRole('note')).toHaveText('開發環境｜虛構資料');
    await expect(page.getByText('暫定色票')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // 不寫入 localStorage／sessionStorage／cookie（M0 尚未登入，Firebase Auth 也不應寫入）
    const storage = await page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      session: Object.keys(window.sessionStorage),
      cookie: document.cookie,
    }));
    expect(storage).toEqual({ local: [], session: [], cookie: '' });

    expect(consoleErrors).toEqual([]);

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/m0-${vp.name}-${vp.width}x${vp.height}.png`, fullPage: true });
    }
  });
}

test('開發伺服器只提供 Emulator 設定（demo- 專案）', async ({ request }) => {
  const res = await request.get('/firebase-config.json');
  expect(res.ok()).toBeTruthy();
  expect(res.headers()['cache-control']).toBe('no-store');
  const body = await res.json();
  expect(body.projectId.startsWith('demo-')).toBe(true);
  expect(body.emulators.auth.host).toBe('127.0.0.1');
});

test('鍵盤：頁面沒有可聚焦的假按鈕', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('status')).toHaveAttribute('data-state', 'ready');
  // M0 沒有任何功能：不應有按鈕、連結或表單元件（SPEC §3 第 6 點：不提供假按鈕）。
  await expect(page.locator('button, a[href], input, select, textarea, [tabindex]')).toHaveCount(0);
  await page.keyboard.press('Tab');
  const active = await page.evaluate(() => document.activeElement?.tagName);
  expect(active).toBe('BODY');
});
