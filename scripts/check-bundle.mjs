// 正式建置不得包含測試注入點（ARCHITECTURE §6 注意事項）。在 `npm run build` 之後執行。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = '__CM_TEST_FAULT_INJECTION__';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

let files = 0;
const hits = [];
for (const f of walk(dist)) {
  files += 1;
  if (readFileSync(f, 'utf8').includes(MARKER)) hits.push(f);
}
if (files === 0) {
  console.error('dist/ 是空的：請先執行 npm run build');
  process.exit(1);
}
if (hits.length) {
  console.error(`正式建置含有測試注入點：\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log(`建置檢查通過：${files} 個檔案不含測試注入點。`);
