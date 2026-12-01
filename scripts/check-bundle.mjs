// 測試注入點只在測試建置中（REV-021；ARCHITECTURE §6 注意事項）。
//   node scripts/check-bundle.mjs            正式建置 dist/（npm run build 之後）：不得含注入標記、__cmTest、注入模組
//   node scripts/check-bundle.mjs --e2e      測試建置 dist-e2e/（npm run build:e2e 之後）：必須含注入模組（正向）
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = '__CM_TEST_FAULT_INJECTION__';
// 正式建置不得出現；測試建置必須出現（signInWithCredential 只做負向檢查：壓縮後名稱可能不同）
const REQUIRED_IN_E2E = [MARKER, '__cmTest', 'e2e-hooks', 'useGoogleAccount'];
const FORBIDDEN = [...REQUIRED_IN_E2E, 'signInWithCredential'];
const e2e = process.argv.includes('--e2e');
const dir = fileURLToPath(new URL(e2e ? '../dist-e2e/' : '../dist/', import.meta.url));

function* walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

if (!existsSync(dir)) {
  console.error(`${dir} 不存在：請先執行 ${e2e ? 'npm run build:e2e' : 'npm run build'}`);
  process.exit(1);
}
const files = [...walk(dir)].map((f) => ({ f, text: readFileSync(f, 'utf8') }));
if (files.length === 0) {
  console.error(`${dir} 是空的`);
  process.exit(1);
}

if (e2e) {
  // 正向：測試建置一定含注入模組與標記，而且注入模組是另外的 chunk（只在 mode e2e 動態載入）
  const hooks = files.filter((x) => x.f.includes('e2e-hooks'));
  const missing = REQUIRED_IN_E2E.filter((s) => !files.some((x) => x.text.includes(s) || x.f.includes(s)));
  if (!hooks.length || missing.length) {
    console.error(`測試建置缺少注入點：${missing.join('、') || '沒有 e2e-hooks chunk'}`);
    process.exit(1);
  }
  console.log(`測試建置檢查通過：注入模組 ${hooks.map((x) => x.f.split('/').pop()).join('、')}。`);
} else {
  const hits = [];
  for (const { f, text } of files) {
    for (const s of FORBIDDEN) if (text.includes(s) || f.includes(s)) hits.push(`${f}：${s}`);
  }
  if (hits.length) {
    console.error(`正式建置含有測試注入點：\n  ${hits.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`建置檢查通過：${files.length} 個檔案不含測試注入點（${FORBIDDEN.join('、')}）。`);
}
