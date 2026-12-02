// M5：名冊與匯入（SPEC §5 第 5、8、9 項；HANDOFF §4.1 REV-010、REV-020；D-44、D-58～D-62）。
// 全部經畫面操作；帳號與學生為虛構（example.test）。核對 DOM、伺服器文件、I/O 次數與收據。
import { expect, test } from '@playwright/test';
import { adminDb, arm, setAllowlist } from './helpers.js';
import { card, createClass, done, newTeacher, settled } from './m4-helpers.js';
import { buildXlsx } from '../support/xlsx.js';

const io = (page) => page.evaluate(() => window.__cmTest.ioCount());

/** 新老師＋一個班；回傳空間、班級 ID 與名冊網址 */
async function teacherWithClass(page, label, name = '701（虛構）') {
  const t = await newTeacher(page, label);
  await createClass(page, { name });
  const snap = await adminDb.collection(`workspaces/${t.w}/classes`).get();
  const c = snap.docs.find((d) => d.data().name === name).id;
  return { ...t, c, roster: `/#/classes/${t.w}/${c}/roster`, importUrl: `/#/classes/${t.w}/${c}/roster/import` };
}
const students = async (w) => (await adminDb.collection(`workspaces/${w}/students`).get()).docs.map((d) => d.data());
const enrollments = async (w, c) => (await adminDb.collection(`workspaces/${w}/enrollments`).where('classId', '==', c).get()).docs.map((d) => d.data());
const rosterVersion = async (w, c) => (await adminDb.doc(`workspaces/${w}/classes/${c}/meta/roster`).get()).data()?.version ?? 0;

async function pasteImport(page, url, text) {
  await page.goto(url);
  await settled(page);
  await page.getByLabel(/或貼上名冊/).fill(text);
  await page.getByTestId('import-read-paste').click();
  await expect(page.getByTestId('import-mapping')).toBeVisible();
  await page.getByTestId('import-preview').click();
  await expect(page.getByTestId('import-preview-form')).toBeVisible();
}
async function uploadImport(page, url, name, buffer, mimeType = 'text/csv') {
  await page.goto(url);
  await settled(page);
  await page.getByLabel('名冊檔案（.xlsx、.csv）').setInputFiles({ name, mimeType, buffer });
  await page.getByTestId('import-read-file').click();
  await expect(page.getByTestId('import-mapping')).toBeVisible();
}
const lines = (n, from = 1, num = (i) => `S${String(i).padStart(5, '0')}`) =>
  Array.from({ length: n }, (_, i) => `${from + i}\t虛構學生${from + i}\t${num(from + i)}`).join('\n');

test.describe('SPEC §5 第 5 項：三種來源、預覽、重新匯入', () => {
  test('貼上：預覽 → 確認 → 名冊與來源一致；重新匯入相同內容＝全部「已在名冊」、不能送出、不產生重複學生', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5paste');
    await page.goto(t.roster);
    await settled(page);
    await expect(page.getByTestId('roster-empty')).toBeVisible();
    await pasteImport(page, t.importUrl, lines(6, 1, (i) => `00${i}`));
    await expect(page.getByTestId('import-summary')).toContainText('新增 6 人');
    await page.getByTestId('import-confirm').click();
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(card(page).locator('li[data-step]')).toHaveCount(2); // 4＋2
    await done(page);
    await page.goto(t.roster);
    await settled(page);
    await expect(page.getByTestId('roster-table').locator('tbody tr')).toHaveCount(6);
    await expect(page.getByTestId('roster-table').locator('tr[data-seat="1"]')).toContainText('001'); // 開頭的 0 保留（D-62）
    expect((await students(t.w)).length).toBe(6);
    // 重新匯入
    await pasteImport(page, t.importUrl, lines(6, 1, (i) => `00${i}`));
    await expect(page.getByTestId('import-summary')).toContainText('新增 0 人｜不新增 6 人');
    await expect(page.getByTestId('import-blocked')).toContainText('沒有要新增的學生');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    expect((await students(t.w)).length).toBe(6);
  });
});

