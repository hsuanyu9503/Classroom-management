// PR #6 第 2 輪獨立複驗（Reviewed Head e4a9b42）的 E2E 反例：可在 Emulator 上重現的生命週期競爭。
// A → B → C 的退役交錯只能以確定性 mock 驗證（test/unit/review-pr6-r2.test.js）。
import { expect, test } from '@playwright/test';
import { SEED, arm, freshAccount, gotoApp, principalByEmail, resultCard, setAllowlist, signIn, signInReady } from './helpers.js';

const signInButton = (page) => page.getByRole('button', { name: '使用 Google 帳號登入' });
const otherTabSignsIn = async (context, account) => {
  const other = await context.newPage();
  await gotoApp(other);
  await other.evaluate((b) => window.__cmTest.signInAs(b, true), account);
  return other;
};

test('REV-023-R2-A：舊實例結束失敗 → 不啟用新帳號、維持遮蔽；再試一次成功後才啟用', async ({ context, page }) => {
  await gotoApp(page);
  await signInReady(page, SEED.sc01, { remember: true });
  await page.evaluate(() => window.__cmTest.failNextTerminate('internal', 1));
  await otherTabSignsIn(context, SEED.a17);
  await expect(page.getByTestId('transition-failed')).toBeVisible();
  await expect(page.getByTestId('account')).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain(SEED.sc01.className);
  await page.waitForTimeout(500);
  await expect(page.getByTestId('account')).toHaveCount(0); // 仍未啟用
  await page.getByTestId('retry-cleanup').click();
  await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
});

test('REV-024-R2-A：重新登入時登出失敗兩次再成功 → 同一個帳號登入後原操作仍在，可查詢', async ({ page }) => {
  const acct = await freshAccount('r2reauth');
  await gotoApp(page);
  await arm(page, 'submit', 'loseResponse');
  await signIn(page, acct);
  const card = resultCard(page);
  await expect(card).toHaveAttribute('data-status', 'unknown');
  const opId = await card.getAttribute('data-operation-id');
  await setAllowlist(acct.email, 'revoked');
  await card.getByRole('button', { name: '重新送出同一操作' }).click();
  await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown_forbidden');
  await page.evaluate(() => window.__cmTest.failNextSignOut('auth/network-request-failed', 2));
  await resultCard(page).getByRole('button', { name: '重新登入' }).click();
  await expect(page.getByTestId('sign-out-failed')).toBeVisible();
  await page.getByTestId('retry-sign-out').click();
  await expect(page.getByTestId('sign-out-failed')).toBeVisible(); // 第二次也失敗
  await page.getByTestId('retry-sign-out').click();
  await expect(signInButton(page)).toBeVisible();
  await expect(page.locator('#main')).toContainText('可以查詢先前尚未確認的操作'); // 仍保留
  await setAllowlist(acct.email, 'active');
  await signIn(page, acct);
  await expect(resultCard(page)).toHaveAttribute('data-operation-id', opId);
  await resultCard(page).getByRole('button', { name: '查詢結果' }).click();
  await expect(resultCard(page)).toHaveAttribute('data-status', 'completed');
  expect((await principalByEmail(acct.email))[0].lastOperationId).toBe(opId);
});

test('REV-024-R2-B：A 確認登出、收尾期間另一分頁登入 B → 不把 B 登出，改為切換到 B', async ({ context, page }) => {
  await gotoApp(page);
  await signInReady(page, SEED.sc01, { remember: true });
  await page.evaluate(() => window.__cmTest.holdTerminate());
  await page.getByTestId('logout').click();
  await expect(page.getByTestId('transition')).toBeVisible();
  const other = await otherTabSignsIn(context, SEED.a17);
  await expect(other.getByTestId('account')).toContainText(SEED.a17.email);
  await page.evaluate(() => window.__cmTest.releaseTerminate());
  await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
  await page.waitForTimeout(500);
  await expect(other.getByTestId('account')).toContainText(SEED.a17.email); // 沒有被登出
  await expect(page.getByText('已登出。')).toHaveCount(0);
});

test('REV-024-R2-B：登出失敗後另一分頁登入 B → 切換到 B；不顯示登出失敗、B 沒有被登出', async ({ context, page }) => {
  await gotoApp(page);
  await signInReady(page, SEED.sc01, { remember: true });
  await page.evaluate(() => window.__cmTest.failNextSignOut('auth/network-request-failed', 1));
  await page.getByTestId('logout').click();
  await expect(page.getByTestId('sign-out-failed')).toBeVisible();
  const other = await otherTabSignsIn(context, SEED.a17);
  await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
  await expect(page.getByTestId('sign-out-failed')).toHaveCount(0);
  await expect(other.getByTestId('account')).toContainText(SEED.a17.email);
});

test('REV-030-R2：收尾卡住（送出未回應）時重新整理 → 保留「先前送出結果無法自動確認」的說明', async ({ context, page }) => {
  test.setTimeout(60_000);
  const acct = await freshAccount('r2stuck');
  await gotoApp(page);
  await arm(page, 'submit', 'hold');
  await signIn(page, acct, { remember: true });
  await expect(resultCard(page)).toHaveAttribute('data-status', 'sending');
  await otherTabSignsIn(context, SEED.a17);
  await expect(page.getByTestId('transition-stuck')).toBeVisible({ timeout: 15_000 });
  page.on('dialog', (d) => d.accept());
  await page.reload();
  await expect(page.getByTestId('after-reload')).toHaveText(/先前的送出結果無法自動確認，請以目前內容判斷。/);
  await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
  const state = await page.evaluate(() => JSON.stringify(window.history.state));
  expect(state).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}-4|ws_|seed-/); // 只有布林值
});

test('延遲 query：查詢中另一分頁登入 B → 立即遮蔽；查詢結束後才啟用 B', async ({ context, page }) => {
  const acct = await freshAccount('r2query');
  await gotoApp(page);
  await arm(page, 'submit', 'loseResponse');
  await signIn(page, acct, { remember: true });
  await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
  await arm(page, 'query', 'hold');
  await resultCard(page).getByRole('button', { name: '查詢結果' }).click();
  await expect(resultCard(page)).toHaveAttribute('data-tone', 'sending'); // 查詢中（狀態仍是 unknown）
  await otherTabSignsIn(context, SEED.a17);
  await expect(page.getByTestId('transition')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain(acct.email);
  await page.waitForTimeout(500);
  await expect(page.getByTestId('account')).toHaveCount(0);
  await page.evaluate(() => window.__cmTest.releaseAll());
  await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
});
