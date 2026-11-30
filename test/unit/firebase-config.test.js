import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  FirebaseConfigError,
  loadFirebaseConfig,
  validateFirebaseConfig,
} from '../../web/src/firebase/config.js';

const emulatorConfig = JSON.parse(
  readFileSync(new URL('../../config/firebase-config.emulator.json', import.meta.url), 'utf8'),
);

const prodLike = {
  apiKey: 'fake-key',
  authDomain: 'self-hosted.example.test',
  projectId: 'my-school-project',
};

describe('validateFirebaseConfig', () => {
  it('接受儲存庫內的 Emulator 設定（demo- 專案）', () => {
    const cfg = validateFirebaseConfig(emulatorConfig, { requireDemo: true });
    assert.equal(cfg.options.projectId, 'demo-classroom-management');
    assert.deepEqual(cfg.emulators.auth, { host: '127.0.0.1', port: 9099 });
    assert.deepEqual(cfg.emulators.firestore, { host: '127.0.0.1', port: 8080 });
    assert.ok(Object.isFrozen(cfg) && Object.isFrozen(cfg.options));
  });

  it('Emulator 設定與 firebase.json 的埠號一致', () => {
    const fb = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url), 'utf8'));
    for (const name of ['auth', 'firestore']) {
      assert.equal(fb.emulators[name].port, emulatorConfig.emulators[name].port, name);
      assert.equal(fb.emulators[name].host, emulatorConfig.emulators[name].host, name);
    }
  });

  it('開發模式拒絕非 demo- 專案', () => {
    assert.throws(() => validateFirebaseConfig(prodLike, { requireDemo: true }), FirebaseConfigError);
  });

  it('非開發模式接受正式專案設定，且沒有 Emulator', () => {
    const cfg = validateFirebaseConfig(prodLike);
    assert.equal(cfg.emulators, null);
    assert.equal(cfg.options.projectId, 'my-school-project');
  });

  it('正式專案不得設定 emulators', () => {
    assert.throws(
      () => validateFirebaseConfig({ ...prodLike, emulators: emulatorConfig.emulators }),
      /正式專案不得設定 emulators/,
    );
  });

  it('demo- 專案必須設定 Auth 與 Firestore Emulator', () => {
    const { emulators: _omit, ...noEmu } = emulatorConfig;
    assert.throws(() => validateFirebaseConfig(noEmu), /必須設定 emulators/);
    assert.throws(
      () => validateFirebaseConfig({ ...emulatorConfig, emulators: { auth: emulatorConfig.emulators.auth } }),
      /emulators\.firestore/,
    );
  });

  it('Emulator 只能連本機、埠號必須合法', () => {
    const bad = (emu) =>
      validateFirebaseConfig({ ...emulatorConfig, emulators: { ...emulatorConfig.emulators, ...emu } });
    assert.throws(() => bad({ auth: { host: 'evil.example.test', port: 9099 } }), /只能是本機/);
    assert.throws(() => bad({ firestore: { host: '127.0.0.1', port: 0 } }), /port/);
    assert.throws(() => bad({ firestore: { host: '127.0.0.1', port: '8080' } }), /port/);
    assert.throws(() => bad({ storage: { host: '127.0.0.1', port: 9199 } }), /不認得的服務/);
  });

  it('缺少必要欄位、有未知欄位或型別錯誤時拒絕', () => {
    for (const key of ['apiKey', 'authDomain', 'projectId']) {
      const { [key]: _omit, ...rest } = prodLike;
      assert.throws(() => validateFirebaseConfig(rest), new RegExp(`缺少 ${key}`));
    }
    assert.throws(() => validateFirebaseConfig({ ...prodLike, databaseURL: 'x' }), /不認得的欄位/);
    assert.throws(() => validateFirebaseConfig({ ...prodLike, appId: '' }), /appId/);
    assert.throws(() => validateFirebaseConfig(null), /JSON 物件/);
    assert.throws(() => validateFirebaseConfig([]), /JSON 物件/);
  });
});

describe('loadFirebaseConfig', () => {
  const okFetch = (body) => async () => ({ ok: true, status: 200, json: async () => body });

  it('以 no-store 讀取設定檔並驗證', async () => {
    let seen;
    const fetchImpl = async (url, init) => {
      seen = { url, init };
      return okFetch(emulatorConfig)();
    };
    const cfg = await loadFirebaseConfig({ fetchImpl, requireDemo: true });
    assert.equal(seen.url, 'firebase-config.json');
    assert.equal(seen.init.cache, 'no-store');
    assert.equal(cfg.options.projectId, 'demo-classroom-management');
  });

  it('HTTP 錯誤、網路錯誤、JSON 錯誤都回報 FirebaseConfigError', async () => {
    await assert.rejects(
      loadFirebaseConfig({ fetchImpl: async () => ({ ok: false, status: 404 }) }),
      /HTTP 404/,
    );
    await assert.rejects(
      loadFirebaseConfig({
        fetchImpl: async () => {
          throw new TypeError('offline');
        },
      }),
      /網路錯誤/,
    );
    await assert.rejects(
      loadFirebaseConfig({
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('bad');
          },
        }),
      }),
      /不是有效的 JSON/,
    );
  });

  it('開發模式下讀到正式專案設定時拒絕', async () => {
    await assert.rejects(loadFirebaseConfig({ fetchImpl: okFetch(prodLike), requireDemo: true }), /demo-/);
  });
});
