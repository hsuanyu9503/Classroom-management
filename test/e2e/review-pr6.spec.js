// PR #6 第 1 輪獨立審查（Reviewed Head 9344ab8）的 E2E 反例：REV-022～027、029～031。
// 每個測試寫的是「修正後應有的行為」；修正前的結果記錄在 docs/reviews/PR6-review-1.md。
// 「另一個分頁」：同一個 browser context 的第二個頁面；勾選常用裝置（localStorage）時兩個分頁共用登入。
import { expect, test } from '@playwright/test';
import {
  SEED, addClass, arm, browserStorage, freshAccount, gotoApp, principalByEmail, resultCard, setAllowlist,
  setPrincipalStatus, signIn, signInReady,
} from './helpers.js';

const signInButton = (page) => page.getByRole('button', { name: '使用 Google 帳號登入' });
const bodyText = (page) => page.locator('body').innerText();
const ui = (page) => page.evaluate(() => window.__cmTest.uiSnapshot());
const mem = (page) => page.evaluate(() => JSON.stringify(window.__cmTest.snapshot()));

/** 頁面（DOM、畫面快取、工作階段記憶體）都沒有某個帳號的資料 */
async function expectNoTrace(page, needles) {
  const text = await bodyText(page);
  const cache = JSON.stringify(await ui(page));
  const memory = await mem(page);
  for (const n of needles) {
    expect(text, `DOM 含 ${n}`).not.toContain(n);
    expect(cache, `畫面快取含 ${n}`).not.toContain(n);
    expect(memory, `工作階段記憶體含 ${n}`).not.toContain(n);
  }
}

async function readyWithClass(page, acct) {
  await gotoApp(page);
  await signIn(page, acct, { remember: true });
  await expect(page.getByTestId('activated')).toBeVisible();
  const [p] = await principalByEmail(acct.email);
  const cls = await addClass(p.id);
  await page.getByRole('button', { name: '關閉' }).click();
  await page.goto(`/#/classes/${cls.workspaceId}/${cls.classId}`);
  await expect(page.getByTestId('class-view')).toContainText(cls.name);
  return { uid: p.id, ...cls };
}

test.describe('REV-022／REV-031 第 1、2 點：帳號切換與被動登出時立即隔離', () => {
  test('另一個分頁以其他帳號登入、而這個分頁的實例結束被延遲：立即不顯示前一個帳號的資料；收尾後才顯示新帳號', async ({ context, page }) => {
    const acct = await freshAccount('iso');
    const a = await readyWithClass(page, acct);
    await page.evaluate(() => window.__cmTest.holdTerminate());
    const other = await context.newPage();
    await gotoApp(other);
    await other.evaluate((b) => window.__cmTest.signInAs(b, true), SEED.a17);
    await expect(page.getByTestId('transition')).toBeVisible();
    await expectNoTrace(page, [acct.email, a.name, a.workspaceId, a.uid]);
    await expect(page.getByTestId('account')).toHaveCount(0);
    await page.evaluate(() => window.__cmTest.releaseTerminate());
    await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
    await expect(page.getByText('已切換帳號：先前帳號的資料與尚未確認的操作已清除。')).toBeVisible();
    await expectNoTrace(page, [acct.email, a.name, a.workspaceId, a.uid]);
  });

  test('另一個分頁登出（被動結束）：這個分頁立即回到登入頁，沒有前一個帳號的資料', async ({ context, page }) => {
    const acct = await freshAccount('passive');
    const a = await readyWithClass(page, acct);
    const other = await context.newPage();
    await gotoApp(other);
    await expect(other.getByTestId('account')).toContainText(acct.email);
    await other.getByTestId('logout').click();
    await expect(signInButton(page)).toBeVisible();
    await expect(page.getByText('登入已結束，請重新登入。')).toBeVisible();
    await expectNoTrace(page, [acct.email, a.name, a.workspaceId, a.uid]);
    expect(page.url()).not.toContain(a.classId);
  });

  test('送出進行中被切換帳號：立即遮蔽；送出結束前不啟用新帳號、提示可重新整理；結束後才啟用', async ({ context, page }) => {
    test.setTimeout(60_000);
    const acct = await freshAccount('inflight');
    await gotoApp(page);
    await arm(page, 'submit', 'hold');
    await signIn(page, acct, { remember: true });
    await expect(resultCard(page)).toHaveAttribute('data-status', 'sending');
    const other = await context.newPage();
    await gotoApp(other);
    await other.evaluate((b) => window.__cmTest.signInAs(b, true), SEED.a17);
    await expect(page.getByTestId('transition')).toBeVisible();
    await expectNoTrace(page, [acct.email]);
    await expect(page.getByTestId('transition-stuck')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('account')).toHaveCount(0); // 新帳號尚未啟用
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
    await expectNoTrace(page, [acct.email]);
  });

  test('登出確認視窗開啟時另一個分頁以其他帳號登入：視窗關閉、前一個帳號被遮蔽，不會把新帳號登出', async ({ context, page }) => {
    const acct = await freshAccount('dialog');
    await gotoApp(page);
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct, { remember: true });
    await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
    await page.getByTestId('logout').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const other = await context.newPage();
    await gotoApp(other);
    await other.evaluate((b) => window.__cmTest.signInAs(b, true), SEED.a17);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
    await expectNoTrace(page, [acct.email]);
    await expect(other.getByTestId('account')).toContainText(SEED.a17.email); // 沒有被登出
  });
});

