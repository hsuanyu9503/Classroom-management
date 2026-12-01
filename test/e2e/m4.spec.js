// M4：SPEC §5 第 3、4、6、7 項；HANDOFF §4.1 REV-011（課表與調課的解析）、REV-012（多格課表的逐筆受控寫入）。
// 全部經畫面操作；每個測試各自一個新的白名單帳號（虛構，example.test）。「今天」以測試建置的 setToday 指定。
import { expect, test } from '@playwright/test';
import { SEED, adminDb, arm, freshAccount, gotoApp, principalByEmail, signIn, signInReady } from './helpers.js';

const card = (page) => page.locator('.result-card').first();
async function done(page) {
  await expect(card(page)).toHaveAttribute('data-status', 'completed');
  await card(page).getByRole('button', { name: '關閉' }).click();
}

async function newTeacher(page, label) {
  const acct = await freshAccount(label);
  await gotoApp(page);
  await signIn(page, acct);
  await expect(page.getByTestId('activated')).toBeVisible();
  await done(page); // 建立個人空間的結果元件
  const [p] = await principalByEmail(acct.email);
  return { acct, uid: p.id, w: `ws_${p.id}` };
}

/** 等待頁面的讀取都結束（不在讀取中才開始操作） */
async function settled(page) {
  await expect(page.locator('main [role=status]').filter({ hasText: '載入中' })).toHaveCount(0);
}

