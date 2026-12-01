// P4 送出結果與測試注入（REV-021 正向：測試建置的注入點可用）：
// SPEC §5 第 10 項（回應遺失）、第 15 項（E2 離線、E3 額度用完）；HANDOFF §4.1 REV-013-R3 Gate。
// 用的送出是 A4 的「建立個人空間」（M3 唯一的受控寫入）；每個測試各自一個新的白名單帳號。
import { expect, test } from '@playwright/test';
import { SEED, arm, freshAccount, gotoApp, principalByEmail, resultCard, setAllowlist, signIn } from './helpers.js';

test('REV-021：測試建置有注入點與標記', async ({ page }) => {
  await gotoApp(page);
  const marker = await page.evaluate(() => window.__cmTest?.marker);
  expect(marker).toBe('__CM_TEST_FAULT_INJECTION__');
});

test('SPEC §5 第 10 項：提交已發生但回應遺失 → 結果尚未確認 → 查詢結果取得同一份收據 → 只有一次修改', async ({ page }) => {
  const acct = await freshAccount('lost');
  await gotoApp(page);
  await arm(page, 'submit', 'loseResponse');
  await signIn(page, acct);
  const card = resultCard(page);
  await expect(card).toHaveAttribute('data-status', 'unknown');
  await expect(card).toContainText('? 尚未確認');
  await expect(card).toContainText('送出結果尚未確認');
  await expect(card).not.toContainText('✓ 完成');
  await expect(card).toBeFocused(); // 送出後焦點移到結果區
  const opText = await card.locator('.result-small').innerText();
  const opId = opText.replace('操作編號：', '');
  // 伺服器上其實已經提交
  const [p] = await principalByEmail(acct.email);
  expect(p.lastOperationId).toBe(opId);
  await card.getByRole('button', { name: '查詢結果' }).click();
  await expect(card).toHaveAttribute('data-status', 'completed');
  await expect(card).toContainText('建立個人空間已完成（版本 1）');
  await expect(card).toContainText(`收據：${opId}`);
  await expect(page.getByTestId('activated')).toBeVisible();
  const after = await principalByEmail(acct.email);
  expect(after).toHaveLength(1);
  expect(after[0].version).toBe(1);
});

test('回應遺失後「重新送出同一操作」：已完成，不重複修改', async ({ page }) => {
  const acct = await freshAccount('resend');
  await gotoApp(page);
  await arm(page, 'submit', 'loseResponse');
  await signIn(page, acct);
  const card = resultCard(page);
  await expect(card).toHaveAttribute('data-status', 'unknown');
  await card.getByRole('button', { name: '重新送出同一操作' }).click();
  await expect(card).toHaveAttribute('data-status', 'completed');
  expect((await principalByEmail(acct.email))[0].version).toBe(1);
});

test.describe('SPEC §5 第 15 項', () => {
  test('E3：送出時額度用完 → 額度說明，結果尚未確認，不顯示成功', async ({ page }) => {
    const acct = await freshAccount('quota');
    await gotoApp(page);
    await arm(page, 'submit', 'quota');
    await signIn(page, acct);
    await expect(page.getByTestId('quota-banner')).toHaveText('今日免費用量已用完，請於台灣時間下午 4 點後再試');
    const card = resultCard(page);
    await expect(card).toHaveAttribute('data-status', 'unknown');
    await expect(card).toContainText('今日免費用量已用完');
    await expect(card).not.toContainText('完成（');
    await expect(page.getByTestId('activated')).toHaveCount(0);
    expect(await principalByEmail(acct.email)).toHaveLength(0);
  });

  test('E3：讀取時額度用完（確認帳號）→ 額度說明、可重新讀取', async ({ page }) => {
    await gotoApp(page);
    await arm(page, 'read', 'quota');
    await signIn(page, SEED.sc01);
    await expect(page.getByTestId('quota-banner')).toHaveText('今日免費用量已用完，請於台灣時間下午 4 點後再試');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('無法確認帳號');
    await page.getByRole('button', { name: '重新讀取' }).click();
    await expect(page.getByTestId('class-list')).toContainText(SEED.sc01.className);
    await expect(page.getByTestId('quota-banner')).toHaveCount(0);
  });

  test('E2：離線 → 持續提示、送出停用；恢復後提示重新讀取', async ({ context, page }) => {
    const acct = await freshAccount('offline');
    await gotoApp(page);
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct);
    const card = resultCard(page);
    await expect(card).toHaveAttribute('data-status', 'unknown');
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toHaveText('目前離線，無法送出修改');
    await expect(card.getByRole('button', { name: '重新送出同一操作' })).toBeDisabled();
    await expect(card.getByRole('button', { name: '查詢結果' })).toBeDisabled();
    await page.waitForTimeout(500);
    await expect(page.getByTestId('offline-banner')).toBeVisible(); // 持續顯示
    await context.setOffline(false);
    await expect(page.getByTestId('recovered-banner')).toContainText('已恢復連線，請重新讀取');
    await expect(card.getByRole('button', { name: '查詢結果' })).toBeEnabled();
    await card.getByRole('button', { name: '查詢結果' }).click();
    await expect(card).toHaveAttribute('data-status', 'completed');
  });

  test('E2：登入頁離線時登入按鈕停用', async ({ context, page }) => {
    await gotoApp(page);
    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeDisabled();
    await context.setOffline(false);
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeEnabled();
  });
});