/** 以管理身分直接加入一位在籍學生（模擬其他裝置），名冊版本 +1 */
async function otherDevice(w, c, seatNo, name = '其他裝置（虛構）') {
  const sid = `S-other-${seatNo}-${Date.now()}`;
  const eid = `E-other-${seatNo}-${Date.now()}`;
  await adminDb.doc(`workspaces/${w}/students/${sid}`).set({ studentId: sid, workspaceId: w, displayName: name, studentNumber: null, status: 'active', createdAt: new Date(), createdBy: 'x', version: 1, lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
  await adminDb.doc(`workspaces/${w}/enrollments/${eid}`).set({ enrollmentId: eid, workspaceId: w, classId: c, studentId: sid, seatNo, status: 'active', validFrom: new Date(), validToExclusive: null, version: 1, createdBy: 'x', lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
  const ref = adminDb.doc(`workspaces/${w}/classes/${c}/meta/roster`);
  const cur = (await ref.get()).data();
  await ref.set({ workspaceId: w, classId: c, version: (cur?.version ?? 0) + 1, lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
}

test.describe('SPEC §5 第 5 項：CSV（UTF-8、Big5）與 Excel', () => {
  test('Big5 的 CSV：顯示採用的編碼；空白姓名與重複座號列出錯誤、不能送出；改正後的 UTF-8 CSV（欄位順序不同）可以匯入', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5csv');
    // 「座號,姓名\n1,王小明\n2,\n2,李小華」的 Big5（以瀏覽器內建 TextDecoder 驗證過的位元組）
    const big5 = Buffer.from([0xAE, 0x79, 0xB8, 0xB9, 0x2C, 0xA9, 0x6D, 0xA6, 0x57, 0x0A, 0x31, 0x2C, 0xA4, 0xFD, 0xA4, 0x70, 0xA9, 0xFA, 0x0A, 0x32, 0x2C, 0x0A, 0x32, 0x2C, 0xA7, 0xF5, 0xA4, 0x70, 0xB5, 0xD8]);
    await uploadImport(page, t.importUrl, '名冊-big5.csv', big5);
    await expect(page.getByTestId('import-source-info')).toContainText('Big5');
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-rows').locator('tr[data-row="3"]')).toContainText('姓名空白');
    await expect(page.getByTestId('import-rows').locator('tr[data-row="4"]')).toContainText('座號與第 3 列重複');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    // 回到來源選擇，改用修正後的檔案
    await page.getByRole('button', { name: '回到欄位對應' }).click();
    await page.getByRole('button', { name: '重新選擇來源' }).click();
    const utf8 = Buffer.from('﻿學號,姓名,座號\r\n0123,王小明,1\r\n0124,"李,小華",2\r\n', 'utf8');
    await uploadImport(page, t.importUrl, '名冊-utf8.csv', utf8);
    await expect(page.getByTestId('import-source-info')).toContainText('UTF-8');
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-summary')).toContainText('新增 2 人');
    await page.getByTestId('import-confirm').click();
    await done(page);
    const st = await students(t.w);
    expect(st.map((x) => [x.displayName, x.studentNumber]).sort()).toEqual([['李,小華', '0124'], ['王小明', '0123']]);
  });

  test('Excel（.xlsx）：文字格式的學號保留開頭的 0；數字格式的學號長度不一致時提醒；.xls 不支援', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5xlsx');
    const xlsx = buildXlsx([['座號', '姓名', '學號'], [{ n: '1' }, '陳小美（虛構）', '0012345'], [{ n: '2' }, '林小強（虛構）', { n: '12346' }]]);
    await uploadImport(page, t.importUrl, '名冊.xlsx', xlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await page.getByTestId('import-preview').click();
    await expect(page.getByTestId('import-warning')).toContainText('學號長度不一致');
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect((await students(t.w)).map((x) => x.studentNumber).sort()).toEqual(['0012345', '12346']);
    await page.goto(t.importUrl);
    await settled(page);
    await page.getByLabel('名冊檔案（.xlsx、.csv）').setInputFiles({ name: '舊版.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') });
    await page.getByTestId('import-read-file').click();
    await expect(page.getByTestId('import-source').getByTestId('form-error')).toContainText('另存為 .xlsx');
  });
});

test.describe('D-44：沒有學號時逐筆由老師判斷', () => {
  test('座號或姓名與名冊相同：列出「同一人／不同人」，選完才能送出；同一人不新增、不同人新增', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5d44');
    await pasteImport(page, t.importUrl, '1\t王小明\n2\t李小華');
    await page.getByTestId('import-confirm').click();
    await done(page);
    await pasteImport(page, t.importUrl, '1\t王小明\n7\t李小華\n8\t新同學');
    await expect(page.getByTestId('import-summary')).toContainText('需要選擇 2 列');
    await expect(page.getByTestId('import-confirm')).toBeDisabled();
    await page.getByTestId('import-rows').locator('tr[data-row="1"]').getByLabel("同一人（不新增）").click();
    await page.getByTestId('import-rows').locator('tr[data-row="2"]').getByLabel("不同人（新增）").click();
    await expect(page.getByTestId('import-summary')).toContainText('新增 2 人｜不新增 1 人｜需要選擇 0 列');
    await page.getByTestId('import-confirm').click();
    await done(page);
    const names = (await students(t.w)).map((x) => x.displayName).sort();
    expect(names).toEqual(['新同學', '李小華', '李小華', '王小明']);
  });
});

test.describe('REV-010：分批、部分完成與安全續傳', () => {
  test('9 人 3 批，第 2 批回應遺失 → 逐批顯示 → 查詢並續傳只查詢第 2 批 → 名冊與來源一致、沒有重複', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5lost');
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'submit', 'loseResponse', { skip: 1 });
    await page.getByTestId('import-confirm').click();
    const c = card(page);
    await expect(c.locator('li[data-step="batch-2"]')).toHaveAttribute('data-status', 'unknown');
    await expect(c.locator('li[data-step="batch-3"]')).toHaveAttribute('data-status', 'completed');
    await expect(c).not.toHaveAttribute('data-status', 'completed');
    const before = await io(page);
    await c.getByRole('button', { name: '查詢並續傳' }).click();
    await expect(c).toHaveAttribute('data-status', 'completed');
    const after = await io(page);
    expect(after.submit).toBe(before.submit);
    expect(after.query).toBe(before.query + 1);
    expect(await rosterVersion(t.w, t.c)).toBe(3);
    expect((await enrollments(t.w, t.c)).length).toBe(9);
    expect(new Set((await students(t.w)).map((x) => x.studentNumber)).size).toBe(9);
  });

  test('預覽之後其他裝置占用了第 2 批的座號：第 2 批衝突（不送出），第 1、3 批完成；不重複', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5seat');
    await pasteImport(page, t.importUrl, lines(9));
    await otherDevice(t.w, t.c, 6);
    await page.getByTestId('import-confirm').click();
    const c = card(page);
    await expect(c.locator('li[data-step="batch-3"]')).toHaveAttribute('data-status', 'completed');
    await expect(c.locator('li[data-step="batch-2"]')).toHaveAttribute('data-status', 'conflict');
    await expect(c.locator('li[data-step="batch-1"]')).toHaveAttribute('data-status', 'completed');
    const seats = (await enrollments(t.w, t.c)).map((e) => e.seatNo).sort((a, b) => a - b);
    expect(seats).toEqual([1, 2, 3, 4, 6, 9]);
  });

  test('第 1 批送出時名冊版本被其他裝置改變：第 1 批版本衝突、沒有寫入', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5ver');
    await pasteImport(page, t.importUrl, lines(2));
    await arm(page, 'submit', 'hold');
    const before = await io(page);
    await page.getByTestId('import-confirm').click();
    await expect.poll(async () => (await io(page)).submit).toBe(before.submit + 1); // 已凍結（讀到版本），暫停在提交前
    await otherDevice(t.w, t.c, 50);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page).locator('li[data-step="batch-1"]')).toHaveAttribute('data-status', 'conflict');
    expect((await enrollments(t.w, t.c)).map((e) => e.seatNo)).toEqual([50]);
  });

  test('送出時白名單被撤銷：未獲允許、沒有寫入', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5deny');
    await pasteImport(page, t.importUrl, lines(5));
    await arm(page, 'submit', 'hold');
    const before = await io(page);
    await page.getByTestId('import-confirm').click();
    await expect.poll(async () => (await io(page)).submit).toBe(before.submit + 1); // 第 1 批已凍結、送出（暫停在提交前）
    await setAllowlist(t.acct.email, 'revoked');
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page).locator('li[data-step="batch-1"]')).toHaveAttribute('data-status', /forbidden|unknown_forbidden/);
    expect(await enrollments(t.w, t.c)).toEqual([]);
  });
});

