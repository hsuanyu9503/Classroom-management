// PR #15 第 2 輪複驗：REV-045-R2（老師的決定綁定候選人）與姓名比對方案 B（手動／匯入交叉辨識、保留原始姓名）。
// 畫面操作；虛構資料（example.test）。Excel 樣本是程式產生的 OOXML。
import { expect, test } from '@playwright/test';
import { adminDb } from './helpers.js';
import { card, done, settled } from './m4-helpers.js';
import { buildXlsx } from '../support/xlsx.js';
import { enrollments, otherDevice, pasteImport, students, teacherWithClass, uploadImport } from './m5-helpers.js';

const row = (page, n) => page.getByTestId('import-rows').locator(`tr[data-row="${n}"]`);
async function importPaste(page, t, text) {
  await pasteImport(page, t.importUrl, text);
  await page.getByTestId('import-confirm').click();
  await done(page);
}
async function manualAdd(page, t, seat, name) {
  await page.goto(t.roster);
  await settled(page);
  const f = page.getByTestId('roster-add-form');
  await f.getByLabel('座號').fill(String(seat));
  await f.getByLabel('姓名').fill(name);
  await f.getByRole('button', { name: '新增' }).click();
  return f;
}
const names = async (w) => (await students(w)).map((x) => x.displayName).sort();

test.describe('REV-045-R2：前一列的選擇改變，後一列的決定要重新確認', () => {
  test('第 1 列「同一人」、第 2 列「不同人」→ 第 1 列改成「不同人」→ 第 2 列的選擇失效、不能匯入 → 重新確認後匯入', async ({ page }) => {
    const t = await teacherWithClass(page, 'r245a');
    await importPaste(page, t, '9\t測試甲（虛構）');
    await pasteImport(page, t.importUrl, '1\t測試甲（虛構）\n2\t測試甲（虛構）');
    await row(page, 1).getByLabel('同一人（不新增）').check();
    await row(page, 2).getByLabel('不同人（新增）').check();
    await expect(page.getByTestId('import-confirm')).toBeEnabled();
    await expect(page.getByTestId('import-confirm')).toHaveText('確認匯入 1 人');
    await row(page, 1).getByLabel('不同人（新增）').check();
    // 第 2 列的候選人多了第 1 列（本次來源）：原本的「不同人」不能沿用
    await expect(row(page, 2)).toContainText('本次來源第 1 列');
    await expect(row(page, 2).getByLabel('不同人（新增）')).not.toBeChecked();
    await expect(row(page, 2)).toContainText('候選人已變更');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    await row(page, 2).getByLabel('不同人（新增）').check();
    await expect(page.getByTestId('import-confirm')).toHaveText('確認匯入 2 人');
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect((await enrollments(t.w, t.c)).length).toBe(3);
    expect(await names(t.w)).toEqual(['測試甲（虛構）', '測試甲（虛構）', '測試甲（虛構）']);
  });
});

