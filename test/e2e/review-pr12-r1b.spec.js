// PR #12 第 1 輪審查（REV-036、REV-037、REV-038、REV-041）的 E2E：序列的 P4 與生命週期、重新整理標記、0 節。
// 全部經畫面操作；帳號為虛構（example.test）。同時核對 DOM、I/O 次數、伺服器版本與收據。
import { expect, test } from '@playwright/test';
import { adminDb, arm, freshAccount, gotoApp, principalByEmail, setAllowlist, signIn } from './helpers.js';
import { card, createClass, done, newTeacher, setCells, setTerm, settled } from './m4-helpers.js';

const io = (page) => page.evaluate(() => window.__cmTest.ioCount());
const slot = async (w, key) => (await adminDb.doc(`workspaces/${w}/timetables/115-1/slots/${key}`).get()).data();
const receipt = async (w, id) => (await adminDb.doc(`workspaces/${w}/operationReceipts/${id}`).get()).data();

/** 3 格課表：第 2 格提交後回應遺失 → 第 2 格「尚未確認」 */
async function unknownSecondCell(page, label, opts) {
  const t = await newTeacher(page, label, opts);
  await createClass(page, { name: '701（虛構）' });
  await setTerm(page);
  await arm(page, 'submit', 'loseResponse', { skip: 1 });
  await setCells(page, [{ key: '1-1', className: '701（虛構）', subject: '國文' }, { key: '1-2', className: '701（虛構）', subject: '數學' }, { key: '1-3', className: '701（虛構）', subject: '自然' }]);
  const c = card(page);
  await expect(c.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'unknown');
  await expect(c.locator('li[data-step="1-3"]')).toHaveAttribute('data-status', 'completed');
  // 第 2 格的操作編號：伺服器上的收據（提交已發生，只是回應遺失）
  const rs = (await adminDb.collection(`workspaces/${t.w}/operationReceipts`).get()).docs.map((d) => d.data());
  const opId = rs.find((x) => x.commandType === 'timetableSlot.set' && x.intent.slotKey === '1-2').operationId;
  return { ...t, opId };
}

test.describe('REV-036／REV-041：序列的結果尚未確認、目前無法存取', () => {
  test('白名單撤銷 → 續傳的查詢被拒 → 只有「重新登入」；同帳號重新登入後以原操作編號查詢，不重送、只修改一次', async ({ page }) => {
    const { acct, w, opId } = await unknownSecondCell(page, 'r36');
    const c = card(page);
    // 完成的步驟顯示版本與收據（REV-036）
    await expect(c.locator('li[data-step="1-1"]')).toContainText('（版本 1）');
    await expect(c.locator('li[data-step="1-1"] .result-small')).toContainText('收據：');
    await setAllowlist(acct.email, 'revoked');
    await c.getByRole('button', { name: '查詢並續傳' }).click();
    await expect(c.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'unknown_forbidden');
    await expect(c).toHaveAttribute('data-status', 'unknown_forbidden');
    await expect(c.locator('[data-action]')).toHaveCount(1);
    await expect(c.getByRole('button', { name: '重新登入' })).toBeVisible();
    await expect(c).not.toContainText('全部完成');
    const before = await io(page);
    await c.getByRole('button', { name: '重新登入' }).click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await expect(page.locator('.result-card')).toHaveCount(0); // 登出期間不顯示
    await setAllowlist(acct.email, 'active');
    // 「今天」固定在學期外：首頁的今天的課不讀 115-1 的課表（否則首頁就讀到了這個序列修改的資料，算重新讀取；REV-036-R3-C）
    await page.evaluate(() => window.__cmTest.setToday('2027-01-25'));
    await signIn(page, acct);
    const back = card(page);
    await expect(back.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'unknown_forbidden');
    await expect(back.locator('li[data-step="1-2"] .result-small')).toContainText(opId); // 原操作保留
    await back.getByRole('button', { name: '查詢並續傳' }).click();
    await expect(back.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'completed');
    await expect(back).toHaveAttribute('data-status', 'completed');
    const after = await io(page);
    expect(after.submit).toBe(before.submit); // 沒有重送
    expect(after.query).toBeGreaterThan(before.query);
    expect((await slot(w, '1-2')).version).toBe(1); // 只有一次修改
    expect((await receipt(w, opId)).status).toBe('committed');
    // 寫入結果與重新讀取分開；首頁沒有讀到 115-1 的課表＝還沒重新讀取修改的資料（REV-036-R2-C、R3-C），回到原頁面才重新讀取
    await expect(back.getByTestId('seq-reread')).toContainText('不是這個操作修改的頁面');
    await back.getByRole('link', { name: '回到原頁面' }).click();
    await settled(page);
    await expect(card(page).getByTestId('seq-reread')).toContainText('已重新讀取最新內容');
  });

  test('多格序列回應遺失 → 被動登出（其他分頁登出）→ 同帳號登入 → 查詢原收據；沒有重送', async ({ context, page }) => {
    const { acct, w, opId } = await unknownSecondCell(page, 'r41p', { remember: true }); // 常用裝置：其他分頁共用登入
    const before = await io(page);
    const other = await context.newPage();
    await gotoApp(other);
    await other.getByTestId('logout').click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await other.close();
    await signIn(page, acct);
    const c = card(page);
    await expect(c.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'unknown');
    await c.getByRole('button', { name: '查詢並續傳' }).click();
    await expect(c).toHaveAttribute('data-status', 'completed');
    const after = await io(page);
    expect(after.submit).toBe(before.submit);
    expect((await slot(w, '1-2')).version).toBe(1);
    expect((await receipt(w, opId)).operationId).toBe(opId);
  });

  test('換帳號：未完成的序列捨棄；保存的舊序列參照不能對新的 Firestore 實例做 I/O', async ({ browser, page }) => {
    const ctx = await browser.newContext();
    const bp = await ctx.newPage();
    const bAcct = await freshAccount('r41sb');
    await gotoApp(bp);
    await signIn(bp, bAcct);
    await expect(bp.getByTestId('activated')).toBeVisible();
    await ctx.close();
    const [bPrincipal] = await principalByEmail(bAcct.email);
    const { w } = await unknownSecondCell(page, 'r41s');
    expect(await page.evaluate(() => window.__cmTest.keepOperations())).toBe(1);
    await page.evaluate((b) => window.__cmTest.signInAs(b, true), bAcct);
    await expect(page.getByTestId('account')).toContainText(bAcct.email);
    await expect(page.locator('.result-card')).toHaveCount(0);
    const before = await io(page);
    await page.evaluate(() => window.__cmTest.runKept());
    expect(await io(page)).toEqual(before);
    expect((await adminDb.collection(`workspaces/ws_${bPrincipal.id}/timetables`).get()).size).toBe(0);
    expect((await slot(w, '1-2')).version).toBe(1); // A 的格子沒有被再次修改
  });

  test('序列送出中換帳號：之後的步驟不送出；新帳號沒有任何寫入', async ({ browser, page }) => {
    const ctx = await browser.newContext();
    const bp = await ctx.newPage();
    const bAcct = await freshAccount('r41hb');
    await gotoApp(bp);
    await signIn(bp, bAcct);
    await expect(bp.getByTestId('activated')).toBeVisible();
    await ctx.close();
    const [bPrincipal] = await principalByEmail(bAcct.email);
    const { w } = await newTeacher(page, 'r41h');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page);
    await arm(page, 'submit', 'hold');
    await setCells(page, [{ key: '2-1', className: '701（虛構）', subject: '國文' }, { key: '2-2', className: '701（虛構）', subject: '數學' }]);
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    await page.evaluate((b) => window.__cmTest.signInAs(b, true), bAcct);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByTestId('account')).toContainText(bAcct.email);
    await expect(page.locator('.result-card')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect((await adminDb.collection(`workspaces/ws_${bPrincipal.id}/timetables`).get()).size).toBe(0);
    expect(await slot(w, '2-2')).toBeUndefined(); // 第 2 格沒有送出
  });
});

