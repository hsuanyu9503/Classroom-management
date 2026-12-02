// 名冊來源的解析（M5；SPEC §4.1 R2；D-58～D-60、D-62）。純函式，不依賴 Firebase 或 DOM。
//
// - 檔案只在瀏覽器記憶體中處理，不上傳、不寫入任何儲存空間（CLAUDE.md）。
// - 上限：檔案 2 MB、200 人（D-60）。
// - CSV：先以 UTF-8（fatal）解碼，失敗改用 Big5（瀏覽器內建 TextDecoder，D-59）；回傳採用的編碼讓老師確認。
// - Excel：只支援 .xlsx（read-excel-file，D-58）；解析在 web/src/ui/excel.js（需要 DOM 的 Blob），這裡只處理二維陣列。
// - 學號一律以文字處理（D-62）：數字儲存格的值也轉成文字；全形英數字轉半形；不足長度無法還原（例如數字格式的 0012345
//   在檔案中存成 12345），因此同一份來源中學號長度不一致時提醒。

export const MAX_FILE_BYTES = 2 * 1024 * 1024; // D-60
export const MAX_ROWS = 200; // D-60

export const ParseIssue = Object.freeze({
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  TOO_MANY_ROWS: 'TOO_MANY_ROWS',
  NO_ROWS: 'NO_ROWS',
  NO_NAME_COLUMN: 'NO_NAME_COLUMN',
  NO_SEAT_COLUMN: 'NO_SEAT_COLUMN',
  UNSUPPORTED_FILE: 'UNSUPPORTED_FILE',
});

/** 全形英數字與全形空白轉半形 */
export function toHalfWidth(s) {
  return String(s).replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
}

/**
 * CSV 的位元組解碼（D-59）：UTF-8（去除 BOM）優先；不是合法的 UTF-8 時改用 Big5。
 * @param {Uint8Array} bytes
 * @returns {{ text: string, encoding: 'utf-8'|'big5' }}
 */
export function decodeText(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ''), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('big5').decode(bytes), encoding: 'big5' };
  }
}

/** RFC 4180 的 CSV（雙引號、跳脫的雙引號、欄內換行） */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** 貼上的文字：每行「座號 姓名［學號］」；以 Tab、逗號或空白分隔（同一行先試 Tab，再試逗號，最後空白） */
export function parsePasted(text) {
  return String(text).split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return [];
    if (t.includes('\t')) return t.split('\t').map((x) => x.trim());
    if (t.includes(',')) return t.split(',').map((x) => x.trim());
    return t.split(/\s+/);
  });
}

const HEADERS = {
  seat: [/^座號$/, /^座次$/, /^號碼$/, /^編號$/, /^seat/i, /^no\.?$/i],
  name: [/^姓名$/, /^學生姓名$/, /^名字$/, /^name$/i],
  number: [/^學號$/, /^學生學號$/, /^student\s*(no|number|id)$/i, /^id$/i],
};
const norm = (v) => toHalfWidth(v ?? '').trim();

/**
 * 欄位對應：第一列有「座號」「姓名」「學號」等標題時依標題；沒有標題時依內容猜（第一欄座號、第二欄姓名、第三欄學號）。
 * @returns {{ hasHeader: boolean, seat: number, name: number, number: number|null }}
 */
export function detectColumns(rows) {
  const first = (rows.find((r) => r.some((c) => norm(c) !== '')) ?? []).map(norm);
  const find = (k) => first.findIndex((c) => HEADERS[k].some((re) => re.test(c)));
  const seat = find('seat');
  const name = find('name');
  const number = find('number');
  if (name >= 0 || seat >= 0) return { hasHeader: true, seat, name, number: number >= 0 ? number : null };
  const width = Math.max(0, ...rows.map((r) => r.length));
  return { hasHeader: false, seat: 0, name: 1, number: width >= 3 ? 2 : null };
}

/** 座號：半形化後的 1–999 整數；其他為 NaN（之後在計畫中標示錯誤） */
export function parseSeat(v) {
  const s = norm(v);
  if (!/^\d{1,3}$/.test(s)) return Number.NaN;
  return Number(s);
}

/** 學號（D-62）：一律文字；半形化、去空白；空白＝null。不在這裡驗證格式（計畫中標示錯誤） */
export function parseStudentNumber(v) {
  if (v === null || v === undefined) return null;
  const s = norm(v).replace(/\s+/g, '');
  return s === '' ? null : s;
}

/**
 * 二維陣列＋欄位對應 → 名冊列。空白列略過；rowNo 是來源的第幾列（從 1 起，含標題列）。
 * @returns {{ rows: { rowNo: number, seatNo: number, displayName: string, studentNumber: string|null }[], issues: { code: string }[], warnings: { code: string }[] }}
 */
export function toRosterRows(table, mapping) {
  const issues = [];
  const warnings = [];
  if (mapping.name == null || mapping.name < 0) issues.push({ code: ParseIssue.NO_NAME_COLUMN });
  if (mapping.seat == null || mapping.seat < 0) issues.push({ code: ParseIssue.NO_SEAT_COLUMN });
  if (issues.length) return { rows: [], issues, warnings };
  const rows = [];
  table.forEach((r, i) => {
    if (mapping.hasHeader && i === table.findIndex((x) => x.some((c) => norm(c) !== ''))) return;
    if (!r.some((c) => norm(c) !== '')) return;
    rows.push({
      rowNo: i + 1,
      seatNo: parseSeat(r[mapping.seat]),
      displayName: norm(r[mapping.name]),
      studentNumber: mapping.number == null ? null : parseStudentNumber(r[mapping.number]),
    });
  });
  if (!rows.length) issues.push({ code: ParseIssue.NO_ROWS });
  if (rows.length > MAX_ROWS) issues.push({ code: ParseIssue.TOO_MANY_ROWS, count: rows.length });
  const lengths = new Set(rows.map((x) => x.studentNumber).filter((x) => x !== null).map((x) => x.length));
  if (lengths.size > 1) warnings.push({ code: 'NUMBER_LENGTH_VARIES', lengths: [...lengths].sort((a, b) => a - b) });
  return { rows, issues, warnings };
}

/** 檔案大小（D-60）與類型的檢查；回傳問題或 null */
export function checkFile({ name, size }) {
  if (size > MAX_FILE_BYTES) return { code: ParseIssue.FILE_TOO_LARGE, size };
  const lower = String(name).toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.csv') || lower.endsWith('.txt')) return null;
  return { code: ParseIssue.UNSUPPORTED_FILE, hint: lower.endsWith('.xls') ? 'xls' : null };
}

/** 數字或其他型別的儲存格轉成文字（Excel 的 read-excel-file 以 parseNumber 保留原始文字，D-62） */
export const cellText = (v) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