test.describe('REV-024／REV-031 第 4 點：登出失敗與延遲', () => {
  test('signOut 失敗：不顯示「已登出」、資料已清除、不能直接登入；登入憑證仍在；再試一次成功後才清除', async ({ page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01);
    await page.evaluate(() => window.__cmTest.failNextSignOut('auth/network-request-failed'));
    await page.getByTestId('logout').click();
    await expect(page.getByTestId('sign-out-failed')).toBeVisible();
    await expect(page.getByText('已登出。')).toHaveCount(0);
    await expect(signInButton(page)).toHaveCount(0);
    await expectNoTrace(page, [SEED.sc01.className, SEED.sc01.workspaceId]);
    expect(Object.keys((await browserStorage(page)).session)).toEqual(['firebase:authUser:demo-api-key:[DEFAULT]']);
    await page.getByTestId('retry-sign-out').click();
    await expect(signInButton(page)).toBeVisible();
    await expect(page.getByText('已登出。')).toBeVisible();
    expect((await browserStorage(page)).session).toEqual({});
  });

  test('signOut 延遲：登出期間保持遮蔽、沒有登入按鈕；完成後才可以登入', async ({ page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01);
    await page.evaluate(() => window.__cmTest.holdSignOut());
    await page.getByTestId('logout').click();
    await expect(page.getByTestId('transition')).toBeVisible();
    await expect(signInButton(page)).toHaveCount(0);
    await expectNoTrace(page, [SEED.sc01.className]);
    await page.evaluate(() => window.__cmTest.releaseSignOut());
    await expect(signInButton(page)).toBeVisible();
    await signInReady(page, SEED.a17); // 快速重登入
  });
});

test.describe('REV-025／REV-031 第 5、6 點：D-43 常用裝置', () => {
  test('A 勾選後登入、登出；B 不碰勾選框直接登入：預設不勾，B 只用 sessionStorage', async ({ page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01, { remember: true });
    await page.getByTestId('logout').click();
    await expect(signInButton(page)).toBeVisible();
    await expect(page.getByLabel('這是我的常用裝置')).not.toBeChecked();
    await signInReady(page, SEED.a17); // 不碰勾選框
    const s = await browserStorage(page);
    expect(Object.keys(s.local)).toEqual([]);
    expect(Object.keys(s.session)).toEqual(['firebase:authUser:demo-api-key:[DEFAULT]']);
  });

  test('實際關閉分頁後再開啟：未勾選＝需要重新登入；勾選＝仍登入', async ({ context }) => {
    const p1 = await context.newPage();
    await gotoApp(p1);
    await signInReady(p1, SEED.sc01);
    await p1.close();
    const p2 = await context.newPage();
    await gotoApp(p2);
    await expect(signInButton(p2)).toBeVisible();
    await signInReady(p2, SEED.a17, { remember: true });
    await p2.close();
    const p3 = await context.newPage();
    await gotoApp(p3);
    await expect(p3.getByTestId('account')).toContainText(SEED.a17.email);
  });
});

test.describe('REV-026／REV-031 第 7 點：權限撤銷、停用', () => {
  test('班級已載入後白名單被撤銷：下一次讀取被拒 → 權限已變更 → A3；班級資料從畫面與快取清除', async ({ page }) => {
    const acct = await freshAccount('revoke');
    const a = await readyWithClass(page, acct);
    await setAllowlist(acct.email, 'revoked');
    await page.goto(`/#/classes/${a.workspaceId}/CLASS-OTHER`); // 自己空間的下一次讀取
    await expect(page.getByTestId('not-activated')).toBeVisible();
    await expect(page.getByText('權限已變更，已重新確認你的帳號。')).toBeVisible();
    const cache = JSON.stringify(await ui(page));
    expect(cache).not.toContain(a.name);
    expect(await bodyText(page)).not.toContain(a.name);
    const snap = JSON.parse(await mem(page));
    expect(snap.workspaceId).toBeNull();
    expect(snap.principal).toBeNull();
  });

  test('登入後帳號被停用：下一次讀取被拒 → 停用畫面；已停用帳號登入也是停用畫面', async ({ page, context }) => {
    const acct = await freshAccount('disable');
    const a = await readyWithClass(page, acct);
    await setPrincipalStatus(a.uid, 'disabled');
    await page.goto(`/#/classes/${a.workspaceId}/CLASS-OTHER`);
    await expect(page.getByTestId('disabled')).toContainText('已停用');
    expect(await bodyText(page)).not.toContain(a.name);
    // 另一個新分頁（共用登入）：一開始就是停用畫面
    const other = await context.newPage();
    await gotoApp(other);
    await expect(other.getByTestId('disabled')).toBeVisible();
  });

  test('結果不明後撤銷、重送被拒：重新確認帳號 → A3，原操作保留（結果仍顯示）', async ({ page }) => {
    const acct = await freshAccount('denyresend');
    await gotoApp(page);
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct);
    const card = resultCard(page);
    await expect(card).toHaveAttribute('data-status', 'unknown');
    const opId = await card.getAttribute('data-operation-id');
    await setAllowlist(acct.email, 'revoked');
    await card.getByRole('button', { name: '重新送出同一操作' }).click();
    await expect(page.getByTestId('not-activated')).toBeVisible();
    await expect(resultCard(page)).toHaveAttribute('data-operation-id', opId);
    await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown_forbidden');
  });
});

