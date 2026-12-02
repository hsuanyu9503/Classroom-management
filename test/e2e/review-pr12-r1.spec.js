// PR #12 第 1 輪審查（REV-033、REV-034、REV-035）的反例：先在 fd3774f 上失敗，修正後通過。
// 全部經畫面操作；帳號為虛構（example.test）。
import { expect, test } from '@playwright/test';
import { adminDb, arm, freshAccount, gotoApp, principalByEmail, signIn } from './helpers.js';
import { card, createClass, done, newTeacher, setTerm, settled } from './m4-helpers.js';

/** 另一個已建立個人空間的老師（在另一個瀏覽器環境完成第一次登入） */
async function readyTeacher(browser, label) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  const acct = await freshAccount(label);
  await gotoApp(p);
  await signIn(p, acct);
  await expect(p.getByTestId('activated')).toBeVisible();
  await ctx.close();
  const [pr] = await principalByEmail(acct.email);
  return { acct, uid: pr.id, w: `ws_${pr.id}` };
}

/** 同一個分頁換成另一個帳號（Auth 帳號改變 → 隔離 → 新帳號 READY） */
async function switchTo(page, acct) {
  await page.evaluate((b) => window.__cmTest.signInAs(b, true), acct);
  await expect(page.getByTestId('account')).toContainText(acct.email);
  await expect.poll(() => page.evaluate(() => window.__cmTest.snapshot()?.phase)).toBe('ready'); // B 已完成帳號確認
  await settled(page);
}

/** 預覽中只留指定日期的勾選 */
async function uncheckAllBut(page, keep) {
  const values = await page.locator('input[name=holiday]:checked').evaluateAll((els) => els.map((e) => e.value));
  for (const v of values) if (!keep.includes(v)) await page.locator(`input[name=holiday][value="${v}"]`).uncheck();
}

const days = async (w) => (await adminDb.collection(`workspaces/${w}/calendarDays`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const fakeDay = (date, o) => ({
  date, type: 'makeup', makeupWeekday: 1, label: '補課（其他裝置）', status: 'active',
  version: 7, lastOperationId: 'other-device', updatedAt: new Date(), updatedBy: 'other-device', ...o,
});

test.describe('REV-033：非同步準備中換帳號', () => {
  test('跨月份的日曆：讀取回來時已換成 B → 不建立操作、B 與 A 的空間都沒有寫入、沒有結果元件', async ({ browser, page }) => {
    const b = await readyTeacher(browser, 'r33b');
    const a = await newTeacher(page, 'r33a');
    await page.goto('/#/settings/2026-12');
    await settled(page);
    const f = page.getByTestId('day-form');
    await f.getByLabel('日期').fill('2027-01-05'); // 不是目前月份：送出前先讀那一天的版本
    await f.getByLabel('名稱').fill('A 的草稿（虛構）');
    await arm(page, 'read', 'hold', { only: 'calendarDay', after: true });
    await f.getByRole('button', { name: '儲存這一天' }).click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true); // A 的讀取已回應、結果延後
    await switchTo(page, b.acct);
    const before = await page.evaluate(() => window.__cmTest.ioCount());
    await page.evaluate(() => window.__cmTest.releaseAll());
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.__cmTest.ioCount())).toEqual(before); // 沒有任何送出或查詢
    await expect(page.locator('.result-card')).toHaveCount(0);
    expect(await days(b.w)).toEqual([]);
    expect(await days(a.w)).toEqual([]);
    await expect(page.getByText('權限已變更')).toHaveCount(0);
  });

  test('國定假日：準備（讀取）中換成 B → 不建立序列、沒有寫入', async ({ browser, page }) => {
    const b = await readyTeacher(browser, 'r33hb');
    const a = await newTeacher(page, 'r33ha');
    await setTerm(page);
    await page.goto('/#/settings/2026-12');
    await settled(page);
    await arm(page, 'read', 'hold', { only: 'calendarDay', after: true });
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await page.getByTestId('holiday-preview').click();
    // 修正前：預覽不讀取，按確認才讀；修正後：預覽就讀取（暫停中，確認按鈕還沒出現）
    const confirm = page.getByTestId('holiday-confirm');
    if (await confirm.isVisible({ timeout: 1500 }).catch(() => false)) await confirm.click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true); // A 的讀取已回應、結果延後
    await switchTo(page, b.acct);
    const before = await page.evaluate(() => window.__cmTest.ioCount());
    await page.evaluate(() => window.__cmTest.releaseAll());
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.__cmTest.ioCount())).toEqual(before);
    await expect(page.locator('.result-card')).toHaveCount(0);
    await expect(page.getByTestId('holiday-confirm')).toHaveCount(0);
    expect(await days(b.w)).toEqual([]);
    expect(await days(a.w)).toEqual([]);
  });
});

