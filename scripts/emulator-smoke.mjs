// 由 `npm run test:emulator-smoke` 在 `firebase emulators:exec` 中執行：
// 確認 firebase.json 的 Auth／Firestore Emulator 能以 demo- 專案啟動並回應。
// Rules 的完整測試見 test/rules/（npm run test:rules）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../config/firebase-config.emulator.json', import.meta.url), 'utf8'));
const { projectId } = config;
const { auth, firestore } = config.emulators;
assert.ok(projectId.startsWith('demo-'), 'projectId 必須以 demo- 開頭');

const fsRes = await fetch(`http://${firestore.host}:${firestore.port}/`);
assert.equal(fsRes.status, 200, 'Firestore Emulator 沒有回應');

const authRes = await fetch(`http://${auth.host}:${auth.port}/emulator/v1/projects/${projectId}/config`);
assert.equal(authRes.status, 200, 'Auth Emulator 沒有回應');

// 預設拒絕：未登入讀取任一文件必須被拒。
const docRes = await fetch(
  `http://${firestore.host}:${firestore.port}/v1/projects/${projectId}/databases/(default)/documents/smoke/doc`,
);
assert.equal(docRes.status, 403, `未登入讀取應被 Rules 拒絕（實際 HTTP ${docRes.status}）`);

console.log('Emulator smoke 通過：Auth、Firestore 已啟動，Rules 拒絕未登入讀取。');