test.describe('REV-027／REV-031 第 8 點：舊操作參照', () => {
  test('換帳號後實際呼叫保存的舊操作 send／query：資料層沒有任何 I/O', async ({ context, page }) => {
    const acct = await freshAccount('oldref');
    await gotoApp(page);
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct, { remember: true });
    await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
    expect(await page.evaluate(() => window.__cmTest.keepOperations())).toBe(1);
    const other = await context.newPage();
    await gotoApp(other);
    await other.evaluate((b) => window.__cmTest.signInAs(b, true), SEED.a17);
    await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
    const before = await page.evaluate(() => window.__cmTest.ioCount());
    await page.evaluate(() => window.__cmTest.sendKept());
    await page.evaluate(() => window.__cmTest.queryKept());
    expect(await page.evaluate(() => window.__cmTest.ioCount())).toEqual(before);
    expect((await principalByEmail(acct.email))[0].version).toBe(1); // 只有原本那一次
  });
});

test.describe('REV-029：A4 失敗復原', () => {
  test('建立個人空間時白名單被撤銷（第一次送出就被拒）：重新確認帳號 → A3，顯示未獲允許的結果', async ({ page }) => {
    const acct = await freshAccount('a4deny');
    await gotoApp(page);
    await arm(page, 'submit', 'hold');
    await signIn(page, acct);
    await expect(resultCard(page)).toHaveAttribute('data-status', 'sending');
    await setAllowlist(acct.email, 'revoked');
    await page.evaluate(() => window.__cmTest.releaseAll());
    await expect(page.getByTestId('not-activated')).toBeVisible();
    await expect(resultCard(page)).toContainText('× 無法存取');
    expect(await principalByEmail(acct.email)).toHaveLength(0);
  });
});

test.describe('REV-030：重新整理後的說明', () => {
  test('提交前結果不明（額度用完）後重新整理：說明先前結果無法自動確認；不自動建立新操作，由使用者按「建立個人空間」', async ({ page }) => {
    const acct = await freshAccount('reload1');
    await gotoApp(page);
    await arm(page, 'submit', 'quota');
    await signIn(page, acct);
    await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
    page.on('dialog', (d) => d.accept()); // beforeunload 提醒
    await page.reload();
    await expect(page.getByTestId('after-reload')).toHaveText(/先前的送出結果無法自動確認，請以目前內容判斷。/);
    await expect(page.getByTestId('bootstrap-manual')).toBeVisible();
    await expect(resultCard(page)).toHaveCount(0);
    expect(await principalByEmail(acct.email)).toHaveLength(0);
    await page.getByRole('button', { name: '建立個人空間' }).click();
    await expect(page.getByTestId('activated')).toBeVisible();
    // storage 只有登入憑證，沒有操作或 ID
    const s = await browserStorage(page);
    expect(JSON.stringify({ l: s.local, s: Object.keys(s.session) })).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-4/);
  });

  test('提交後回應遺失再重新整理：說明先前結果無法自動確認；依重新讀取的內容顯示（已開通）', async ({ page }) => {
    const acct = await freshAccount('reload2');
    await gotoApp(page);
    await arm(page, 'submit', 'loseResponse');
    await signIn(page, acct);
    await expect(resultCard(page)).toHaveAttribute('data-status', 'unknown');
    page.on('dialog', (d) => d.accept());
    await page.reload();
    await expect(page.getByTestId('after-reload')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: '我的班級' })).toBeVisible();
    expect((await principalByEmail(acct.email))[0].version).toBe(1);
  });

  test('沒有未確認的操作時重新整理：不顯示說明', async ({ page }) => {
    await gotoApp(page);
    await signInReady(page, SEED.sc01);
    await page.reload();
    await expect(page.getByTestId('account')).toContainText(SEED.sc01.email);
    await expect(page.getByTestId('after-reload')).toHaveCount(0);
  });
});
