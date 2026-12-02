// PR #12 第 1 輪審查（REV-040、REV-042）的 E2E：所有送出入口統一的限制與說明、M1 加入日期、科目自動帶入與手動修改。
import { expect, test } from '@playwright/test';
import { SEED, arm, gotoApp, signInReady } from './helpers.js';
import { addDay, card, createClass, done, newTeacher, setTerm, settled } from './m4-helpers.js';

test.describe('REV-040：送出入口的統一限制', () => {
  test('有尚未處理的送出結果時，列表內的按鈕（撤回調課、撤回例外日、移除學期）也說明原因、不送出', async ({ page }) => {
    await newTeacher(page, 'r40');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page);
    await addDay(page, { date: '2026-12-25', label: '假日（虛構）' });
    await page.goto('/#/changes/2026-12-07');
    await settled(page);
    const f = page.getByTestId('change-form');
    await f.getByLabel('調課方式').selectOption({ label: '取消這一節' });
    await f.getByRole('button', { name: '送出調課' }).click();
    await done(page);
    await arm(page, 'submit', 'loseResponse');
    await f.getByLabel('節次').selectOption({ label: '第 2 節' });
    await f.getByLabel('調課方式').selectOption({ label: '取消這一節' });
    await f.getByRole('button', { name: '送出調課' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'unknown');
    const before = await page.evaluate(() => window.__cmTest.ioCount());
    await page.getByTestId('revert-1').click();
    await expect(page.getByTestId('change-list').getByTestId('form-error')).toContainText('還有尚未處理的送出結果');
    await page.goto('/#/settings/2026-12');
    await settled(page);
    await page.getByTestId('remove-day-2026-12-25').click();
    await expect(page.getByTestId('day-list').getByTestId('form-error')).toContainText('還有尚未處理的送出結果');
    await page.getByTestId('remove-term-115-1').click();
    await page.getByRole('dialog').getByRole('button', { name: '確認移除' }).click();
    await expect(page.getByTestId('term-list').getByTestId('form-error')).toContainText('還有尚未處理的送出結果');
    expect(await page.evaluate(() => window.__cmTest.ioCount())).toEqual(before); // 沒有任何送出
    await expect(page.locator('.result-card')).toHaveCount(1);
  });

  test('M1：白名單列出加入日期（台灣時間的日期）', async ({ page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.admin);
    await page.getByRole('link', { name: '使用者名單' }).click();
    await settled(page);
    const table = page.getByTestId('allowlist');
    await expect(table.locator('thead')).toContainText('加入日期');
    const cell = table.locator(`tr[data-email="${SEED.sc01.email}"] [data-testid="added-at"]`);
    await expect(cell).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  });
});

test.describe('REV-042：科目的自動帶入與手動修改', () => {
  test('課表：選班級時自動帶入該班科目；換班時跟著換；老師手動修改後不再被覆蓋', async ({ page }) => {
    await newTeacher(page, 'r42');
    await createClass(page, { name: '英語班（虛構）', role: '科任班', subject: '英語' });
    await createClass(page, { name: '音樂班（虛構）', role: '科任班', subject: '音樂' });
    await setTerm(page);
    await page.goto('/#/timetable/115-1');
    await settled(page);
    const f = page.getByTestId('timetable-form');
    const sel = f.locator('select[data-slot="1-1"]');
    const subj = f.locator('input[data-subject="1-1"]');
    await sel.selectOption({ label: '英語班（虛構）' });
    await expect(subj).toHaveValue('英語');
    await sel.selectOption({ label: '音樂班（虛構）' });
    await expect(subj).toHaveValue('音樂'); // 自動帶入的值跟著換
    await subj.fill('合唱');
    await sel.selectOption({ label: '英語班（虛構）' });
    await expect(subj).toHaveValue('合唱'); // 手動修改的值保留
  });
});
