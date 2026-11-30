import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const emulatorConfigPath = fileURLToPath(new URL('./config/firebase-config.emulator.json', import.meta.url));

// 開發與 preview 時，`/firebase-config.json` 固定提供 Emulator 設定（demo- 專案）。
// build 不輸出設定檔：正式設定由部署步驟另外產生（ARCHITECTURE §10，W1 不部署）。
function serveEmulatorConfig() {
  const middleware = (req, res, next) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/firebase-config.json') return next();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(readFileSync(emulatorConfigPath, 'utf8'));
  };
  return {
    name: 'serve-emulator-firebase-config',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  root: 'web',
  publicDir: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [serveEmulatorConfig()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
});
