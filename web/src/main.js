import { onAuthStateChanged } from 'firebase/auth';
import { FirebaseConfigError, loadFirebaseConfig, mustUseDemo } from './firebase/config.js';
import { initFirebase } from './firebase/init.js';
import { createSession } from './app/session.js';
import { checkAccess } from './data/account.js';
import { bootstrapCommand } from './app/bootstrap-command.js';
import { queryReceipt, resetAttemptRegistry, submitCommand } from './data/submit.js';
import { hadPendingBeforeReload, mountApp } from './ui/app.js';
import { todayInTaipei } from './data/calendar.js';
import { holidaysFor } from './data/holidays.js';

/* global __APP_VERSION__ */

const statusEl = document.getElementById('app-status');
const bannerEl = document.getElementById('env-banner');
const versionEl = document.getElementById('app-version');

versionEl.textContent = `v${__APP_VERSION__}`;

async function start() {
  try {
    // 開發與 E2E 測試建置只接受 demo- Emulator 專案（REV-028）
    const config = await loadFirebaseConfig({ requireDemo: mustUseDemo(import.meta.env) });
    if (config.emulators) bannerEl.hidden = false;
    const fb = initFirebase(config);

    // 測試注入只存在於 E2E 測試建置（REV-021）：正式建置中這個條件是常數 false，整段與注入模組都不會被打包。
    let faults = null;
    if (import.meta.env.MODE === 'e2e') {
      const { installTestHooks } = await import('./testing/e2e-hooks.js');
      faults = installTestHooks(config); // 安裝前再次確認是 demo- Emulator 專案，否則丟出錯誤、不啟動
    }

    const afterReload = hadPendingBeforeReload(); // SPEC §4.3 第 5 點
    const session = createSession({
      platform: {
        onAuthStateChanged: (cb) => onAuthStateChanged(fb.auth, cb),
        currentUser: () => fb.auth.currentUser,
        // 測試建置以 Auth Emulator 的模擬 Google 憑證取代彈出視窗（登入保留方式仍依 D-43 設定）
        signInWithGoogle: faults ? (o) => faults.signIn(fb, o) : fb.signInWithGoogle,
        signOut: faults ? () => faults.signOut(fb) : fb.signOut,
        createDb: fb.createDb,
        terminateDb: faults ? (db) => faults.terminateDb(fb, db) : fb.terminateDb,
      },
      data: { checkAccess, submitCommand, queryReceipt, resetAttemptRegistry, bootstrapCommand },
      faults,
      options: { online: navigator.onLine, afterReload },
    });
    faults?.attach(session, fb);
    const today = faults ? () => faults.today(todayInTaipei) : () => todayInTaipei();
    // 測試建置可以提供「已核對」的虛構清單（只為了測試預覽與差異；正式建置一律用內建清單與其核對紀錄）
    const holidays = faults ? (y) => faults.holidays(y, holidaysFor) : holidaysFor;
    const view = mountApp({ session, afterReload, today, holidays });
    faults?.attachUi(view.ui);
  } catch (error) {
    const reason = error instanceof FirebaseConfigError ? error.message : '未預期的錯誤';
    statusEl.dataset.state = 'error';
    statusEl.textContent = `無法啟動：${reason}`;
  }
}

start();
