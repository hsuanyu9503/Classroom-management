// REV-028：以實際的測試建置產物（npm run build:e2e → dist-e2e/，vite preview）驗證：
//   - 正向：注入點可用，完成回應遺失（SPEC §5 第 10 項）與額度用完（第 15 項）；
//   - 負向：虛構的非 demo- 設定一律拒絕啟動，沒有任何連到 Google／Firebase 正式服務的請求。
import { expect, test } from '@playwright/test';
import { arm, freshAccount, gotoApp, principalByEmail, resultCard, signIn } from './helpers.js';

test('dist-e2e：回應遺失 → 結果尚未確認 → 查詢結果 → 只有一次修改', async ({ page }) => {
  const acct = await freshAccount('dist-lost');
  await gotoApp(page);
  expect(await page.evaluate(() => window.__cmTest?.marker)).toBe('__CM_TEST_FAULT_INJECTION__');
  await arm(page, 'submit', 'loseResponse');
  await signIn(page, acct);
  await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
  await resultCard(page).getByRole('button', { name: '查詢結果' }).click();
  await expect(resultCard(page)).toHaveAttribute('data-status', 'completed');
  expect((await principalByEmail(acct.email))[0].version).toBe(1);
});

test('dist-e2e：額度用完 → E3，不顯示成功', async ({ page }) => {
  const acct = await freshAccount('dist-quota');
  await gotoApp(page);
  await arm(page, 'submit', 'quota');
  await signIn(page, acct);
  await expect(page.getByTestId('quota-banner')).toHaveText('今日免費用量已用完，請於台灣時間下午 4 點後再試');
  await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
  expect(await principalByEmail(acct.email)).toHaveLength(0);
});

test('dist-e2e：虛構的非 demo- 設定 → 拒絕啟動，沒有注入點，也沒有連到正式服務', async ({ page }) => {
  const external = [];
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') external.push(r.url());
  });
  await page.route('**/firebase-config.json', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ apiKey: 'fake-key', authDomain: 'fake-prod.example.test', projectId: 'fake-prod-project' }),
  }));
  await page.goto('/');
  await expect(page.locator('#app-status')).toHaveText(/無法啟動：開發環境只能使用 demo- 開頭的 Emulator 專案/);
  expect(await page.evaluate(() => typeof window.__cmTest)).toBe('undefined');
  await page.waitForTimeout(500);
  expect(external).toEqual([]);
});
