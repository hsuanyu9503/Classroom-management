// M4 E2E 的共用操作（畫面操作；虛構資料）。m4.spec.js 與 review-pr12-*.spec.js 共用。
import { expect } from '@playwright/test';
import { freshAccount, gotoApp, principalByEmail, signIn } from './helpers.js';

export const card = (page) => page.locator('.result-card').first();
export async function done(page) {
  await expect(card(page)).toHaveAttribute('data-status', 'completed');
  await card(page).getByRole('button', { name: '關閉' }).click();
}

export async function newTeacher(page, label, { remember } = {}) {
  const acct = await freshAccount(label);
  await gotoApp(page);
  await signIn(page, acct, remember ? { remember: true } : undefined);
  await expect(page.getByTestId('activated')).toBeVisible();
  await done(page); // 建立個人空間的結果元件
  const [p] = await principalByEmail(acct.email);
  return { acct, uid: p.id, w: `ws_${p.id}` };
}

/** 等待頁面的讀取都結束（不在讀取中才開始操作） */
export async function settled(page) {
  await expect(page.locator('main [role=status]').filter({ hasText: '載入中' })).toHaveCount(0);
}

export async function createClass(page, { name, role = '導師班', subject = '' }) {
  await page.goto('/#/classes/new');
  await settled(page);
  const f = page.getByTestId('class-form');
  await f.getByLabel('班級名稱').fill(name);
  await f.getByLabel('學期').fill('115-1');
  await f.getByLabel(role).check();
  await f.getByLabel('科目').fill(subject);
  await f.getByRole('button', { name: '確認建立' }).click();
  await done(page);
}

export async function setTerm(page, termId = '115-1', start = '2026-08-30', end = '2027-01-21', label = '115 上學期') {
  await page.goto('/#/settings');
  await settled(page);
  const f = page.getByTestId('term-form');
  await f.getByLabel('學期代碼').fill(termId);
  await f.getByLabel('開始日').fill(start);
  await f.getByLabel('結束日（不含這一天）').fill(end);
  await f.getByLabel('名稱').fill(label);
  await f.getByRole('button', { name: '儲存學期' }).click();
  await done(page);
}

/** cells：[{ key: '1-1', className, subject }]；className 為 null＝清空 */
export async function setCells(page, cells, termId = '115-1') {
  await page.goto(`/#/timetable/${termId}`);
  await settled(page);
  const f = page.getByTestId('timetable-form');
  for (const c of cells) {
    await f.locator(`select[data-slot="${c.key}"]`).selectOption(c.className ? { label: c.className } : '');
    await f.locator(`input[data-subject="${c.key}"]`).fill(c.subject ?? '');
  }
  await f.getByTestId('timetable-submit').click();
}

export async function addDay(page, { date, type = '假日', makeup, label }) {
  await page.goto(`/#/settings/${date.slice(0, 7)}`);
  await settled(page);
  const f = page.getByTestId('day-form');
  await f.getByLabel('日期').fill(date);
  await f.getByLabel('類型').selectOption({ label: type });
  if (makeup) await f.getByLabel('補課日比照').selectOption({ label: `比照星期${makeup}` });
  await f.getByLabel('名稱').fill(label);
  await f.getByRole('button', { name: '儲存這一天' }).click();
  await done(page);
}

export async function todayAt(page, date) {
  await page.evaluate((d) => window.__cmTest.setToday(d), date);
  await page.goto('/#/timetable');
  await expect(page.getByTestId('page-timetable')).toBeVisible(); // 先確實離開首頁，回來時首頁一定重建（兩次換頁不被合併）
  await page.goto('/#/');
  const t = page.getByTestId('today');
  await expect(t).toContainText(date);
  await expect(t.getByTestId('day-result')).toBeVisible();
  return t;
}