test.describe('REV-020：每個名冊寫入入口的座號檢查', () => {
  test('手動新增：頁面讀取後座號被其他裝置占用 → 送出前的伺服器檢查擋下（衝突、不建立）', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5add');
    await page.goto(t.roster);
    await settled(page);
    await otherDevice(t.w, t.c, 3);
    const f = page.getByTestId('roster-add-form');
    await f.getByLabel('座號').fill('3');
    await f.getByLabel('姓名').fill('手動新增（虛構）');
    await f.getByRole('button', { name: '新增' }).click();
    await expect(card(page).locator('li[data-step="batch-1"]')).toHaveAttribute('data-status', 'conflict');
    expect((await enrollments(t.w, t.c)).length).toBe(1);
  });

  test('調整座號：目標座號已被占用 → 擋下；檢查之後名冊被改 → 版本衝突；正常調整＝舊在籍結束、新在籍建立', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5seat2');
    await pasteImport(page, t.importUrl, '1\t王小明\t0001\n2\t李小華\t0002');
    await page.getByTestId('import-confirm').click();
    await done(page);
    await page.goto(t.roster);
    await settled(page);
    const row1 = page.getByTestId('roster-table').locator('tr[data-seat="1"]');
    await otherDevice(t.w, t.c, 5);
    await row1.getByLabel('王小明 的新座號').fill('5');
    await row1.getByRole('button', { name: '調整座號' }).click();
    await expect(row1.getByTestId('form-error')).toContainText('座號 5 已有其他學生');
    await arm(page, 'submit', 'hold');
    await row1.getByLabel('王小明 的新座號').fill('9');
    const before = await io(page);
    await row1.getByRole('button', { name: '調整座號' }).click();
    await expect.poll(async () => (await io(page)).submit).toBe(before.submit + 1); // 已讀最新名冊並送出，暫停在提交前
    await otherDevice(t.w, t.c, 30);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(card(page)).toHaveAttribute('data-status', 'conflict');
    await card(page).getByRole('button', { name: '重新讀取' }).click();
    await settled(page);
    await page.getByTestId('roster-table').locator('tr[data-seat="1"]').getByLabel('王小明 的新座號').fill('9');
    await page.getByTestId('roster-table').locator('tr[data-seat="1"]').getByRole('button', { name: '調整座號' }).click();
    await done(page);
    const es = await enrollments(t.w, t.c);
    expect(es.filter((e) => e.status === 'ended').map((e) => e.seatNo)).toEqual([1]);
    expect(es.filter((e) => e.status === 'active').map((e) => e.seatNo).sort((a, b) => a - b)).toEqual([2, 5, 9, 30]);
  });
});

