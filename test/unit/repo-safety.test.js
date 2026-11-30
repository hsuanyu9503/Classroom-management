import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkContent, checkFilePath, checkFirebaserc, runChecks } from '../../scripts/check-repo-safety.mjs';

// 測試用的危險字串以拼接產生，避免本檔被安全檢查誤判。
const PRIVATE_KEY_MARKER = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
const SERVICE_ACCOUNT_JSON = `{ "type": "${'service'}_account" }`;
const at = (user, domain) => `${user}${'@'}${domain}`;

describe('check-repo-safety', () => {
  it('拒絕秘密檔名', () => {
    for (const p of [
      '.env',
      '.env.local',
      'admin/.env.production',
      'serviceAccountKey.json',
      'keys/my-service-account.json',
      'proj-firebase-adminsdk-abc.json',
      'firebase-config.local.json',
      'certs/server.pem',
    ]) {
      assert.ok(checkFilePath(p).length > 0, p);
    }
  });

  it('允許一般檔案與 .env.example', () => {
    for (const p of ['.env.example', 'web/src/main.js', 'config/firebase-config.emulator.json', 'firebase.json']) {
      assert.deepEqual(checkFilePath(p), [], p);
    }
  });

  it('偵測私鑰與服務帳號 JSON', () => {
    assert.ok(checkContent('a.txt', `${PRIVATE_KEY_MARKER}\nabc`).length > 0);
    assert.ok(checkContent('a.json', SERVICE_ACCOUNT_JSON).length > 0);
  });

  it('email 只允許 example.test', () => {
    assert.deepEqual(checkContent('seed/a.json', at('teacher.a17', 'example.test')), []);
    assert.ok(checkContent('seed/a.json', at('someone', 'gmail.com')).length > 0);
    assert.ok(checkContent('seed/a.json', at('x', 'example.test.evil.com')).length > 0);
  });

  it('web/src 不得寫死專案 ID', () => {
    assert.ok(checkContent('web/src/x.js', "const d = 'foo.firebaseapp.com';").length > 0);
    assert.ok(checkContent('web/src/x.js', "projectId: 'demo-classroom-management'").length > 0);
    assert.deepEqual(checkContent('config/firebase-config.emulator.json', 'demo-classroom-management'), []);
  });

  it('.firebaserc 只能指向 demo- 專案', () => {
    assert.deepEqual(checkFirebaserc('{"projects":{"default":"demo-classroom-management"}}'), []);
    assert.ok(checkFirebaserc('{"projects":{"default":"my-real-project"}}').length > 0);
    assert.ok(checkFirebaserc('not json').length > 0);
  });

  it('目前的儲存庫通過檢查', () => {
    const { problems } = runChecks(new URL('../../', import.meta.url));
    assert.deepEqual(problems, []);
  });
});
