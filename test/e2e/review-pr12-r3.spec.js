// PR #12 第 3 輪複驗（REV-036-R3-C1／C2）的 E2E：重新讀取的狀態綁定「命令實際修改的目標」，
// 不是送出時或準備完成時的目前頁面。核對命令日期、收據、伺服器版本與重新讀取的提示。
import { expect, test } from '@playwright/test';
import { adminDb, arm } from './helpers.js';
import { card, newTeacher, setTerm, settled } from './m4-helpers.js';

const day = async (w, date) => (await adminDb.doc(`workspaces/${w}/calendarDays/${date}`).get()).data();
const receipt = async (w, id) => (await adminDb.doc(`workspaces/${w}/operationReceipts/${id}`).get()).data();

/** 在 fromMonth 的頁面以日曆表單建立 date 的例外日（不按下送出） */
async function fillDay(page, fromMonth, date, label) {
  await page.goto(`/#/settings/${fromMonth}`);
  await settled(page);
  const f = page.getByTestId('day-form');
  await f.getByLabel('日期').fill(date);
  await f.getByLabel('名稱').fill(label);
  return f;
}

test.describe('REV-036-R3-C1：準備送出時切換頁面', () => {
  test('11 月頁面建立 12/25，讀取那一天時切到 2027-01：命令仍是 12/25；1 月讀取成功不算；回到 12 月才算重新讀取', async ({ page }) => {
    const { w } = await newTeacher(page, 'r3c1');
    await setTerm(page);
    const f = await fillDay(page, '2026-11', '2026-12-25', '行憲紀念日（虛構）');
    await arm(page, 'read', 'hold', { only: 'calendarDay' }); // 跨月：送出前先讀那一天（延遲）
    await f.getByRole('button', { name: '儲存這一天' }).click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true);
    await page.goto('/#/settings/2027-01'); // 同一個帳號正常導覽
    await settled(page);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await settled(page);
    // 命令仍是原帳號、原日期；收據與版本
    const d = await day(w, '2026-12-25');
    expect([d.type, d.label, d.version]).toEqual(['holiday', '行憲紀念日（虛構）', 1]);
    expect((await receipt(w, d.lastOperationId)).status).toBe('committed');
    expect(await day(w, '2027-01-01')).toBeUndefined();
    // 2027-01 讀取成功不代表 12 月已重新讀取
    await expect(card(page)).not.toContainText('已重新讀取');
    await expect(card(page)).toContainText('不是這個操作修改的頁面');
    await page.goto('/#/settings/2026-12');
    await settled(page);
    await expect(card(page)).toContainText('已重新讀取');
    await expect(page.getByTestId('day-list')).toContainText('2026-12-25');
  });
});

test.describe('REV-036-R3-C2：頁面月份不等於實際修改的月份', () => {
  test('11 月頁面直接建立 12/25（不切換頁面）：11 月讀取成功不算；12 月讀取失敗＝無法重新讀取（仍是已完成）；成功才算', async ({ page }) => {
    const { w } = await newTeacher(page, 'r3c2');
    await setTerm(page);
    const f = await fillDay(page, '2026-11', '2026-12-25', '行憲紀念日（虛構）');
    await f.getByRole('button', { name: '儲存這一天' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await settled(page);
    const d = await day(w, '2026-12-25');
    expect(d.version).toBe(1);
    await expect(card(page)).not.toContainText('已重新讀取');
    await expect(card(page)).toContainText('不是這個操作修改的頁面');
    // 回到 12 月，但讀取失敗
    await arm(page, 'read', 'unavailable', { only: 'calendarDays' });
    await page.goto('/#/settings/2026-12');
    await expect(card(page)).toContainText('無法重新讀取');
    await expect(card(page)).toHaveAttribute('data-status', 'completed'); // 寫入結果不變
    await page.getByRole('button', { name: '重新讀取' }).first().click();
    await settled(page);
    await expect(card(page)).toContainText('已重新讀取');
    await expect(page.getByTestId('day-list')).toContainText('2026-12-25');
  });

  test('跨月份的國定假日序列（測試建置的虛構核對紀錄）：只讀到其中一個月份不算全部重新讀取；每個月份都讀到才算', async ({ page }) => {
    const { w } = await newTeacher(page, 'r3c2s');
    await setTerm(page);
    await page.goto('/#/settings/2026-11');
    await settled(page);
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await page.getByTestId('holiday-preview').click();
    await expect(page.getByTestId('holiday-confirm')).toBeVisible();
    const values = await page.locator('input[name=holiday]:checked').evaluateAll((els) => els.map((e) => e.value));
    for (const v of values) if (!['2026-10-10', '2026-12-25'].includes(v)) await page.locator(`input[name=holiday][value="${v}"]`).uncheck();
    await page.getByTestId('holiday-confirm').click();
    const c = card(page);
    await expect(c).toHaveAttribute('data-status', 'completed');
    await settled(page);
    expect((await day(w, '2026-10-10')).version).toBe(1);
    expect((await day(w, '2026-12-25')).version).toBe(1);
    await expect(c.getByTestId('seq-reread')).not.toContainText('已重新讀取'); // 11 月頁面
    await page.goto('/#/settings/2026-10');
    await settled(page);
    await expect(card(page).getByTestId('seq-reread')).not.toContainText('已重新讀取'); // 只讀到 10 月
    await expect(card(page).getByTestId('seq-reread')).toContainText('還有 1 處');
    await card(page).getByRole('link', { name: '前往尚未重新讀取的頁面' }).click();
    await settled(page);
    expect(page.url()).toContain('#/settings/2026-12');
    await expect(card(page).getByTestId('seq-reread')).toContainText('已重新讀取'); // 10 月與 12 月都讀到
  });
});
