import { onAuthStateChanged } from 'firebase/auth';
import { FirebaseConfigError, loadFirebaseConfig } from './firebase/config.js';
import { initFirebase } from './firebase/init.js';
import { createSession } from './app/session.js';
import { checkAccess } from './data/account.js';
import { bootstrapCommand } from './app/bootstrap-command.js';
import { queryReceipt, resetAttemptRegistry, submitCommand } from './data/submit.js';
import { mountApp } from './ui/app.js';

/* global __APP_VERSION__ */

const statusEl = document.getElementById('app-status');
const bannerEl = document.getElementById('env-banner');
const versionEl = document.getElementById('app-version');

versionEl.textContent = `v${__APP_VERSION__}`;

async function start() {
  try {
    const config = await loadFirebaseConfig({ requireDemo: import.meta.env.DEV });
    if (config.emulators) bannerEl.hidden = false;
    const fb = initFirebase(config);

    // 測試注入只存在於 E2E 測試建置（REV-021）：正式建置中這個條件是常數 false，整段與注入模組都不會被打包。
    let faults = null;
    if (import.meta.env.MODE === 'e2e') {
      const { installTestHooks } = await import('./testing/e2e-hooks.js');
      faults = installTestHooks();
    }

    const session = createSession({
      platform: {
        onAuthStateChanged: (cb) => onAuthStateChanged(fb.auth, cb),
        // 測試建置以 Auth Emulator 的模擬 Google 憑證取代彈出視窗（登入保留方式仍依 D-43 設定）
        signInWithGoogle: faults ? (o) => faults.signIn(fb, o) : fb.signInWithGoogle,
        signOut: fb.signOut,
        createDb: fb.createDb,
        terminateDb: fb.terminateDb,
      },
      data: { checkAccess, submitCommand, queryReceipt, resetAttemptRegistry, bootstrapCommand },
      faults,
    });
    faults?.attach(session);
    mountApp({ session });
  } catch (error) {
    const reason = error instanceof FirebaseConfigError ? error.message : '未預期的錯誤';
    statusEl.dataset.state = 'error';
    statusEl.textContent = `無法啟動：${reason}`;
  }
}

start();