async function createClass(page, { name, role = '導師班', subject = '' }) {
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

async function setTerm(page, termId = '115-1', start = '2026-08-30', end = '2027-01-21', label = '115 上學期') {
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
async function setCells(page, cells, termId = '115-1') {
  await page.goto(`/#/timetable/${termId}`);
  await settled(page);
  const f = page.getByTestId('timetable-form');
  for (const c of cells) {
    await f.locator(`select[data-slot="${c.key}"]`).selectOption(c.className ? { label: c.className } : '');
    await f.locator(`input[data-subject="${c.key}"]`).fill(c.subject ?? '');
  }
  await f.getByTestId('timetable-submit').click();
}

async function addDay(page, { date, type = '假日', makeup, label }) {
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

async function todayAt(page, date) {
  await page.evaluate((d) => window.__cmTest.setToday(d), date);
  await page.goto('/#/timetable');
  await page.goto('/#/');
  const t = page.getByTestId('today');
  await expect(t).toContainText(date);
  await expect(t.getByTestId('day-result')).toBeVisible();
  return t;
}

test.describe('SPEC §5 第 3 項：平台管理者', () => {
  test('新增白名單 → 對方可以登入；撤銷 → 對方下一次讀寫被拒（A3）；讀寫其他老師的班級一律被拒；自己的空間可以建班（D-39）', async ({ browser, page }) => {
    const email = `added.${Date.now().toString(36)}@example.test`;
    await gotoApp(page);
    await signInReady(page, SEED.admin);
    await page.getByRole('link', { name: '使用者名單' }).click();
    const f = page.getByTestId('allowlist-form');
    await f.getByLabel('Google 帳號 email').fill(email);
    await f.getByLabel('備註').fill('E2E 虛構');
    await f.getByRole('button', { name: '加入白名單' }).click();
    await done(page);
    await expect(page.getByTestId('allowlist')).toContainText(email);
    // 對方登入：第一次登入建立個人空間
    const ctx2 = await browser.newContext();
    const other = await ctx2.newPage();
    await gotoApp(other);
    await signIn(other, { sub: `google-${email}`, email, name: '新同事（虛構）' });
    await expect(other.getByTestId('activated')).toBeVisible();
    // 撤銷
    await page.getByTestId(`revoke-${email}`).click();
    await page.getByRole('dialog').getByRole('button', { name: '確認撤銷' }).click();
    await done(page);
    await expect(page.locator(`tr[data-email="${email}"]`)).toContainText('已撤銷');
    // 對方的下一次讀取（還沒讀過的日期的調課）被拒 → 重新確認 → A3
    await other.goto('/#/changes/2026-12-08');
    await expect(other.getByTestId('not-activated')).toBeVisible();
    await ctx2.close();
    // 平台管理者讀寫其他老師的班級：被拒（D-06）
    const probe = await page.evaluate(() => window.__cmTest.probe());
    for (const k of ['readOtherWorkspace', 'listOtherClasses', 'readOtherClass', 'writeOtherClass']) expect(probe[k], k).toBe('permission-denied');
    // D-39：在自己的空間建班
    await createClass(page, { name: '管理者的班（虛構）' });
    await page.goto('/#/');
    await expect(page.getByTestId('class-list')).toContainText('管理者的班（虛構）');
  });

  test('一般老師沒有「使用者名單」，直接開網址是無法存取', async ({ page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01);
    await expect(page.getByRole('link', { name: '使用者名單' })).toHaveCount(0);
    await page.goto('/#/admin/users');
    await expect(page.getByTestId('inaccessible')).toBeVisible();
  });
});

test.describe('SPEC §5 第 4 項：建班', () => {
  test('科任班沒填科目不能送出；導師班與科任班建立成功；不能把班級建在別人的空間', async ({ page }) => {
    await newTeacher(page, 'm4class');
    await page.goto('/#/classes/new');
    const f = page.getByTestId('class-form');
    await f.getByLabel('班級名稱').fill('801');
    await f.getByLabel('學期').fill('115-1');
    await f.getByLabel('科任班').check();
    await f.getByRole('button', { name: '確認建立' }).click();
    await expect(page.getByTestId('form-error')).toContainText('科任班必須填寫科目');
    await expect(page.locator('.result-card')).toHaveCount(0); // 沒有送出
    await f.getByLabel('科目').fill('英語');
    await f.getByRole('button', { name: '確認建立' }).click();
    await done(page);
    await createClass(page, { name: '701' });
    await page.goto('/#/');
    await expect(page.getByTestId('class-list')).toContainText('801');
    await expect(page.getByTestId('class-list')).toContainText('115-1｜科任班｜英語');
    const probe = await page.evaluate(() => window.__cmTest.probe());
    expect(probe.writeOtherClass).toBe('permission-denied');
    expect(probe.readOtherClass).toBe('permission-denied');
  });

  test('C3 班級設定：修改名稱後畫面依重新讀取的內容顯示；封存後標示已封存、不能再修改', async ({ page }) => {
    await newTeacher(page, 'm4settings');
    await createClass(page, { name: '702' });
    await page.goto('/#/');
    await page.getByRole('link', { name: /702/ }).click();
    await page.getByTestId('class-settings-link').click();
    const f = page.getByTestId('class-settings-form');
    await f.getByLabel('班級名稱').fill('702（改）');
    await f.getByRole('button', { name: '儲存修改' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('702（改）｜班級設定');
    await card(page).getByRole('button', { name: '關閉' }).click();
    await page.getByTestId('archive-class').click();
    await page.getByRole('dialog').getByRole('button', { name: '確認封存' }).click();
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(page.getByText('這個班已封存，不能再修改。')).toBeVisible();
  });
});

test.describe('SPEC §5 第 6 項＋REV-011：課表、調課、日曆', () => {
  test('今天的課與課表一致；調課只影響當天；撤回回到學期課表；假日不顯示課程、調課不生效並標示；補課日依指定的星期', async ({ page }) => {
    await newTeacher(page, 'm4today');
    await createClass(page, { name: '701' });
    await createClass(page, { name: '803', role: '科任班', subject: '英語' });
    await setTerm(page);
    await setCells(page, [{ key: '1-1', className: '701', subject: '國文' }, { key: '1-2', className: '803', subject: '英語' }]);
    await done(page);
    // 2026-12-07 星期一
    let t = await todayAt(page, '2026-12-07');
    await expect(t.locator('.lesson')).toHaveCount(2);
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('701｜國文');
    await expect(t.locator('.lesson[data-period="2"]')).toContainText('803｜英語');
    // 調課：只影響 2026-12-07
    await page.goto('/#/changes/2026-12-07');
    const f = page.getByTestId('change-form');
    await f.getByLabel('節次').selectOption({ label: '第 1 節' });
    await f.getByLabel('調課方式').selectOption({ label: '改成其他課' });
    await f.getByLabel('班級').selectOption({ label: '803' });
    await f.getByLabel('科目').fill('英語');
    await f.getByRole('button', { name: '送出調課' }).click();
    await done(page);
    t = await todayAt(page, '2026-12-07');
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('803｜英語');
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('調課');
    t = await todayAt(page, '2026-12-14'); // 下一個星期一不受影響
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('701｜國文');
    // 撤回：回到學期課表
    await page.goto('/#/changes/2026-12-07');
    await page.getByTestId('revert-1').click();
    await done(page);
    t = await todayAt(page, '2026-12-07');
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('701｜國文');
    await expect(t.locator('.lesson[data-period="1"]')).not.toContainText('調課');
    // 假日：沒有課；當天的加課不生效並標示（D42-Q3）
    await page.goto('/#/changes/2026-12-14');
    const g = page.getByTestId('change-form');
    await g.getByLabel('節次').selectOption({ label: '第 3 節' });
    await g.getByLabel('調課方式').selectOption({ label: '加課' });
    await g.getByLabel('班級').selectOption({ label: '701' });
    await g.getByLabel('科目').fill('補課');
    await g.getByRole('button', { name: '送出調課' }).click();
    await done(page);
    await addDay(page, { date: '2026-12-14', label: '假日（虛構）' });
    t = await todayAt(page, '2026-12-14');
    await expect(t.getByTestId('day-result')).toHaveAttribute('data-reason', 'holiday');
    await expect(t.locator('.lesson')).toHaveCount(0);
    await expect(t.getByTestId('day-warning')).toContainText('第 3 節的調課沒有套用：這天假日');
    // 補課日：2026-12-12（星期六）比照星期一
    await addDay(page, { date: '2026-12-12', type: '補課日', makeup: '一', label: '補課（虛構）' });
    t = await todayAt(page, '2026-12-12');
    await expect(t).toContainText('補課日：比照星期一的課表');
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('701｜國文');
    // 週末（沒有補課）
    t = await todayAt(page, '2026-12-13');
    await expect(t.getByTestId('day-result')).toHaveAttribute('data-reason', 'weekend');
    // 寒假（不在學期內）
    t = await todayAt(page, '2027-01-25');
    await expect(t.getByTestId('day-result')).toHaveAttribute('data-reason', 'no-term');
  });

  test('REV-011：封存班級標示不可點名、節數改少後標示超過、取消與撤回能區分', async ({ page }) => {
    await newTeacher(page, 'm4rev11');
    await createClass(page, { name: '701' });
    await createClass(page, { name: '舊班' });
    await setTerm(page);
    await setCells(page, [{ key: '1-1', className: '701', subject: '國文' }, { key: '1-2', className: '舊班', subject: '數學' }, { key: '1-6', className: '701', subject: '體育' }]);
    await done(page);
    // 封存「舊班」
    await page.goto('/#/');
    await page.getByRole('link', { name: /舊班/ }).click();
    await page.getByTestId('class-settings-link').click();
    await page.getByTestId('archive-class').click();
    await page.getByRole('dialog').getByRole('button', { name: '確認封存' }).click();
    await done(page);
    // 星期一節數改成 4
    await page.goto('/#/settings');
    const s = page.getByTestId('schedule-form');
    await s.getByLabel('星期一節數').selectOption({ label: '4 節' });
    await s.getByRole('button', { name: '儲存節次設定' }).click();
    await done(page);
    // 第 1 節取消（不是撤回）
    await page.goto('/#/changes/2026-12-07');
    const f = page.getByTestId('change-form');
    await f.getByLabel('節次').selectOption({ label: '第 1 節' });
    await f.getByLabel('調課方式').selectOption({ label: '取消這一節' });
    await f.getByRole('button', { name: '送出調課' }).click();
    await done(page);
    const t = await todayAt(page, '2026-12-07');
    await expect(t.locator('.lesson[data-period="1"]')).toContainText('已取消');
    await expect(t.locator('.lesson[data-period="1"] a')).toHaveCount(0); // 不可進入
    await expect(t.locator('.lesson[data-period="2"]')).toContainText('已封存，不可點名');
    await expect(t.locator('.lesson[data-period="2"] a')).toHaveCount(0);
    await expect(t.locator('.lesson[data-period="6"]')).toContainText('超過當天節數');
    // 課表頁也標示
    await page.goto('/#/timetable/115-1');
    await expect(page.getByTestId('timetable-form')).toContainText('已封存');
    await expect(page.getByTestId('timetable-form')).toContainText('超過當天節數');
  });

  test('學期不得重疊、超過 200 天（D42-Q6）；建議日期由老師確認後才送出', async ({ page }) => {
    await newTeacher(page, 'm4term');
    await setTerm(page);
    await page.goto('/#/settings');
    const f = page.getByTestId('term-form');
    await f.getByLabel('學期代碼').fill('115-2');
    await f.getByRole('button', { name: '填入建議日期' }).click();
    await expect(f.getByLabel('開始日')).toHaveValue('2027-02-11');
    await expect(page.locator('.result-card')).toHaveCount(0); // 填入建議值不會送出
    await f.getByLabel('開始日').fill('2027-01-10');
    await f.getByRole('button', { name: '儲存學期' }).click();
    await expect(page.getByTestId('form-error')).toContainText('重疊');
    await f.getByLabel('開始日').fill('2027-02-11');
    await f.getByLabel('結束日（不含這一天）').fill('2027-12-31');
    await f.getByRole('button', { name: '儲存學期' }).click();
    await expect(page.getByTestId('form-error')).toContainText('200');
  });

  test('國定假日（D42-Q2）：預覽 → 勾選 → 確認後逐筆建立，逐筆顯示結果', async ({ page }) => {
    const { w } = await newTeacher(page, 'm4holiday');
    await setTerm(page);
    await page.goto('/#/settings/2026-10');
    await page.getByTestId('holiday-preview').click();
    const boxes = page.locator('input[name=holiday]');
    const n = await boxes.count();
    expect(n).toBeGreaterThan(5);
    for (let i = 2; i < n; i++) await boxes.nth(i).uncheck(); // 只加入前兩天
    await page.getByTestId('holiday-confirm').click();
    await expect(card(page)).toHaveAttribute('data-status', 'completed');
    await expect(card(page).locator('li[data-status="completed"]')).toHaveCount(2);
    const snap = await adminDb.collection(`workspaces/${w}/calendarDays`).get();
    expect(snap.size).toBe(2);
  });
});

test.describe('讀取完成時重建畫面', () => {
  test('日曆還在讀取時填的內容與焦點，讀完後仍在；送出後依重新讀取的結果顯示', async ({ page }) => {
    await newTeacher(page, 'm4typed');
    await setTerm(page);
    await page.evaluate(() => { window.__hold = window.__cmTest.arm('read', 'hold', { only: 'calendarDays' }); });
    await page.goto('/#/settings/2026-11');
    await expect(page.getByText('日曆載入中…')).toBeVisible();
    const f = page.getByTestId('day-form');
    await f.getByLabel('日期').fill('2026-11-20');
    await f.getByLabel('類型').selectOption({ label: '停課' });
    await f.getByLabel('名稱').fill('颱風（虛構）');
    await f.getByLabel('名稱').focus();
    await page.evaluate(() => window.__hold.release());
    await expect(page.getByText('這個月沒有例外日。')).toBeVisible();
    await expect(f.getByLabel('日期')).toHaveValue('2026-11-20');
    await expect(f.getByLabel('類型')).toHaveValue('no-school');
    await expect(f.getByLabel('名稱')).toHaveValue('颱風（虛構）');
    await expect(f.getByLabel('名稱')).toBeFocused();
    await f.getByRole('button', { name: '儲存這一天' }).click();
    await done(page);
    await expect(page.getByTestId('day-list')).toContainText('颱風（虛構）');
    await expect(f.getByLabel('名稱')).toHaveValue('');
  });
});

test.describe('REV-012：多格課表逐筆受控寫入', () => {
  test('第 2 格回應遺失、第 3 格版本衝突：逐格顯示；續傳只查詢第 2 格；衝突的格子不重送；只有一次修改', async ({ page }) => {
    const { w } = await newTeacher(page, 'm4rev12');
    await createClass(page, { name: '701' });
    await setTerm(page);
    await arm(page, 'submit', 'hold'); // 第 1 格送出前暫停
    await arm(page, 'submit', 'loseResponse', { skip: 1 }); // 第 2 格提交後回應遺失
    await setCells(page, [{ key: '1-1', className: '701', subject: '國文' }, { key: '1-2', className: '701', subject: '數學' }, { key: '1-3', className: '701', subject: '自然' }]);
    await expect(card(page)).toHaveAttribute('data-status', 'sending');
    // 第 3 格在凍結之後被其他裝置建立（版本改變）
    await adminDb.doc(`workspaces/${w}/timetables/115-1/slots/1-3`).set({ termId: '115-1', slotKey: '1-3', classId: null, subject: null, status: 'removed', version: 1, lastOperationId: 'x', updatedAt: new Date(), updatedBy: 'x' });
    await page.evaluate(() => window.__cmTest.releaseAll());
    const c = card(page);
    await expect(c.locator('li[data-step="1-1"]')).toHaveAttribute('data-status', 'completed');
    await expect(c.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'unknown');
    await expect(c.locator('li[data-step="1-3"]')).toHaveAttribute('data-status', 'conflict');
    await expect(c).not.toHaveAttribute('data-status', 'completed'); // 不得整體顯示成功
    await expect(c).toContainText('1／3 完成');
    const before = await page.evaluate(() => window.__cmTest.ioCount());
    await c.getByRole('button', { name: '查詢並續傳' }).click();
    await expect(c.locator('li[data-step="1-2"]')).toHaveAttribute('data-status', 'completed');
    await expect(c.locator('li[data-step="1-3"]')).toHaveAttribute('data-status', 'conflict');
    const after = await page.evaluate(() => window.__cmTest.ioCount());
    expect(after.submit).toBe(before.submit); // 查到收據即完成，沒有重送；衝突的格子不重送
    expect(after.query).toBe(before.query + 1);
    const s2 = (await adminDb.doc(`workspaces/${w}/timetables/115-1/slots/1-2`).get()).data();
    expect(s2.version).toBe(1); // 只有一次修改
    expect(s2.subject).toBe('數學');
    // 衝突：重新讀取後由使用者重新確認
    await c.getByRole('button', { name: '重新讀取' }).click();
    await expect(page.getByTestId('timetable-form').locator('select[data-slot="1-3"]')).toHaveValue('');
  });
});

test.describe('SPEC §5 第 7 項：切換班級', () => {
  test('兩個班之間切換：班級頁與班級設定都換成另一班，沒有殘留', async ({ page }) => {
    await newTeacher(page, 'm4switch');
    await createClass(page, { name: '甲班（虛構）' });
    await createClass(page, { name: '乙班（虛構）', role: '科任班', subject: '音樂' });
    await page.goto('/#/');
    const bar = page.locator('.account-bar');
    await bar.getByLabel('目前班級').selectOption({ label: '甲班（虛構）（115-1）' });
    await expect(page.getByTestId('class-view')).toContainText('導師班');
    await page.getByTestId('class-settings-link').click();
    await expect(page.getByTestId('class-settings-form').getByLabel('班級名稱')).toHaveValue('甲班（虛構）');
    await bar.getByLabel('目前班級').selectOption({ label: '乙班（虛構）（115-1）' });
    await expect(page.getByTestId('class-view')).toContainText('音樂');
    await expect(page.getByTestId('class-view')).not.toContainText('甲班');
    await page.getByTestId('class-settings-link').click();
    await expect(page.getByTestId('class-settings-form').getByLabel('班級名稱')).toHaveValue('乙班（虛構）');
    await expect(page.locator('#main')).not.toContainText('甲班');
  });
});