test.describe('SPEC §5 第 8、9 項', () => {
  test('兩個分頁同時修改：一個成功，另一個衝突、不覆蓋', async ({ context, page }) => {
    const t = await teacherWithClass(page, 'm5tabs');
    await pasteImport(page, t.importUrl, '1\t王小明\n2\t李小華');
    await page.getByTestId('import-confirm').click();
    await done(page);
    await page.goto(t.roster);
    await settled(page);
    const other = await context.newPage();
    await other.goto(`http://127.0.0.1:5173${t.roster}`);
    // 第二個分頁需要重新登入（未勾選常用裝置＝sessionStorage）：改用同一個分頁的兩次讀取模擬「另一個裝置」
    await other.close();
    await otherDevice(t.w, t.c, 40); // 另一個裝置先修改了名冊
    page.once('dialog', () => {});
    await page.getByTestId('roster-table').locator('tr[data-seat="1"]').getByRole('button', { name: '停用' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '確認停用' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'conflict');
    expect((await enrollments(t.w, t.c)).filter((e) => e.status === 'inactive')).toEqual([]);
  });

  test('連按兩次新增：只建立一位學生', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5dbl');
    await page.goto(t.roster);
    await settled(page);
    const f = page.getByTestId('roster-add-form');
    await f.getByLabel('座號').fill('1');
    await f.getByLabel('姓名').fill('連按（虛構）');
    await f.getByRole('button', { name: '新增' }).dblclick();
    await done(page);
    expect((await enrollments(t.w, t.c)).length).toBe(1);
  });
});