test.describe('REV-037：重新整理的提示標記跟著目前的歷史項目', () => {
  test('結果尚未確認 → 換頁 → 重新整理：仍提示；查詢完成 → 上一頁 → 重新整理：不再提示；標記只有布林值', async ({ page }) => {
    await unknownSecondCell(page, 'r37');
    await page.goto('/#/changes/2026-12-07'); // 新的歷史項目
    await settled(page);
    const mark = () => page.evaluate(() => history.state);
    expect(await mark()).toEqual({ cmPendingAtUnload: true }); // 只有一個布林值，沒有命令、操作編號或帳號
    await page.reload();
    await expect(page.getByText('先前的送出結果無法自動確認')).toBeVisible();
    await page.goto('/#/timetable/115-1');
    await settled(page);
    await page.goBack(); // 回到 #/changes/2026-12-07
    await settled(page);
    expect((await mark()).cmPendingAtUnload).toBe(false); // 重新整理後已沒有未確認的操作
    await page.goForward();
    await settled(page);
    expect((await mark()).cmPendingAtUnload).toBe(false);
    await page.goBack();
    await page.goBack(); // 更早的項目（送出時的 #/timetable/115-1）：當時標記為 true，回到這一項時依目前狀態同步
    await settled(page);
    expect(page.url()).toContain('#/timetable/115-1');
    expect((await mark()).cmPendingAtUnload).toBe(false);
    await page.reload();
    await settled(page);
    await expect(page.getByText('先前的送出結果無法自動確認')).toHaveCount(0);
  });
});

test.describe('REV-038：0 節（D-54：仍是上課日）', () => {
  test('節數選項稱「0 節」；週六改成 0 節後，既有的週六格子仍顯示並標示超過', async ({ page }) => {
    await newTeacher(page, 'r38');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page);
    await page.goto('/#/settings');
    await settled(page);
    const f = page.getByTestId('schedule-form');
    await expect(f.getByLabel('星期六節數').locator('option[value="0"]')).toHaveText('0 節');
    await f.getByLabel('星期六節數').selectOption('2');
    await f.getByRole('button', { name: '儲存節次設定' }).click();
    await done(page);
    await setCells(page, [{ key: '6-1', className: '701（虛構）', subject: '社團' }]);
    await done(page);
    await page.goto('/#/settings');
    await settled(page);
    await page.getByTestId('schedule-form').getByLabel('星期六節數').selectOption('0');
    await page.getByTestId('schedule-form').getByRole('button', { name: '儲存節次設定' }).click();
    await done(page);
    await page.goto('/#/timetable/115-1');
    await settled(page);
    const t = page.getByTestId('timetable-form');
    await expect(t.locator('select[data-slot="6-1"]')).toHaveValue(/.+/);
    await expect(t.locator('td', { has: page.locator('select[data-slot="6-1"]') })).toContainText('超過當天節數');
  });
});
