// PR #15 第 1 輪審查（REV-044～REV-047）的 E2E 反例：先在 43ceff9 上失敗，修正後通過。
// 全部經畫面操作；帳號與學生為虛構（example.test）。核對 DOM、伺服器文件、I/O 次數與收據。
import { expect, test } from '@playwright/test';
import { adminDb, arm, gotoApp, setAllowlist, setPrincipalStatus, signIn } from './helpers.js';
import { card, done, newTeacher, settled } from './m4-helpers.js';
import { enrollments, io, lines, otherDevice, pasteImport, students, teacherWithClass } from './m5-helpers.js';

const receiptsOf = async (w) => (await adminDb.collection(`workspaces/${w}/operationReceipts`).get()).docs.map((d) => d.data()).filter((r) => r.commandType === 'roster.add');
const step = (page, n) => card(page).locator(`li[data-step="batch-${n}"]`);
/** 一直按「查詢並續傳」直到序列完成（最多 3 次；修正前同帳號恢復後永遠完成不了） */
async function resumeUntilDone(page) {
  for (let i = 0; i < 3; i++) {
    if ((await card(page).getAttribute('data-status')) === 'completed') return;
    const b = card(page).getByRole('button', { name: '查詢並續傳' });
    if (!(await b.isVisible())) break;
    await b.click();
    await expect(card(page)).not.toHaveAttribute('data-status', 'sending');
  }
  await expect(card(page)).toHaveAttribute('data-status', 'completed', { timeout: 2000 });
}

test.describe('REV-044：同帳號重新登入後，尚未凍結的批次以新的 Firestore 實例續傳', () => {
  test('第 2 批回應遺失、第 3 批送出前讀取失敗 → 被動登出 → 同帳號登入 → 以原操作編號查詢第 2 批、第 3 批完成；已完成的不重送', async ({ context, page }) => {
    const t = await teacherWithClass(page, 'r44', '701（虛構）', { remember: true });
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'submit', 'loseResponse', { skip: 1 }); // 第 2 批提交後回應遺失
    await arm(page, 'read', 'unavailable', { only: 'rosterBatch', skip: 2 }); // 第 3 批送出前的讀取失敗
    await page.getByTestId('import-confirm').click();
    await expect(step(page, 2)).toHaveAttribute('data-status', 'unknown');
    await expect(card(page)).not.toHaveAttribute('data-status', 'sending');
    const lostOp = (await receiptsOf(t.w)).map((r) => r.operationId);
    expect(lostOp.length).toBe(2); // 第 1、2 批已提交（第 2 批只是回應遺失）
    // 被動登出（其他分頁登出）→ 同帳號重新登入
    const other = await context.newPage();
    await gotoApp(other);
    await other.getByTestId('logout').click();
    await expect(page.getByRole('button', { name: '使用 Google 帳號登入' })).toBeVisible();
    await other.close();
    await signIn(page, t.acct);
    await expect(step(page, 2)).toHaveAttribute('data-status', 'unknown');
    const before = await io(page);
    await resumeUntilDone(page);
    const after = await io(page);
    expect(after.submit - before.submit).toBe(1); // 只有第 3 批送出；第 1、2 批不重送
    const rs = await receiptsOf(t.w);
    expect(rs.length).toBe(3);
    expect(rs.map((r) => r.operationId).filter((x) => lostOp.includes(x)).length).toBe(2); // 原操作編號保留
    expect((await enrollments(t.w, t.c)).length).toBe(9);
    expect((await students(t.w)).length).toBe(9);
  });

  test('第 2 批送出前的讀取進行中換成 B：舊序列不再有任何 I/O；B 沒有寫入', async ({ browser, page }) => {
    const ctx = await browser.newContext();
    const bp = await ctx.newPage();
    const b = await newTeacher(bp, 'r44b');
    await ctx.close();
    const t = await teacherWithClass(page, 'r44a');
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'read', 'hold', { only: 'rosterBatch', after: true }); // 第 1 批的讀取回來時暫停
    await page.getByTestId('import-confirm').click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.readHoldReached())).toBe(true);
    const before = await io(page);
    await page.evaluate((x) => window.__cmTest.signInAs(x, true), b.acct);
    // M3：隔離後等進行中的讀取結束才啟用新帳號（REV-023）；放行讀取後 B 才會 READY
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByTestId('account')).toContainText(b.acct.email);
    await page.waitForTimeout(800);
    expect((await io(page)).submit).toBe(before.submit); // 舊序列沒有送出任何批次
    expect((await adminDb.collection(`workspaces/${b.w}/students`).get()).size).toBe(0);
    expect(await enrollments(t.w, t.c)).toEqual([]);
  });
});

