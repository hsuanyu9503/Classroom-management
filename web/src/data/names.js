// 姓名的比對表示（負責人方案 B，D-65；PR #15 第 2 輪）。純函式，不依賴 Firebase 或 DOM。
//
// 儲存、顯示與比對分開：
//   - 儲存與顯示：來源的原始姓名文字，只去除前後空白（displayName）；不寫入比對結果、不改寫既有姓名。
//   - 比對：normalizeNameForMatch 的結果只用來找「同名候選」（D-44），不是學生識別碼，不永久保存。
//
// 實際採用的轉換（保守、可解釋）：
//   1. Unicode NFC（等價的組合字元，例如 e + U+0301 與 é）；
//   2. 全形 ASCII（U+FF01–U+FF5E：全形英數字與標點）→ 對應的半形 ASCII；
//   3. 全形空白（U+3000）→ 半形空白；
//   4. 去除前後空白。
// 不做（理由：會把不同的姓名當成同名，或改變有效字元）：
//   - NFKC（例如半形片假名、圈號數字、相容漢字）；簡繁轉換；翻譯；模糊或相似度比對；
//   - 移除或合併內部空白；移除標點或其他字元；大小寫轉換。
// 正規化後相同＝只是候選人，仍由老師選「同一人／不同人」。

/** 姓名的比對表示（非字串＝空字串） */
export function normalizeNameForMatch(name) {
  if (typeof name !== 'string') return '';
  return name.normalize('NFC')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
    .trim();
}

/** 兩個姓名在比對規則下相同（空白姓名不與任何姓名相同） */
export function sameNameForMatch(a, b) {
  const x = normalizeNameForMatch(a);
  return x !== '' && x === normalizeNameForMatch(b);
}
