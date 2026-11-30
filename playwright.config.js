import { defineConfig, devices } from '@playwright/test';

// E2E 只連本機 Vite 開發伺服器與 Firebase Emulator（demo- 專案）。
// 若本機的 Playwright 瀏覽器與套件版本不同，可用 PW_CHROMIUM_PATH 指定執行檔。
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: 'test/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // 給人看的截圖用 2 倍解析度
        deviceScaleFactor: process.env.SCREENSHOT_DIR ? 2 : 1,
        launchOptions: { executablePath },
      },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
