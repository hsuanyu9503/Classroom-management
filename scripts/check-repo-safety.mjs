// 儲存庫安全檢查（CI 與本機皆可執行）：
// 1. 不得提交 .env、服務帳號金鑰、本機 Firebase 設定等檔案（CLAUDE.md、ARCHITECTURE §8 第 6 點）。
// 2. 檔案內容不得含私鑰或服務帳號 JSON。
// 3. email 一律使用 example.test 網域（CLAUDE.md「資料」）。
// 4. .firebaserc 只能指向 demo- 專案；web/src 不得寫死專案 ID（ARCHITECTURE §10 第 1 點）。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FORBIDDEN_FILE_PATTERNS = [
  { re: /(^|\/)\.env(\.(?!example$)[^/]+)?$/, why: '.env 檔' },
  { re: /serviceAccount[^/]*\.json$/i, why: '服務帳號金鑰' },
  { re: /service-account[^/]*\.json$/i, why: '服務帳號金鑰' },
  { re: /adminsdk[^/]*\.json$/i, why: '服務帳號金鑰' },
  { re: /(^|\/)firebase-config\.local\.json$/, why: '本機 Firebase 設定' },
  { re: /\.(pem|p12|pfx|key)$/i, why: '金鑰檔' },
];

const CONTENT_RULES = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, why: '私鑰' },
  { re: /"type"\s*:\s*"service_account"/, why: '服務帳號 JSON' },
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const ALLOWED_EMAIL_DOMAINS = new Set(['example.test']);
const EMAIL_SCAN_SKIP = [/^package-lock\.json$/];
const HARDCODED_PROJECT_RE = /\.firebaseapp\.com|demo-classroom-management|\.firebaseio\.com/;

export function checkFilePath(path) {
  return FORBIDDEN_FILE_PATTERNS.filter(({ re }) => re.test(path)).map(({ why }) => `${path}：不得提交${why}`);
}

export function checkContent(path, text) {
  const problems = CONTENT_RULES.filter(({ re }) => re.test(text)).map(({ why }) => `${path}：含有${why}`);
  if (!EMAIL_SCAN_SKIP.some((re) => re.test(path))) {
    for (const match of text.matchAll(EMAIL_RE)) {
      const domain = match[1].toLowerCase();
      if (!ALLOWED_EMAIL_DOMAINS.has(domain)) {
        problems.push(`${path}：email 網域必須是 example.test（發現 ${domain}）`);
      }
    }
  }
  if (path.startsWith('web/src/') && HARDCODED_PROJECT_RE.test(text)) {
    problems.push(`${path}：程式碼中不得寫死 Firebase 專案 ID 或網域`);
  }
  return problems;
}

export function checkFirebaserc(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return ['.firebaserc：不是有效的 JSON'];
  }
  const projects = Object.values(data?.projects ?? {});
  return projects
    .filter((id) => typeof id !== 'string' || !id.startsWith('demo-'))
    .map((id) => `.firebaserc：只能使用 demo- 專案（發現 ${id}）`);
}

function isProbablyText(buffer) {
  return !buffer.subarray(0, 8000).includes(0);
}

export function runChecks(root) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const problems = [];
  for (const path of files) {
    problems.push(...checkFilePath(path));
    let buffer;
    try {
      buffer = readFileSync(new URL(path, root));
    } catch {
      continue; // 已刪除但尚未 commit 的檔案
    }
    if (!isProbablyText(buffer)) continue;
    const text = buffer.toString('utf8');
    problems.push(...checkContent(path, text));
    if (path === '.firebaserc') problems.push(...checkFirebaserc(text));
  }
  return { files: files.length, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url);
  const { files, problems } = runChecks(root);
  if (problems.length > 0) {
    console.error(`安全檢查失敗（${problems.length} 項）：`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`安全檢查通過（${files} 個追蹤檔案）。`);
}
