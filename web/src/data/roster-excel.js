// .xlsx 的讀取（M5；D-58 read-excel-file，D-62 學號以文字讀取）。
// 檔案只在瀏覽器記憶體中解析，不上傳。讀取函式由呼叫者注入（瀏覽器：read-excel-file/browser，測試：read-excel-file/node），
// 所以資料層不直接依賴套件；套件以動態 import 另外打包，只有匯入 Excel 時才載入。
import { cellText } from './roster-parse.js';

const NUMERIC = Symbol('numeric');

/**
 * 第一個工作表 → 二維文字陣列。數字儲存格以原始文字讀取（parseNumber），不轉成數字（D-62）。
 * 數字儲存格的位置另外回傳（PR #15 REV-048）：檔案中存的是數字，開頭的 0 已經不在檔案裡（例如自訂格式補零顯示的
 * 0012345 存成 12345），無法還原，也不猜測；由預覽警告並請老師確認。
 * @param {unknown} input  File、Blob 或 Buffer
 * @param {(input: unknown, options: object) => Promise<unknown[][]>} readSheet
 * @returns {Promise<{ table: string[][], numericCells: [number, number][] }>}  numericCells：[列索引, 欄索引]（從 0 起）
 */
export async function readXlsxTable(input, readSheet) {
  const data = await readSheet(input, { parseNumber: (s) => ({ [NUMERIC]: s }), trim: true });
  const numericCells = [];
  const table = data.map((row, r) => row.map((v, c) => {
    if (v && typeof v === 'object' && NUMERIC in v) { numericCells.push([r, c]); return cellText(v[NUMERIC]); }
    return cellText(v);
  }));
  return { table, numericCells };
}