test.describe('REV-045：沒有學號的學生，每批送出前以最新名冊重新辨識', () => {
  test('預覽後其他裝置加入同名、不同座號、沒有學號的學生：該批停止（需要重新確認），沒有建立學生、在籍或收據', async ({ page }) => {
    const t = await teacherWithClass(page, 'r45a');
    await pasteImport(page, t.importUrl, '10\t測試學生甲（虛構）');
    await expect(page.getByTestId('import-summary')).toContainText('新增 1 人');
    // 匯入的姓名經半形化（toHalfWidth）：伺服器上存的是「測試學生甲(虛構)」，其他裝置加入的是同一個姓名
    await otherDevice(t.w, t.c, 12, '測試學生甲(虛構)');
    await page.getByTestId('import-confirm').click();
    await expect(step(page, 1)).toHaveAttribute('data-status', 'conflict');
    await expect(card(page)).toContainText('名冊已變更');
    expect((await students(t.w)).length).toBe(1); // 只有其他裝置的那一位
    expect(await receiptsOf(t.w)).toEqual([]);
  });

  test('手動新增使用舊畫面名冊：送出前以伺服器的最新名冊辨識，出現同名學生時先詢問', async ({ page }) => {
    const t = await teacherWithClass(page, 'r45b');
    await page.goto(t.roster);
    await settled(page);
    await otherDevice(t.w, t.c, 12, '測試學生甲（虛構）');
    const f = page.getByTestId('roster-add-form');
    await f.getByLabel('座號').fill('10');
    await f.getByLabel('姓名').fill('測試學生甲（虛構）');
    await f.getByRole('button', { name: '新增' }).click();
    await expect(page.getByRole('dialog')).toContainText('名冊中已有');
    await page.getByRole('dialog').getByRole('button', { name: '返回' }).click();
    expect((await students(t.w)).length).toBe(1);
  });

  test('已選「不同人」之後又出現新的同名學生：該批停止，原本的選擇不沿用', async ({ page }) => {
    const t = await teacherWithClass(page, 'r45c');
    await pasteImport(page, t.importUrl, '1\t測試學生甲（虛構）');
    await page.getByTestId('import-confirm').click();
    await done(page);
    await pasteImport(page, t.importUrl, '10\t測試學生甲（虛構）');
    await page.getByTestId('import-rows').locator('tr[data-row="1"]').getByLabel('不同人（新增）').click();
    await otherDevice(t.w, t.c, 12, '測試學生甲(虛構)');
    await page.getByTestId('import-confirm').click();
    await expect(step(page, 1)).toHaveAttribute('data-status', 'conflict');
    expect((await students(t.w)).length).toBe(2);
  });
});

test.describe('REV-046：名冊保守停止（負責人方案 A）', () => {
  test('第 2 批回應遺失：第 3 批不開始；查詢到第 2 批的原收據後，第 3 批才送出', async ({ page }) => {
    const t = await teacherWithClass(page, 'r46a');
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'submit', 'loseResponse', { skip: 1 });
    await page.getByTestId('import-confirm').click();
    await expect(step(page, 2)).toHaveAttribute('data-status', 'unknown');
    await expect(card(page)).not.toHaveAttribute('data-status', 'sending');
    await expect(step(page, 3)).not.toHaveAttribute('data-status', 'completed');
    expect((await enrollments(t.w, t.c)).length).toBe(8); // 第 1、2 批（第 2 批已提交、回應遺失）
    await card(page).getByRole('button', { name: '查詢並續傳' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    expect((await enrollments(t.w, t.c)).length).toBe(9);
  });

  test('第 2 批版本衝突：第 3 批沒有提交；結束這次匯入後重新匯入同一份來源，已完成的不重建', async ({ page }) => {
    const t = await teacherWithClass(page, 'r46b');
    await pasteImport(page, t.importUrl, lines(9));
    await arm(page, 'submit', 'hold', { skip: 1 }); // 第 2 批提交前暫停
    await page.getByTestId('import-confirm').click();
    await expect.poll(() => page.evaluate(() => window.__cmTest.submitHoldReached())).toBe(true);
    await otherDevice(t.w, t.c, 50);
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(step(page, 2)).toHaveAttribute('data-status', 'conflict');
    await expect(card(page)).not.toHaveAttribute('data-status', 'sending');
    await page.waitForTimeout(500);
    expect((await enrollments(t.w, t.c)).map((e) => e.seatNo).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 50]); // 第 3 批沒有提交
    // 結束這次匯入（未送出的不送出），再重新匯入同一份來源
    await card(page).getByRole('button', { name: '結束這次匯入' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '確認結束' }).click();
    await card(page).getByRole('button', { name: '關閉' }).click();
    await pasteImport(page, t.importUrl, lines(9));
    await expect(page.getByTestId('import-summary')).toContainText('新增 5 人｜不新增 4 人');
    await page.getByTestId('import-confirm').click();
    await done(page);
    expect((await enrollments(t.w, t.c)).length).toBe(10);
    expect(new Set((await students(t.w)).map((x) => x.studentNumber).filter(Boolean)).size).toBe(9);
  });

  test('第 2 批座號被占用（送出前檢查）：第 3 批沒有提交', async ({ page }) => {
    const t = await teacherWithClass(page, 'r46c');
    await pasteImport(page, t.importUrl, lines(9));
    await otherDevice(t.w, t.c, 6);
    await page.getByTestId('import-confirm').click();
    await expect(step(page, 2)).toHaveAttribute('data-status', 'conflict');
    await expect(card(page)).not.toHaveAttribute('data-status', 'sending');
    await page.waitForTimeout(500);
    expect((await enrollments(t.w, t.c)).map((e) => e.seatNo).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 6]);
  });
});

test.describe('REV-047：送出前的讀取被拒＝重新確認帳號', () => {
  test('預覽後白名單被撤銷：第 1 批送出前的讀取被拒 → 尚未送出、重新確認帳號（尚未開通）；沒有提交與收據', async ({ page }) => {
    const t = await teacherWithClass(page, 'r47a');
    await pasteImport(page, t.importUrl, lines(5));
    await setAllowlist(t.acct.email, 'revoked');
    const before = await io(page);
    await page.getByTestId('import-confirm').click();
    await expect(page.getByTestId('not-activated')).toBeVisible();
    expect((await io(page)).submit).toBe(before.submit);
    expect(await receiptsOf(t.w)).toEqual([]);
  });

  test('預覽後帳號被停用：重新確認帳號（已停用）', async ({ page }) => {
    const t = await teacherWithClass(page, 'r47b');
    await pasteImport(page, t.importUrl, lines(5));
    await setPrincipalStatus(t.uid, 'disabled');
    await page.getByTestId('import-confirm').click();
    await expect(page.getByTestId('disabled')).toBeVisible();
    expect(await receiptsOf(t.w)).toEqual([]);
  });
});
