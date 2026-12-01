import { defineConfig, devices } from '@playwright/test';

// E2E 只連本機 Vite 與 Firebase Emulator（demo- 專案）；以 `npm run test:e2e` 在 emulators:exec 中執行。
// - e2e-build：測試建置（vite --mode e2e），含測試注入點（REV-021 正向）。
// - production-build：正式建置（vite build＋preview），驗證注入點不存在、無法開啟（REV-021 負向）。
// - e2e-dist：實際的測試建置產物 dist-e2e/（build:e2e＋preview），注入點可用、非 demo- 設定被拒（REV-028）。
// 若本機的 Playwright 瀏覽器與套件版本不同，可用 PW_CHROMIUM_PATH 指定執行檔。
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const chromium = {
  ...devices['Desktop Chrome'],
  // 給人看的截圖用 2 倍解析度
  deviceScaleFactor: process.env.SCREENSHOT_DIR ? 2 : 1,
  launchOptions: { executablePath },
};

export default defineConfig({
  testDir: 'test/e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'off' },
  projects: [
    {
      name: 'e2e-build',
      testIgnore: /(production|dist-e2e)\.spec\.js/,
      use: { ...chromium, baseURL: 'http://127.0.0.1:5173' },
    },
    {
      name: 'production-build',
      testMatch: /production\.spec\.js/,
      use: { ...chromium, baseURL: 'http://127.0.0.1:4173' },
    },
    {
      name: 'e2e-dist',
      testMatch: /dist-e2e\.spec\.js/,
      use: { ...chromium, baseURL: 'http://127.0.0.1:4174' },
    },
  ],
  webServer: [
    {
      command: 'npx vite --mode e2e',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'npm run build && npx vite preview',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'npm run build:e2e && npx vite preview --outDir ../dist-e2e --port 4174 --strictPort --bypass-lock',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