test.describe('姓名比對方案 B：所有入口一致辨識、保留原始姓名', () => {
  test('匯入保留來源的姓名文字（全形括號、全形英文字母）', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nma');
    await importPaste(page, t, '1\t測試丙（虛構）\n2\tＡ同學（虛構）');
    expect(await names(t.w)).toEqual(['測試丙（虛構）', 'Ａ同學（虛構）']);
  });

  test('手動新增「測試王（虛構）」→ 貼上「測試王(虛構)」：列為同名候選，需要選擇', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmb');
    await manualAdd(page, t, 5, '測試王（虛構）');
    await done(page);
    await pasteImport(page, t.importUrl, '1\t測試王(虛構)');
    await expect(row(page, 1)).toHaveAttribute('data-status', 'pending');
    await expect(row(page, 1)).toContainText('測試王（虛構）');
  });

  test('貼上「測試李(虛構)」→ 手動新增「測試李（虛構）」：詢問同名；選不同人後新增，保留各自的寫法', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmc');
    await importPaste(page, t, '1\t測試李(虛構)');
    await manualAdd(page, t, 2, '測試李（虛構）');
    await expect(page.getByRole('dialog')).toContainText('名冊中已有');
    await page.getByRole('dialog').getByRole('button', { name: '是不同的學生，新增' }).click();
    await done(page);
    expect(await names(t.w)).toEqual(['測試李(虛構)', '測試李（虛構）']);
  });

  test('Excel「測試丁（虛構）」→ 手動新增「測試丁(虛構)」：詢問同名', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmd');
    await uploadImport(page, t.importUrl, '名冊.xlsx', buildXlsx([['座號', '姓名'], [{ n: '1' }, '測試丁（虛構）']]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await page.getByTestId('import-preview').click();
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect(await names(t.w)).toEqual(['測試丁（虛構）']);
    await manualAdd(page, t, 2, '測試丁(虛構)');
    await expect(page.getByRole('dialog')).toContainText('名冊中已有');
  });

  test('CSV「Ａ小明（虛構）」→ 貼上「A小明(虛構)」：同名候選', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nme');
    await uploadImport(page, t.importUrl, 'a.csv', Buffer.from('座號,姓名\n1,Ａ小明（虛構）\n', 'utf8'));
    await page.getByTestId('import-preview').click();
    await page.getByTestId('import-confirm').click();
    await done(page);
    await pasteImport(page, t.importUrl, '2\tA小明(虛構)');
    await expect(row(page, 1)).toHaveAttribute('data-status', 'pending');
  });

  test('同一份來源中「Ｂ同學」與「B同學」：後一列需要選擇', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmf');
    await pasteImport(page, t.importUrl, '1\tＢ同學（虛構）\n2\tB同學(虛構)');
    await expect(row(page, 2)).toHaveAttribute('data-status', 'pending');
    await expect(row(page, 2)).toContainText('本次來源第 1 列');
  });

  test('預覽後其他裝置加入寫法不同、比對相同的同名學生：送出前擋下（名冊已變更）', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmg');
    await pasteImport(page, t.importUrl, '10\t測試戊(虛構)');
    await otherDevice(t.w, t.c, 12, '測試戊（虛構）');
    await page.getByTestId('import-confirm').click();
    await expect(card(page).locator('li[data-step="batch-1"]')).toHaveAttribute('data-status', 'conflict');
    await expect(card(page)).toContainText('名冊已變更');
    expect((await students(t.w)).length).toBe(1);
  });

  test('已停用的學生（寫法不同）：列為候選並標示已停用', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmh');
    await importPaste(page, t, '3\t測試己（虛構）');
    const e = (await enrollments(t.w, t.c))[0];
    await adminDb.doc(`workspaces/${t.w}/enrollments/${e.enrollmentId}`).update({ status: 'inactive' });
    await pasteImport(page, t.importUrl, '4\t測試己(虛構)');
    await expect(row(page, 1)).toHaveAttribute('data-status', 'pending');
    await expect(row(page, 1)).toContainText('已停用');
  });

  test('有學號的列以學號辨識，不因同名詢問', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2nmi');
    await importPaste(page, t, '1\t測試庚（虛構）\tG001');
    await pasteImport(page, t.importUrl, '2\t測試庚(虛構)\tG002');
    await expect(row(page, 1)).toHaveAttribute('data-status', 'new');
  });
});

test.describe('預覽畫面不顯示多餘的文字', () => {
  test('沒有數字學號警告、可以匯入時：預覽表單沒有「null」字樣', async ({ page }) => {
    const t = await teacherWithClass(page, 'r2null');
    await pasteImport(page, t.importUrl, '1\t測試辛（虛構）');
    await expect(page.getByTestId('import-confirm')).toBeEnabled();
    await expect(page.getByTestId('import-preview-form')).not.toContainText('null');
  });
});
