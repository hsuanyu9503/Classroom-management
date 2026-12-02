// PR #12 第 2 輪複驗（REV-036-R2-C、REV-040-R2）的 E2E：重新讀取的狀態綁定原操作的目標；送出中、準備中、登出中真正停用新送出。
import { expect, test } from '@playwright/test';
import { adminDb, arm } from './helpers.js';
import { card, createClass, done, newTeacher, setTerm, settled } from './m4-helpers.js';

const io = (page) => page.evaluate(() => window.__cmTest.ioCount());

test.describe('REV-036-R2-C：重新讀取的狀態只看原操作的目標', () => {
  test('課表（序列）送出中切換學期：完成時不說「已重新讀取」；回到原學期才重新讀取', async ({ page }) => {
    await newTeacher(page, 'r2c1');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page, '115-1');
    await setTerm(page, '115-2', '2027-02-11', '2027-07-01', '115 下學期');
    await page.goto('/#/timetable/115-1');
    await settled(page);
    const f = page.getByTestId('timetable-form');
    await f.locator('select[data-slot="1-1"]').selectOption({ label: '701（虛構）' });
    await f.locator('input[data-subject="1-1"]').fill('國文');
    await arm(page, 'submit', 'hold');
    await f.getByTestId('timetable-submit').click();
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    await page.goto('/#/timetable/115-2');
    await settled(page);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(card(page).getByTestId('seq-reread')).toContainText('不是這個操作修改的頁面');
    await expect(card(page)).not.toContainText('已重新讀取最新內容');
    await card(page).getByRole('link', { name: '回到原頁面' }).click();
    await settled(page);
    expect(page.url()).toContain('#/timetable/115-1');
    await expect(card(page).getByTestId('seq-reread')).toContainText('已重新讀取最新內容');
  });

  test('調課（單一操作）送出中切換日期：完成時不說「已重新讀取」；回到原日期才重新讀取', async ({ page }) => {
    await newTeacher(page, 'r2c2');
    await page.goto('/#/changes/2026-12-07');
    await settled(page);
    const f = page.getByTestId('change-form');
    await f.getByLabel('調課方式').selectOption({ label: '取消這一節' });
    await arm(page, 'submit', 'hold');
    await f.getByRole('button', { name: '送出調課' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    await page.goto('/#/changes/2026-12-08');
    await settled(page);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(card(page)).toContainText('不是這個操作修改的頁面');
    await expect(card(page)).not.toContainText('已重新讀取最新內容');
    await page.goto('/#/changes/2026-12-07');
    await settled(page);
    await expect(card(page)).toContainText('已重新讀取最新內容');
  });
});

test.describe('REV-036-R2-C：原目標讀取失敗、目前頁面讀取成功', () => {
  test('寫入已完成；在其他學期時不說已重新讀取；回到原學期但讀取失敗＝說明無法重新讀取（仍是已完成）；再讀成功才說已重新讀取，畫面是新版本', async ({ page }) => {
    const { w } = await newTeacher(page, 'r2c3');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page, '115-1');
    await setTerm(page, '115-2', '2027-02-11', '2027-07-01', '115 下學期');
    await page.goto('/#/timetable/115-1');
    await settled(page);
    const f = page.getByTestId('timetable-form');
    await f.locator('select[data-slot="1-1"]').selectOption({ label: '701（虛構）' });
    await f.locator('input[data-subject="1-1"]').fill('國文');
    await arm(page, 'submit', 'hold');
    await f.getByTestId('timetable-submit').click();
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    await page.goto('/#/timetable/115-2');
    await settled(page);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(card(page).getByTestId('seq-reread')).toContainText('不是這個操作修改的頁面'); // 115-2 讀取成功也不算
    const slot = (await adminDb.doc(`workspaces/${w}/timetables/115-1/slots/1-1`).get()).data();
    expect(slot.version).toBe(1);
    const receipt = (await adminDb.doc(`workspaces/${w}/operationReceipts/${slot.lastOperationId}`).get()).data();
    expect(receipt.status).toBe('committed');
    await expect(card(page).locator('li[data-step="1-1"] .result-small')).toContainText(`收據：${slot.lastOperationId}`);
    await settled(page); // 115-2 頁面在送出結束後的重新讀取先完成（避免注入的讀取失敗被它用掉）
    // 回到原學期，但課表讀取失敗（離線以外的暫時錯誤）
    await arm(page, 'read', 'unavailable', { only: 'slots' });
    await page.goto('/#/timetable/115-1');
    await expect(card(page).getByTestId('seq-reread')).toContainText('無法重新讀取最新內容');
    await expect(card(page)).toHaveAttribute('data-status', 'completed'); // 寫入結果不變
    await expect(card(page)).not.toContainText('已重新讀取最新內容');
    // 重新讀取成功：畫面是新版本
    await page.getByRole('button', { name: '重新讀取' }).first().click();
    await settled(page);
    await expect(card(page).getByTestId('seq-reread')).toContainText('已重新讀取最新內容');
    await expect(page.getByTestId('timetable-form').locator('input[data-subject="1-1"]')).toHaveValue('國文');
  });
});

