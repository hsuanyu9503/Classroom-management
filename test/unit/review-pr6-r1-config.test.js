// PR #6 第 1 輪審查：REV-028（測試建置只能用 demo- Emulator）、REV-026（自己空間被拒的獨立訊號）、REV-032（遮蔽 email）。
import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

const denied = new Set();
mock.module('firebase/firestore', {
  namedExports: {
    doc: (_db, path) => ({ path }), collection: (_db, path) => ({ path }), query: (...a) => a, where: (...a) => a,
    runTransaction: async () => { throw new Error('x'); }, serverTimestamp: () => 'TS', setDoc: async () => {},
    getDocFromServer: async (ref) => {
      if ([...denied].some((p) => ref.path.startsWith(p))) throw Object.assign(new Error('d'), { code: 'permission-denied' });
      return { exists: () => false, data: () => undefined, metadata: { fromCache: false, hasPendingWrites: false } };
    },
    getDocsFromServer: async () => ({ docs: [], metadata: { fromCache: false, hasPendingWrites: false } }),
  },
});
mock.module('firebase/auth', { namedExports: { GoogleAuthProvider: { credential: () => ({}) }, signInWithCredential: async () => {} } });

const { mustUseDemo, validateFirebaseConfig, FirebaseConfigError } = await import('../../web/src/firebase/config.js');
const { installTestHooks } = await import('../../web/src/testing/e2e-hooks.js');
const { readClass } = await import('../../web/src/data/account.js');
const { maskEmail } = await import('../../web/src/app/session.js');

// 虛構的「正式」設定（不存在的專案；只用來確認會被拒絕，不會連線）
const FAKE_PROD = { apiKey: 'fake-key', authDomain: 'fake-prod.example.test', projectId: 'fake-prod-project' };
const DEMO = { apiKey: 'demo-api-key', authDomain: 'demo.example.test', projectId: 'demo-x', emulators: { auth: { host: '127.0.0.1', port: 9099 }, firestore: { host: '127.0.0.1', port: 8080 } } };

describe('REV-028 測試建置只能用 demo- Emulator', () => {
  it('開發伺服器與 E2E 測試建置（DEV＝false、MODE＝e2e）都必須是 demo-；正式建置不限制', () => {
    assert.equal(mustUseDemo({ DEV: true, MODE: 'development' }), true);
    assert.equal(mustUseDemo({ DEV: false, MODE: 'e2e' }), true); // build:e2e
    assert.equal(mustUseDemo({ DEV: false, MODE: 'production' }), false);
  });

  it('E2E 測試建置的規則下，非 demo- 設定被拒絕', () => {
    assert.throws(() => validateFirebaseConfig(FAKE_PROD, { requireDemo: mustUseDemo({ DEV: false, MODE: 'e2e' }) }), FirebaseConfigError);
  });

  it('測試注入安裝前再次確認：非 demo- 或沒有 Emulator 一律拒絕', () => {
    const prod = validateFirebaseConfig(FAKE_PROD);
    assert.throws(() => installTestHooks(prod), /demo- Emulator/);
    assert.throws(() => installTestHooks(null), /demo- Emulator/);
    assert.throws(() => installTestHooks({ options: { projectId: 'demo-x' }, emulators: null }), /demo- Emulator/);
    assert.doesNotThrow(() => installTestHooks(validateFirebaseConfig(DEMO)));
  });
});

describe('REV-026 讀取被拒的獨立訊號', () => {
  it('readClass 被拒：回傳與不存在相同，另外呼叫 onDenied；不存在時不呼叫', async () => {
    denied.add('workspaces/w1/');
    let n = 0;
    const r1 = await readClass({}, 'w1', 'c1', { onDenied: () => { n += 1; } });
    const r2 = await readClass({}, 'w2', 'c1', { onDenied: () => { n += 10; } });
    assert.deepEqual(r1, { kind: 'inaccessible' });
    assert.deepEqual(r2, r1);
    assert.equal(n, 1);
  });
});

describe('REV-032 給下一位使用者的提示不揭露完整 email', () => {
  it('maskEmail', () => {
    assert.equal(maskEmail('teacher.sc01@example.test'), 't•••@example.test');
    assert.equal(maskEmail(null), null);
  });
});
