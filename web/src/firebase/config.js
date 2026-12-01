// Firebase 設定檔外部化（docs/ARCHITECTURE.md §10 第 1 點）。
// 程式碼中不寫任何專案 ID；網頁在執行時讀取 `firebase-config.json`。
// 開發時由 Vite 提供 `config/firebase-config.emulator.json`（demo- 專案，只連 Emulator）。
// 本模組只做驗證，不依賴 Firebase SDK，方便以 node:test 測試。

export const CONFIG_URL = 'firebase-config.json';

const REQUIRED_KEYS = ['apiKey', 'authDomain', 'projectId'];
const OPTIONAL_KEYS = ['appId', 'messagingSenderId'];
const ALLOWED_KEYS = new Set([...REQUIRED_KEYS, ...OPTIONAL_KEYS, 'emulators']);
const EMULATOR_SERVICES = ['auth', 'firestore'];
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

export class FirebaseConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FirebaseConfigError';
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 必須使用 demo- Emulator 專案的環境（REV-028）：開發伺服器（DEV）與 E2E 測試建置（MODE === 'e2e'）。
 * 測試建置的 DEV 是 false，只看 DEV 會讓測試建置接受正式專案的設定。
 * @param {{ DEV?: boolean, MODE?: string }} env import.meta.env
 */
export function mustUseDemo(env) {
  return !!env?.DEV || env?.MODE === 'e2e';
}

export function isDemoProject(projectId) {
  return typeof projectId === 'string' && projectId.startsWith('demo-');
}

function validateEmulator(name, value) {
  if (!isPlainObject(value)) {
    throw new FirebaseConfigError(`emulators.${name} 必須是 { host, port }`);
  }
  const { host, port } = value;
  if (!LOCAL_HOSTS.has(host)) {
    throw new FirebaseConfigError(`emulators.${name}.host 只能是本機（127.0.0.1 或 localhost）`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new FirebaseConfigError(`emulators.${name}.port 必須是 1–65535 的整數`);
  }
  return Object.freeze({ host, port });
}

/**
 * 驗證並正規化 Firebase 設定。
 * - `demo-` 專案一定要有 Auth 與 Firestore Emulator 設定。
 * - 非 `demo-` 專案不得設定 Emulator。
 * - 開發模式（`requireDemo`）只接受 `demo-` 專案，避免開發時連到正式專案。
 * @param {unknown} raw
 * @param {{ requireDemo?: boolean }} [options]
 */
export function validateFirebaseConfig(raw, { requireDemo = false } = {}) {
  if (!isPlainObject(raw)) {
    throw new FirebaseConfigError('設定檔內容必須是 JSON 物件');
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new FirebaseConfigError(`設定檔有不認得的欄位：${key}`);
    }
  }
  for (const key of REQUIRED_KEYS) {
    if (typeof raw[key] !== 'string' || raw[key].trim() === '') {
      throw new FirebaseConfigError(`設定檔缺少 ${key}`);
    }
  }
  for (const key of OPTIONAL_KEYS) {
    if (key in raw && (typeof raw[key] !== 'string' || raw[key].trim() === '')) {
      throw new FirebaseConfigError(`${key} 必須是非空字串`);
    }
  }

  const demo = isDemoProject(raw.projectId);
  if (requireDemo && !demo) {
    throw new FirebaseConfigError('開發環境只能使用 demo- 開頭的 Emulator 專案');
  }

  let emulators = null;
  if (demo) {
    if (!isPlainObject(raw.emulators)) {
      throw new FirebaseConfigError('demo- 專案必須設定 emulators');
    }
    for (const key of Object.keys(raw.emulators)) {
      if (!EMULATOR_SERVICES.includes(key)) {
        throw new FirebaseConfigError(`emulators 有不認得的服務：${key}`);
      }
    }
    emulators = Object.freeze(
      Object.fromEntries(
        EMULATOR_SERVICES.map((name) => [name, validateEmulator(name, raw.emulators[name])]),
      ),
    );
  } else if ('emulators' in raw) {
    throw new FirebaseConfigError('正式專案不得設定 emulators');
  }

  const options = {};
  for (const key of [...REQUIRED_KEYS, ...OPTIONAL_KEYS]) {
    if (key in raw) options[key] = raw[key];
  }
  return Object.freeze({ options: Object.freeze(options), emulators });
}

/**
 * 讀取設定檔。`fetchImpl` 可注入，方便測試。
 * @param {{ fetchImpl?: typeof fetch, url?: string, requireDemo?: boolean }} [options]
 */
export async function loadFirebaseConfig({
  fetchImpl = globalThis.fetch,
  url = CONFIG_URL,
  requireDemo = false,
} = {}) {
  let response;
  try {
    response = await fetchImpl(url, { cache: 'no-store', credentials: 'same-origin' });
  } catch {
    throw new FirebaseConfigError('無法取得設定檔（網路錯誤）');
  }
  if (!response.ok) {
    throw new FirebaseConfigError(`無法取得設定檔（HTTP ${response.status}）`);
  }
  let raw;
  try {
    raw = await response.json();
  } catch {
    throw new FirebaseConfigError('設定檔不是有效的 JSON');
  }
  return validateFirebaseConfig(raw, { requireDemo });
}