test.describe('REV-013-R3 Gate：登入生命週期', () => {
  /** 結果不明 → 白名單撤銷 → 重送被拒 → 目前無法存取 */
  async function unknownThenForbidden(page, acct) {
    await gotoApp(page);
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct);
    const card = resultCard(page);
    await expect(card).toHaveAttribute('data-status', 'unknown');
    const opId = (await card.locator('.result-small').innerText()).replace('操作編號：', '');
    await setAllowlist(acct.email, 'revoked');
    await card.getByRole('button', { name: '重新送出同一操作' }).click();
    await expect(card).toHaveAttribute('data-status', 'unknown_forbidden');
    await expect(card).toContainText('先前的送出結果尚未確認，目前無法存取');
    return opId;
  }

  test('同帳號重新登入：保留結果尚未確認的操作，可以查詢（SPEC §4.3 第 6 點、§5 第 11 項）', async ({ page }) => {
    const acct = await freshAccount('reauth');
    const opId = await unknownThenForbidden(page, acct);
    await resultCard(page).getByRole('button', { name: '重新登入' }).click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    // REV-032：提示同一個帳號，但不向下一位使用者揭露完整 email
    await expect(page.locator('#main')).toContainText(`以同一個帳號（${acct.email.slice(0, 1)}•••@example.test）重新登入後，可以查詢先前尚未確認的操作`);
    await expect(page.locator('#main')).not.toContainText(acct.email);
    await expect(resultCard(page)).toHaveCount(0); // 登出期間不顯示
    await setAllowlist(acct.email, 'active'); // 管理者恢復
    await signIn(page, acct);
    const card = resultCard(page);
    await expect(card).toHaveAttribute('data-operation-id', opId); // 同一個操作
    await expect(card).toHaveAttribute('data-status', 'unknown_forbidden');
    const snap = await page.evaluate(() => window.__cmTest.snapshot());
    expect(snap.operations.map((o) => o.id)).toEqual([opId]);
    await expect(card).toContainText('你已重新登入同一個帳號');
    await card.getByRole('button', { name: '查詢結果' }).click();
    await expect(card).toHaveAttribute('data-status', 'completed');
    await expect(card).toContainText(`收據：${opId}`);
    await expect(page.getByRole('heading', { level: 1, name: '我的班級' })).toBeVisible();
    const p = await principalByEmail(acct.email);
    expect(p).toHaveLength(1);
    expect(p[0].lastOperationId).toBe(opId);
  });

  test('重新登入時換成其他帳號：前一個帳號的操作全部清除，畫面與記憶體沒有殘留', async ({ page }) => {
    const acct = await freshAccount('switch');
    const opId = await unknownThenForbidden(page, acct);
    await resultCard(page).getByRole('button', { name: '重新登入' }).click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await signIn(page, SEED.sc01);
    await expect(page.getByTestId('class-list')).toContainText(SEED.sc01.className);
    await expect(page.getByText('已切換帳號：先前帳號的資料與尚未確認的操作已清除。')).toBeVisible();
    await expect(resultCard(page)).toHaveCount(0);
    const mem = JSON.stringify(await page.evaluate(() => window.__cmTest.snapshot()));
    expect(mem).not.toContain(opId);
    expect(mem).not.toContain(acct.email);
  });

  test('送出中按登出：等送出結果回來才登出；結果尚未確認時先確認（返回＝不登出）', async ({ page }) => {
    const acct = await freshAccount('logout');
    await gotoApp(page);
    await arm(page, 'submit', 'hold');
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct);
    const card = resultCard(page);
    await expect(card).toHaveAttribute('data-status', 'sending');
    const logout = page.getByTestId('logout');
    await logout.click();
    await expect(logout).toHaveText('登出中…');
    await expect(logout).toBeDisabled();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('account')).toContainText(acct.email); // 還沒登出
    await page.evaluate(() => window.__cmTest.releaseAll());
    const dialog = page.getByRole('dialog', { name: '還有結果尚未確認的操作' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('有 1 個操作的送出結果尚未確認');
    await expect(dialog.getByRole('button', { name: '返回' })).toBeFocused();
    await page.keyboard.press('Escape'); // 返回＝不登出
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('account')).toContainText(acct.email);
    await expect(card).toHaveAttribute('data-status', 'unknown');
    await page.getByTestId('logout').click();
    await page.getByRole('dialog').getByRole('button', { name: '仍要登出' }).click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await expect(page.getByText('已登出。')).toBeVisible();
    const mem = await page.evaluate(() => window.__cmTest.snapshot());
    expect(mem.operations).toEqual([]);
    expect(mem.held).toBeNull();
    // 同一個帳號再登入：舊操作已退役，不會被當成首次操作重送（建立新的操作，伺服器只有一次修改）
    await signIn(page, acct);
    await expect(page.getByRole('heading', { level: 1, name: '我的班級' })).toBeVisible();
    expect((await principalByEmail(acct.email))[0].version).toBe(1);
  });

  test('送出中按登出、結果已完成：等結果回來後直接登出（不需要確認）', async ({ page }) => {
    const acct = await freshAccount('logout2');
    await gotoApp(page);
    await arm(page, 'submit', 'hold');
    await signIn(page, acct);
    await expect(resultCard(page)).toHaveAttribute('data-status', 'sending');
    await page.getByTestId('logout').click();
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await principalByEmail(acct.email))[0].version).toBe(1);
  });
});
