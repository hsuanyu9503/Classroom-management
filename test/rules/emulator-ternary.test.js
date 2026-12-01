// Firestore Emulator 的已知缺陷（M3 PR #6 發現，cloud-firestore-emulator v1.22.0／firebase-tools 15.37.0）：
// 三元運算子的分支中，若第一次出現「路徑依賴另一次 get 的 get」（get 寫在自訂函式內），
// 規則評估丟出 IllegalStateException: ternary operator predicate is always boolean，
// SDK 把錯誤當成可重試而一直重送，不會回 permission-denied。與 resource 是否為 null 無關：
// 一般 create、一般 update 都會發生。改寫成 (P && A) || (!P && B) 就正常。
// 本檔以最小規則重現，並證明改寫後的寫法正確拒絕／允許。若 Emulator 修正此缺陷，
// 「重現」測試會失敗，屆時可移除本檔與 firestore.rules 中的說明。
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

const emulatorConfig = JSON.parse(
  readFileSync(new URL('../../config/firebase-config.emulator.json', import.meta.url), 'utf8'),
);
const HANG_MS = 4000;
async function resultOf(promise) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('TIMEOUT'), HANG_MS); });
  try {
    return await Promise.race([promise.then(() => 'ok', (e) => e.code ?? String(e)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const FN = `
  function home() { return get(/databases/$(d)/documents/g/home).data.k; }
  function rp(w, op) { return /databases/$(d)/documents/w/$(w)/r/$(op); }`;
const P = `request.resource.data.s == 'a'`;
const DEP = `get(rp(home(), 'op')).data.v == 1`;
const RULES = {
  ternary: `${P} ? ${DEP} : false`,
  rewritten: `(${P} && ${DEP}) || (!(${P}) && false)`,
};

const envs = {};
let n = 0;
async function envFor(kind) {
  if (!envs[kind]) {
    const rules = `rules_version = '2';
service cloud.firestore { match /databases/{d}/documents { ${FN}
  match /c/{id} { allow read: if true; allow create, update: if ${RULES[kind]}; } } }`;
    envs[kind] = await initializeTestEnvironment({
      projectId: `demo-cm-ternary-${kind}-${n++}`,
      firestore: { rules, host: emulatorConfig.emulators.firestore.host, port: emulatorConfig.emulators.firestore.port },
    });
  }
  return envs[kind];
}

async function write(kind, { receipt }) {
  const env = await envFor(kind);
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'g/home'), { k: 'kk' });
    if (receipt) await setDoc(doc(ctx.firestore(), 'w/kk/r/op'), { v: 1 });
  });
  return resultOf(setDoc(doc(env.authenticatedContext('u').firestore(), 'c/x'), { s: 'a' }));
}

before(async () => {});
after(async () => { for (const e of Object.values(envs)) await e.cleanup(); });

describe('Emulator 缺陷：三元運算子分支內的相依 get', () => {
  it('重現：三元寫法在 Emulator 不回應（逾時），而不是 permission-denied', async () => {
    assert.equal(await write('ternary', { receipt: false }), 'TIMEOUT');
  });

  it('改寫為 && ／ || 後：應拒絕時回 permission-denied', async () => {
    assert.equal(await write('rewritten', { receipt: false }), 'permission-denied');
  });

  it('改寫為 && ／ || 後：應允許時成功', async () => {
    assert.equal(await write('rewritten', { receipt: true }), 'ok');
  });
});