test.describe('REV-034：草稿不跨班級、日期、學期沿用', () => {
  test('調課：不同日期（尚未讀過與已讀過）不沿用備註', async ({ page }) => {
    await newTeacher(page, 'r34d');
    await page.goto('/#/changes/2026-12-07');
    await settled(page);
    await page.getByTestId('change-form').getByLabel('備註').fill('12/07 的草稿');
    await page.goto('/#/changes/2026-12-08'); // 尚未讀過：讀取完成後重建
    await settled(page);
    await expect(page.getByTestId('change-form').getByLabel('備註')).toHaveValue('');
    await page.getByTestId('change-form').getByLabel('備註').fill('12/08 的草稿');
    await page.goto('/#/changes/2026-12-07'); // 已讀過：直接重建
    await settled(page);
    await expect(page.getByTestId('change-form').getByLabel('備註')).toHaveValue('');
  });

  test('班級設定：不同班級（尚未讀過與已讀過）不沿用名稱', async ({ page }) => {
    const { w } = await newTeacher(page, 'r34c');
    await createClass(page, { name: '甲班（虛構）' });
    await createClass(page, { name: '乙班（虛構）' });
    const ids = Object.fromEntries((await adminDb.collection(`workspaces/${w}/classes`).get()).docs.map((d) => [d.data().name, d.id]));
    const go = async (name) => { await page.goto(`/#/classes/${w}/${ids[name]}/settings`); await settled(page); };
    const nameField = () => page.getByTestId('class-settings-form').getByLabel('班級名稱');
    await go('甲班（虛構）');
    await nameField().fill('甲班改名草稿');
    await go('乙班（虛構）'); // 尚未讀過
    await expect(nameField()).toHaveValue('乙班（虛構）');
    await nameField().fill('乙班改名草稿');
    await go('甲班（虛構）'); // 已讀過：直接重建
    await expect(nameField()).toHaveValue('甲班（虛構）');
  });

  test('課表：不同學期不沿用格子', async ({ page }) => {
    await newTeacher(page, 'r34t');
    await createClass(page, { name: '701（虛構）' });
    await setTerm(page, '115-1');
    await setTerm(page, '115-2', '2027-02-11', '2027-07-01', '115 下學期');
    const f = () => page.getByTestId('timetable-form');
    const go = async (t) => { await page.goto(`/#/timetable/${t}`); await settled(page); };
    await go('115-1');
    await f().locator('select[data-slot="1-1"]').selectOption({ label: '701（虛構）' });
    await f().locator('input[data-subject="1-1"]').fill('115-1 的草稿');
    await go('115-2'); // 尚未讀過
    await expect(f().locator('select[data-slot="1-1"]')).toHaveValue('');
    await expect(f().locator('input[data-subject="1-1"]')).toHaveValue('');
    await f().locator('input[data-subject="1-2"]').fill('115-2 的草稿');
    await go('115-1'); // 已讀過：直接重建
    await expect(f().locator('input[data-subject="1-2"]')).toHaveValue('');
    await expect(f().locator('input[data-subject="1-1"]')).toHaveValue('');
  });
});

