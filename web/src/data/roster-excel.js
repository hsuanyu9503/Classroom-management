// .xlsx 的讀取（M5；D-58 read-excel-file，D-62 學號以文字讀取）。
// 檔案只在瀏覽器記憶體中解析，不上傳。讀取函式由呼叫者注入（瀏覽器：read-excel-file/browser，測試：read-excel-file/node），
// 所以資料層不直接依賴套件；套件以動態 import 另外打包，只有匯入 Excel 時才載入。
import { cellText } from './roster-parse.js';

/**
 * 第一個工作表 → 二維文字陣列。數字儲存格以原始文字讀取（parseNumber），不轉成數字（D-62）。
 * @param {unknown} input  File、Blob 或 Buffer
 * @param {(input: unknown, options: object) => Promise<unknown[][]>} readSheet
 * @returns {Promise<string[][]>}
 */
export async function readXlsxTable(input, readSheet) {
  const data = await readSheet(input, { parseNumber: (s) => s, trim: true });
  return data.map((row) => row.map(cellText));
}
