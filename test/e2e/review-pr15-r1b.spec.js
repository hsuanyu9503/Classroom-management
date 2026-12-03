// PR #15 第 1 輪審查：REV-048、REV-050 與 REV-049 要求的情境（畫面操作；虛構資料，example.test）。
// Excel 樣本是程式產生的 OOXML（test/support/xlsx.js），不是 Excel 存出的檔案。
import { expect, test } from '@playwright/test';
import { adminDb, arm } from './helpers.js';
import { card, createClass, done, newTeacher, settled } from './m4-helpers.js';
import { buildXlsx } from '../support/xlsx.js';
import { enrollments, io, lines, otherDevice, pasteImport, rosterVersion, students, teacherWithClass, uploadImport } from './m5-helpers.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const H = ['座號', '姓名', '學號'];
const sourceError = (page) => page.getByTestId('import-source').getByTestId('form-error');
/** 選檔並讀取（不預期進入欄位對應） */
async function pick(page, url, name, buffer) {
  await page.goto(url);
  await settled(page);
  await page.getByLabel('名冊檔案（.xlsx、.csv）').setInputFiles({ name, mimeType: 'text/csv', buffer });
  await page.getByTestId('import-read-file').click();
}
/** 同一個學號屬於兩位不同的學生（既有資料不一致；以管理工具寫入，模擬 D-62 的跨班同時寫入殘餘風險） */
async function ambiguous(w, number) {
  for (const k of [1, 2]) {
    const sid = `S-amb-${number}-${k}`;
    await adminDb.doc(`workspaces/${w}/students/${sid}`).set({ studentId: sid, workspaceId: w, displayName: `重複學號${k}（虛構）`, studentNumber: number, status: 'active', createdAt: new Date(), createdBy: 'x', version: 1, lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
  }
}

test.describe('REV-048：Excel 學號（負責人方案 A）、欄位對應與 CSV 驗證', () => {
  test('學號全部是數字儲存格（長度相同）：警告並列出列號，勾選確認才能匯入；回到欄位對應再預覽＝確認失效；寫入的是預覽中的值（不補零）', async ({ page }) => {
    const t = await teacherWithClass(page, 'r48a');
    const xlsx = buildXlsx([H, [{ n: '1' }, '甲（虛構）', { n: '12345', fmt: '0000000' }], [{ n: '2' }, '乙（虛構）', { n: '12346' }]]);
    await uploadImport(page, t.importUrl, '名冊.xlsx', xlsx, XLSX);
    await page.getByTestId('import-preview').click();
    const warn = page.getByTestId('import-number-warning');
    await expect(warn).toContainText('第 2、3 列');
    await expect(page.getByTestId('import-warning')).toHaveCount(0); // 長度相同：沒有「長度不一致」，仍然警告數字儲存格
    await expect(page.getByTestId('import-rows').locator('tr[data-row="2"]')).toContainText('12345');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    await expect(page.getByTestId('import-blocked')).toContainText('請先核對學號');
    await page.getByTestId('import-number-ack').check();
    await expect(page.getByTestId('import-confirm')).toBeEnabled();
    // 預覽改變（回到欄位對應、重新預覽）：先前的確認不沿用
    await page.getByRole('button', { name: '回到欄位對應' }).click();
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-number-ack')).not.toBeChecked();
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    await page.getByTestId('import-number-ack').check();
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect((await students(t.w)).map((x) => x.studentNumber).sort()).toEqual(['12345', '12346']);
  });

  test('鍵盤操作：Tab 到確認勾選框、空白鍵勾選後可以按 Enter 匯入', async ({ page }) => {
    const t = await teacherWithClass(page, 'r48k');
    await uploadImport(page, t.importUrl, '名冊.xlsx', buildXlsx([H, [{ n: '1' }, '甲（虛構）', { n: '12345' }]]), XLSX);
    await page.getByTestId('import-preview').click();
    await page.getByTestId('import-number-ack').focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('import-number-ack')).toBeChecked();
    await page.getByTestId('import-confirm').focus();
    await page.keyboard.press('Enter');
    await done(page);
  });

  test('文字儲存格的學號（含 0012345、全形）：不警告數字儲存格；超出安全整數的數字與無效格式：擋下', async ({ page }) => {
    const t = await teacherWithClass(page, 'r48b');
    await uploadImport(page, t.importUrl, '名冊.xlsx', buildXlsx([H, [{ n: '1' }, '甲（虛構）', '0012345'], [{ n: '2' }, '乙（虛構）', '０１２３４５６'], [{ n: '3' }, '丙（虛構）', null]]), XLSX);
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-number-warning')).toHaveCount(0);
    await expect(page.getByTestId('import-rows').locator('tr[data-row="3"]')).toContainText('0123456');
    await page.getByRole('button', { name: '回到欄位對應' }).click();
    await page.getByRole('button', { name: '重新選擇來源' }).click();
    await uploadImport(page, t.importUrl, '名冊.xlsx', buildXlsx([H, [{ n: '1' }, '甲（虛構）', { n: '1.2345678901234567E+19' }], [{ n: '2' }, '乙（虛構）', '12-34']]), XLSX);
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-rows').locator('tr[data-status="error"]')).toHaveCount(2);
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
  });

  test('欄位對應：同一欄選兩次 → 擋下；學號欄可以不選', async ({ page }) => {
    const t = await teacherWithClass(page, 'r48c');
    await page.goto(t.importUrl);
    await settled(page);
    await page.getByLabel(/或貼上名冊/).fill('1\t甲（虛構）\tA1');
    await page.getByTestId('import-read-paste').click();
    await page.getByLabel('學號欄').selectOption('1'); // 第 2 欄＝姓名欄
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-mapping').getByTestId('form-error')).toContainText('同一欄不能同時當成兩個欄位');
    await page.getByLabel('學號欄').selectOption('');
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-summary')).toContainText('新增 1 人');
  });

  test('CSV：未關閉的雙引號、無法辨識的編碼 → 擋下（不進入欄位對應）；引號中的逗號與換行、空白列 → 照常', async ({ page }) => {
    const t = await teacherWithClass(page, 'r48d');
    await pick(page, t.importUrl, 'a.csv', Buffer.from('座號,姓名\n1,"甲（虛構）\n2,乙', 'utf8'));
    await expect(sourceError(page)).toContainText('沒有關閉的雙引號');
    await pick(page, t.importUrl, 'b.csv', Buffer.from([0x31, 0x2c, 0x81, 0x30, 0x0a]));
    await expect(sourceError(page)).toContainText('無法辨識這個 CSV 檔的文字編碼');
    await uploadImport(page, t.importUrl, 'c.csv', Buffer.from('座號,姓名,學號\n1,"甲,一（虛構）",A1\n\n2,"乙\n二（虛構）",A2\n', 'utf8'));
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-summary')).toContainText('新增 2 人');
  });

  test('姓名超過 50 字：列出錯誤、不能送出', async ({ page }) => {
    const t = await teacherWithClass(page, 'r48e');
    await pasteImport(page, t.importUrl, `1\t${'名'.repeat(51)}`);
    await expect(page.getByTestId('import-rows').locator('tr[data-row="1"]')).toContainText('姓名超過 50 字');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
  });
});

test.describe('REV-050：同一個學號屬於多位不同的學生（既有資料不一致）＝擋下', () => {
  test('預覽：列出錯誤、不能送出；不挑其中一位、不建立新的學生', async ({ page }) => {
    const t = await teacherWithClass(page, 'r50a');
    await ambiguous(t.w, 'D1');
    await pasteImport(page, t.importUrl, '1\t甲（虛構）\tD1');
    await expect(page.getByTestId('import-rows').locator('tr[data-row="1"]')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('import-rows').locator('tr[data-row="1"]')).toContainText('屬於 2 位不同的學生');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    expect((await students(t.w)).length).toBe(2);
  });

  test('預覽之後才出現不一致：該批送出前的重新查詢擋下（衝突），沒有建立學生', async ({ page }) => {
    const t = await teacherWithClass(page, 'r50b');
    await pasteImport(page, t.importUrl, '1\t甲（虛構）\tD2');
    await expect(page.getByTestId('import-summary')).toContainText('新增 1 人');
    await ambiguous(t.w, 'D2');
    await page.getByTestId('import-confirm').click();
    await expect(card(page).locator('li[data-step="batch-1"]')).toHaveAttribute('data-status', 'conflict');
    await expect(card(page)).toContainText('學號在現有資料中屬於多位學生');
    expect((await students(t.w)).length).toBe(2);
    expect(await enrollments(t.w, t.c)).toEqual([]);
  });

  test('手動新增：擋下並說明', async ({ page }) => {
    const t = await teacherWithClass(page, 'r50c');
    await ambiguous(t.w, 'D3');
    await page.goto(t.roster);
    await settled(page);
    const f = page.getByTestId('roster-add-form');
    await f.getByLabel('座號').fill('1');
    await f.getByLabel('姓名').fill('甲（虛構）');
    await f.getByLabel('學號（選填）').fill('D3');
    await f.getByRole('button', { name: '新增' }).click();
    await expect(f).toContainText('屬於 2 位不同的學生');
    expect((await students(t.w)).length).toBe(2);
  });
});

test.describe('REV-049：其他情境', () => {
  test('重新整理後重新匯入同一份來源：已完成的批次顯示已在名冊、不重建；只新增剩下的', async ({ page }) => {
    const t = await teacherWithClass(page, 'r49a', '701（虛構）', { remember: true });
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'submit', 'hold', { skip: 1 }); // 第 1 批完成，第 2 批提交前暫停
    await page.getByTestId('import-confirm').click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.submitHoldReached())).toBe(true);
    page.on('dialog', (d) => d.accept());
    await page.reload();
    await settled(page);
    expect((await enrollments(t.w, t.c)).length).toBe(4);
    await pasteImport(page, t.importUrl, lines(9));
    await expect(page.getByTestId('import-summary')).toContainText('新增 5 人｜不新增 4 人');
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect((await enrollments(t.w, t.c)).length).toBe(9);
    expect(new Set((await students(t.w)).map((x) => x.studentNumber)).size).toBe(9);
    expect((await students(t.w)).length).toBe(9);
  });

  test('預覽與班級隔離：甲班的預覽不出現在乙班的匯入頁；回到甲班仍是甲班的預覽', async ({ page }) => {
    const t = await teacherWithClass(page, 'r49b');
    await createClass(page, { name: '702（虛構）' });
    const c2 = (await adminDb.collection(`workspaces/${t.w}/classes`).get()).docs.find((d) => d.data().name === '702（虛構）').id;
    await pasteImport(page, t.importUrl, lines(3));
    await page.goto(`/#/classes/${t.w}/${c2}/roster/import`);
    await settled(page);
    await expect(page.getByTestId('import-preview-form')).toHaveCount(0);
    await expect(page.getByTestId('import-source')).toBeVisible();
    await page.goto(t.importUrl);
    await settled(page);
    await expect(page.getByTestId('import-summary')).toContainText('新增 3 人');
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect((await enrollments(t.w, t.c)).length).toBe(3);
    expect(await enrollments(t.w, c2)).toEqual([]);
  });

  test('預覽之後名冊版本改變（其他學生加入）：每批以最新版本送出、完成；不覆蓋其他裝置的學生', async ({ page }) => {
    const t = await teacherWithClass(page, 'r49c');
    await pasteImport(page, t.importUrl, lines(5));
    await otherDevice(t.w, t.c, 50);
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect(await rosterVersion(t.w, t.c)).toBe(3);
    expect((await enrollments(t.w, t.c)).map((e) => e.seatNo).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 50]);
  });

  test('送出中切換到其他班與其他頁面：批次仍寫入原班級；結果卡片保留', async ({ page }) => {
    const t = await teacherWithClass(page, 'r49d');
    await createClass(page, { name: '702（虛構）' });
    const c2 = (await adminDb.collection(`workspaces/${t.w}/classes`).get()).docs.find((d) => d.data().name === '702（虛構）').id;
    await pasteImport(page, t.importUrl, lines(6));
    await arm(page, 'submit', 'hold');
    await page.getByTestId('import-confirm').click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.submitHoldReached())).toBe(true);
    await page.goto(`/#/classes/${t.w}/${c2}/roster`);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    expect((await enrollments(t.w, t.c)).length).toBe(6);
    expect(await enrollments(t.w, c2)).toEqual([]);
  });

  test('Excel 解析完成時已換成 B：不顯示 A 的欄位對應；B 沒有任何讀寫', async ({ browser, page }) => {
    const ctx = await browser.newContext();
    const b = await newTeacher(await ctx.newPage(), 'r49eb');
    await ctx.close();
    const t = await teacherWithClass(page, 'r49ea');
    let release;
    const gate = new Promise((r) => { release = r; });
    let held = false;
    await page.route(/read-excel-file/, async (route) => { held = true; await gate; await route.continue(); });
    await page.goto(t.importUrl);
    await settled(page);
    await page.getByLabel('名冊檔案（.xlsx、.csv）').setInputFiles({ name: '名冊.xlsx', mimeType: XLSX, buffer: buildXlsx([H, [{ n: '1' }, '甲（虛構）', 'A1']]) });
    await page.getByTestId('import-read-file').click();
    await expect.poll(() => held).toBe(true);
    await page.evaluate((x) => window.__cmTest.signInAs(x, true), b.acct);
    await expect(page.getByTestId('account')).toContainText(b.acct.email);
    const before = await io(page);
    release();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('import-mapping')).toHaveCount(0);
    expect((await io(page)).submit).toBe(before.submit);
    expect((await adminDb.collection(`workspaces/${b.w}/students`).get()).size).toBe(0);
  });
});