test.describe('REV-040-R2：送出中、準備中、登出中停用新送出', () => {
  test('多格序列送出中：送出按鈕停用；繞過停用直接送出表單也不會多一次 I/O；完成後恢復', async ({ page }) => {
    await newTeacher(page, 'r40q');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page);
    await page.goto('/#/timetable/115-1');
    await settled(page);
    const f = page.getByTestId('timetable-form');
    for (const k of ['1-1', '1-2']) {
      await f.locator(`select[data-slot="${k}"]`).selectOption({ label: '701（虛構）' });
      await f.locator(`input[data-subject="${k}"]`).fill('國文');
    }
    await arm(page, 'submit', 'hold');
    await f.getByTestId('timetable-submit').click();
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    await expect(f.getByTestId('timetable-submit')).toBeDisabled();
    const before = await io(page);
    await page.goto('/#/settings');
    await settled(page);
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeDisabled();
    // 繞過停用（程式送出表單）：入口與 session 仍會擋下
    await page.getByTestId('schedule-form').evaluate((form) => form.requestSubmit());
    await expect(page.getByTestId('schedule-form').getByTestId('form-error')).toBeVisible();
    expect(await io(page)).toEqual(before);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeEnabled();
  });

  test('國定假日預覽的讀取（準備中）：送出按鈕停用；讀取結束後恢復', async ({ page }) => {
    await newTeacher(page, 'r40h');
    await setTerm(page);
    await page.goto('/#/settings/2026-12');
    await settled(page);
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await arm(page, 'read', 'hold', { only: 'calendarDay' });
    await page.getByTestId('holiday-preview').click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true);
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeDisabled();
    await expect(page.getByTestId('holiday-preview')).toBeDisabled();
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByTestId('holiday-confirm')).toBeEnabled();
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeEnabled();
  });

  test('離線期間：送出按鈕停用，送出結束也不會恢復；恢復連線後才可用', async ({ page }) => {
    await newTeacher(page, 'r40o');
    await setTerm(page);
    await page.goto('/#/settings');
    await settled(page);
    const term = page.getByTestId('term-form').getByRole('button', { name: '儲存學期' });
    await arm(page, 'submit', 'hold');
    await page.getByTestId('schedule-form').getByRole('button', { name: '儲存節次設定' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    // 瀏覽器回報離線（offline 事件；網路本身仍在，讓送出可以結束）
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(term).toBeDisabled(); // 送出結束，但仍離線
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(term).toBeEnabled();
  });

  test('送出中：其他送出按鈕停用（不等頁面重建）；表單仍可編輯、導覽可用；只送出一次；完成後恢復', async ({ page }) => {
    await newTeacher(page, 'r40s');
    await setTerm(page);
    await page.goto('/#/settings');
    await settled(page);
    const schedule = page.getByTestId('schedule-form').getByRole('button', { name: '儲存節次設定' });
    const term = page.getByTestId('term-form').getByRole('button', { name: '儲存學期' });
    await expect(term).toBeEnabled();
    const before = await io(page);
    await arm(page, 'submit', 'hold');
    await schedule.click();
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    await expect(schedule).toBeDisabled();
    await expect(term).toBeDisabled();
    await expect(page.getByTestId('holiday-preview')).toBeDisabled();
    await page.getByTestId('term-form').getByLabel('學期代碼').fill('115-2'); // 編輯仍可用
    await expect(page.getByTestId('term-form').getByLabel('學期代碼')).toHaveValue('115-2');
    await page.getByRole('link', { name: '我的課表' }).click(); // 導覽仍可用
    await settled(page);
    await expect(page.getByTestId('timetable-submit')).toBeDisabled();
    expect((await io(page)).submit).toBe(before.submit + 1);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(page.getByTestId('timetable-submit')).toBeEnabled();
    await done(page);
  });

  test('準備中（讀取其他月份那一天）：其他送出按鈕停用；讀取結束後恢復', async ({ page }) => {
    await newTeacher(page, 'r40p');
    await setTerm(page);
    await page.goto('/#/settings/2026-12');
    await settled(page);
    const f = page.getByTestId('day-form');
    await f.getByLabel('日期').fill('2027-01-05');
    await f.getByLabel('名稱').fill('活動（虛構）');
    await f.getByLabel('類型').selectOption({ label: '活動' });
    await arm(page, 'read', 'hold', { only: 'calendarDay' });
    await f.getByRole('button', { name: '儲存這一天' }).click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true);
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeDisabled();
    await expect(f.getByRole('button', { name: '儲存這一天' })).toBeDisabled();
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await done(page);
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeEnabled();
  });

  test('登出中（等待確認）：送出按鈕停用；返回後恢復；結果元件的查詢仍可用', async ({ page }) => {
    await newTeacher(page, 'r40l');
    await setTerm(page);
    await page.goto('/#/settings');
    await settled(page);
    await arm(page, 'submit', 'loseResponse');
    await page.getByTestId('schedule-form').getByRole('button', { name: '儲存節次設定' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'unknown');
    await page.getByTestId('logout').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeDisabled();
    await page.getByRole('dialog').getByRole('button', { name: '返回' }).click();
    await expect(page.getByTestId('term-form').getByRole('button', { name: '儲存學期' })).toBeEnabled();
    await expect(card(page).getByRole('button', { name: '查詢結果' })).toBeEnabled();
  });
});
