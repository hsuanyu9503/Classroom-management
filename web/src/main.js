import { FirebaseConfigError, loadFirebaseConfig } from './firebase/config.js';
import { initFirebase } from './firebase/init.js';

/* global __APP_VERSION__ */

const statusEl = document.getElementById('app-status');
const bannerEl = document.getElementById('env-banner');
const versionEl = document.getElementById('app-version');

versionEl.textContent = `v${__APP_VERSION__}`;

function setStatus(state, message) {
  statusEl.dataset.state = state;
  statusEl.textContent = message;
}

async function start() {
  setStatus('loading', '載入中…');
  try {
    const config = await loadFirebaseConfig({ requireDemo: import.meta.env.DEV });
    if (config.emulators) bannerEl.hidden = false;
    initFirebase(config);
    setStatus('ready', '網站骨架已就緒，功能尚未提供。');
  } catch (error) {
    const reason = error instanceof FirebaseConfigError ? error.message : '未預期的錯誤';
    setStatus('error', `無法啟動：${reason}`);
  }
}

start();