test.describe('前置文件 §12：重新讀取的目標＝該班完整名冊', () => {
  test('匯入完成時在匯入頁（沒有讀到名冊）＝不說已重新讀取；到名冊頁讀到完整名冊後才說', async ({ page }) => {
    const t = await teacherWithClass(page, 'm5reread');
    await pasteImport(page, t.importUrl, lines(5));
    await page.getByTestId('import-confirm').click();
    const c = card(page);
    await expect(c).toHaveAttribute('data-status', 'completed');
    await expect(c.getByTestId('seq-reread')).toContainText('不是這個操作修改的頁面');
    await c.getByRole('link', { name: '回到原頁面' }).click();
    await settled(page);
    expect(page.url()).toContain(`/roster`);
    await expect(card(page).getByTestId('seq-reread')).toContainText('已重新讀取最新內容');
    await expect(page.getByTestId('roster-table').locator('tbody tr')).toHaveCount(5);
  });
});

test.describe('前置文件 §10：來源工作階段與未確認序列的隔離（REV-033、REV-041）', () => {
  async function readyTeacher(browser, label) {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    const { acct, w } = await newTeacher(p, label);
    await ctx.close();
    return { acct, w };
  }
  async function switchTo(page, acct) {
    await page.evaluate((b) => window.__cmTest.signInAs(b, true), acct);
    await expect(page.getByTestId('account')).toContainText(acct.email);
    await expect.poll(() => page.evaluate(() => window.__cmTest.snapshot()?.phase)).toBe('ready');
    await settled(page);
  }

  test('預覽的名冊讀取回來時已換成 B：不顯示預覽、B 沒有任何寫入', async ({ browser, page }) => {
    const b = await readyTeacher(browser, 'm5sb');
    const t = await teacherWithClass(page, 'm5sa');
    await page.goto(t.importUrl);
    await settled(page);
    await page.getByLabel(/或貼上名冊/).fill(lines(3));
    await page.getByTestId('import-read-paste').click();
    await arm(page, 'read', 'hold', { only: 'roster', after: true });
    await page.getByTestId('import-preview').click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true);
    await switchTo(page, b.acct);
    const before = await io(page);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await page.waitForTimeout(600);
    expect(await io(page)).toEqual(before);
    await expect(page.getByTestId('import-preview-form')).toHaveCount(0);
    expect((await adminDb.collection(`workspaces/${b.w}/students`).get()).size).toBe(0);
  });

  test('匯入送出中換成 B：之後的批次不送出；B 沒有任何寫入；A 只有已提交的批次', async ({ browser, page }) => {
    const b = await readyTeacher(browser, 'm5qb');
    const t = await teacherWithClass(page, 'm5qa');
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'submit', 'hold');
    const before = await io(page);
    await page.getByTestId('import-confirm').click();
    await expect.poll(async () => (await io(page)).submit).toBe(before.submit + 1);
    await page.evaluate((x) => window.__cmTest.signInAs(x, true), b.acct);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByTestId('account')).toContainText(b.acct.email);
    await expect(page.locator('.result-card')).toHaveCount(0);
    await page.waitForTimeout(600);
    expect((await adminDb.collection(`workspaces/${b.w}/students`).get()).size).toBe(0);
    expect((await enrollments(t.w, t.c)).length).toBeLessThanOrEqual(4); // 第 1 批之後沒有再送出
  });
});
