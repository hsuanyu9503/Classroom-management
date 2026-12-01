// 不帶前提的 setDoc（upsert）：Emulator 同時評估 create 與 update 規則。
// 結果必須是 permission-denied，不能因 Emulator 內部錯誤而讓 SDK 無限重試（M3 PR #6 發現；
// 原因見 test/rules/emulator-ternary.test.js 與 firestore.rules allowlist 的 update 規則註解）。
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { USERS, dbAs, loadSeed, readRaw, setupEnv } from './helpers.js';

let env;
before(async () => { env = await setupEnv('upsert'); });
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await loadSeed(env); });

// 逾時代表 Emulator 內部錯誤後 SDK 一直重試（修正前的行為）
const HANG_MS = 5000;
async function resultOf(promise) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('TIMEOUT'), HANG_MS); });
  try {
    return await Promise.race([promise.then(() => 'ok', (e) => e.code ?? String(e)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const NEW_EMAIL = 'upsert.new@example.test';

// M3 實際送出的內容（不符合受控寫入樣板）
const minimal = (email) => ({ email, status: 'active', platformAdmin: false });
const revoked = (email) => ({ email, status: 'revoked', platformAdmin: false });
const noStatus = (email) => ({ email });
// 欄位齊全、但沒有收據（看起來像樣板）
const stamped = (actor, email, status = 'active') => ({
  email, status, platformAdmin: false, note: '', addedBy: actor.uid, addedAt: serverTimestamp(),
  version: 1, lastOperationId: randomUUID(), updatedAt: serverTimestamp(), updatedBy: actor.uid,
});

const PAYLOADS = {
  'M3 內容（status active）': (_a, e) => minimal(e),
  'status revoked': (_a, e) => revoked(e),
  '沒有 status': (_a, e) => noStatus(e),
  '欄位齊全、沒有收據': (a, e) => stamped(a, e),
  '欄位齊全、沒有收據（revoked）': (a, e) => stamped(a, e, 'revoked'),
};

const CASES = [
  ['未開通（stranger）', USERS.stranger, USERS.stranger.email, '自己的 email（不存在）'],
  ['未開通（stranger）', USERS.stranger, NEW_EMAIL, '別人的 email（不存在）'],
  ['一般老師（sc01）', USERS.sc01, NEW_EMAIL, '別人的 email（不存在）'],
  ['一般老師（sc01）', USERS.sc01, USERS.stranger.email, 'stranger 的 email（不存在）'],
  ['一般老師（sc01）', USERS.sc01, USERS.sc01.email, '自己的 email（已存在）'],
  ['一般老師（a17）', USERS.a17, USERS.sc01.email, '別人的 email（已存在）'],
  ['未開通（stranger）', USERS.stranger, USERS.sc01.email, '別人的 email（已存在）'],
];

describe('allowlist：不帶前提的 setDoc（upsert）一律 permission-denied', () => {
  for (const [who, actor, email, target] of CASES) {
    for (const [pn, build] of Object.entries(PAYLOADS)) {
      it(`${who} × ${target} × ${pn}`, async () => {
        const beforeDoc = await readRaw(env, `allowlist/${email}`);
        const r = await resultOf(setDoc(doc(dbAs(env, actor), `allowlist/${email}`), build(actor, email)));
        assert.equal(r, 'permission-denied');
        assert.deepEqual(await readRaw(env, `allowlist/${email}`), beforeDoc);
      });
    }
  }

  it('平台管理者（admin）不經受控寫入樣板的 upsert 也被拒絕', async () => {
    for (const email of [NEW_EMAIL, USERS.sc01.email]) {
      for (const build of Object.values(PAYLOADS)) {
        const r = await resultOf(setDoc(doc(dbAs(env, USERS.admin), `allowlist/${email}`), build(USERS.admin, email)));
        assert.equal(r, 'permission-denied', email);
      }
    }
  });
});
