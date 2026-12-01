// REV-021 負向：正式建置（vite build，mode production）不含測試注入點，也無法開啟。
import { expect, test } from '@playwright/test';

test('正式建置：沒有 __cmTest、載入的程式不含注入標記與注入模組', async ({ page }) => {
  const scripts = [];
  page.on('response', async (res) => {
    if (res.url().endsWith('.js')) scripts.push({ url: res.url(), body: await res.text() });
  });
  await page.goto('/?faults=1#/');
  await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
  expect(await page.evaluate(() => typeof window.__cmTest)).toBe('undefined');
  expect(scripts.length).toBeGreaterThan(0);
  for (const s of scripts) {
    expect(s.body, s.url).not.toContain('__CM_TEST_FAULT_INJECTION__');
    expect(s.body, s.url).not.toContain('__cmTest');
    expect(s.url).not.toContain('e2e-hooks');
  }
});

test('開發與 preview 伺服器只提供 Emulator 設定（demo- 專案）', async ({ request }) => {
  const res = await request.get('/firebase-config.json');
  expect(res.ok()).toBeTruthy();
  expect(res.headers()['cache-control']).toBe('no-store');
  const body = await res.json();
  expect(body.projectId.startsWith('demo-')).toBe(true);
  expect(body.emulators.auth.host).toBe('127.0.0.1');
});