test.describe('REV-035：國定假日不覆蓋既有例外日', () => {
  test('REV-039：尚未核對的學年度不能批次加入（只能逐日加入）', async ({ page }) => {
    await newTeacher(page, 'r39');
    await setTerm(page);
    await page.goto('/#/settings/2026-11');
    await settled(page);
    await page.getByTestId('holiday-preview').click();
    await expect(page.getByTestId('holiday-unverified')).toContainText('尚未與人事行政總處公告逐日核對');
    await expect(page.getByTestId('holiday-confirm')).toHaveCount(0);
    await expect(page.locator('.result-card')).toHaveCount(0);
  });

  test('相同設定略過、先前撤回的重新加入；只送出勾選的日期', async ({ page }) => {
    const { w } = await newTeacher(page, 'r35c');
    await setTerm(page);
    await adminDb.doc(`workspaces/${w}/calendarDays/2026-10-10`).set(fakeDay('2026-10-10', { type: 'holiday', makeupWeekday: null, label: '國慶日', version: 2 }));
    await adminDb.doc(`workspaces/${w}/calendarDays/2026-12-25`).set(fakeDay('2026-12-25', { type: null, makeupWeekday: null, label: null, status: 'removed', version: 3 }));
    await page.goto('/#/settings/2026-11');
    await settled(page);
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await page.getByTestId('holiday-preview').click();
    await expect(page.locator('[data-holiday="2026-10-10"]')).toHaveAttribute('data-diff', 'same');
    await expect(page.locator('[data-holiday="2026-10-10"] input')).toBeDisabled();
    await expect(page.locator('[data-holiday="2026-12-25"]')).toHaveAttribute('data-diff', 'removed');
    await expect(page.locator('[data-holiday="2026-12-25"] input')).toBeChecked();
    // 只留 2026-12-25 一天
    await uncheckAllBut(page, ['2026-12-25']);
    await page.getByTestId('holiday-confirm').click();
    await done(page);
    const docs = await days(w);
    expect(docs.map((x) => x.id).sort()).toEqual(['2026-10-10', '2026-12-25']);
    expect(docs.find((x) => x.id === '2026-10-10').version).toBe(2); // 相同設定：沒有送出
    const xmas = docs.find((x) => x.id === '2026-12-25');
    expect([xmas.status, xmas.type, xmas.version]).toEqual(['active', 'holiday', 4]);
  });

  test('勾選「已有不同設定」：先確認差異；取消就不送出，確認後才覆蓋', async ({ page }) => {
    const { w } = await newTeacher(page, 'r35d');
    await setTerm(page);
    await adminDb.doc(`workspaces/${w}/calendarDays/2026-09-25`).set(fakeDay('2026-09-25'));
    await page.goto('/#/settings/2026-11');
    await settled(page);
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await page.getByTestId('holiday-preview').click();
    await uncheckAllBut(page, []);
    await page.locator('[data-holiday="2026-09-25"] input').check();
    await page.getByTestId('holiday-confirm').click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText('2026-09-25「補課日（比照星期一）｜補課（其他裝置）」→「假日｜中秋節」');
    await dlg.getByRole('button', { name: '返回' }).click();
    await expect(page.locator('.result-card')).toHaveCount(0);
    expect((await adminDb.doc(`workspaces/${w}/calendarDays/2026-09-25`).get()).data().version).toBe(7);
    await page.getByTestId('holiday-confirm').click();
    await page.getByRole('dialog').getByRole('button', { name: '確認覆蓋 1 天' }).click();
    await done(page);
    const d = (await adminDb.doc(`workspaces/${w}/calendarDays/2026-09-25`).get()).data();
    expect([d.type, d.label, d.version]).toEqual(['holiday', '中秋節', 8]);
  });

  test('其他月份的既有補課日：預覽顯示差異、預設不勾；確認後不被覆蓋', async ({ page }) => {
    const { w } = await newTeacher(page, 'r35a');
    await setTerm(page);
    await adminDb.doc(`workspaces/${w}/calendarDays/2026-09-25`).set(fakeDay('2026-09-25'));
    await page.goto('/#/settings/2026-11');
    await settled(page);
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await page.getByTestId('holiday-preview').click();
    const row = page.locator('[data-holiday="2026-09-25"]');
    await expect(row).toHaveAttribute('data-diff', 'different');
    await expect(row).toContainText('補課日');
    await expect(row.locator('input[type=checkbox]')).not.toBeChecked();
    await page.getByTestId('holiday-confirm').click();
    await done(page);
    const d = (await adminDb.doc(`workspaces/${w}/calendarDays/2026-09-25`).get()).data();
    expect(d.type).toBe('makeup');
    expect(d.version).toBe(7);
  });

  test('預覽後其他裝置改了某一天：以預覽時的版本送出 → 該天衝突、不覆蓋', async ({ page }) => {
    const { w } = await newTeacher(page, 'r35b');
    await setTerm(page);
    await page.goto('/#/settings/2026-11');
    await settled(page);
    await page.evaluate(() => window.__cmTest.useVerifiedHolidays('115'));
    await page.getByTestId('holiday-preview').click();
    await expect(page.locator('[data-holiday="2026-10-10"]')).toHaveAttribute('data-diff', 'new');
    await adminDb.doc(`workspaces/${w}/calendarDays/2026-10-10`).set(fakeDay('2026-10-10', { type: 'event', makeupWeekday: null, label: '其他裝置的活動', version: 1 }));
    await page.getByTestId('holiday-confirm').click();
    await expect(card(page).locator('li[data-step="2026-10-10"]')).toHaveAttribute('data-status', 'conflict');
    const d = (await adminDb.doc(`workspaces/${w}/calendarDays/2026-10-10`).get()).data();
    expect(d.label).toBe('其他裝置的活動');
    expect(d.version).toBe(1);
  });
});
