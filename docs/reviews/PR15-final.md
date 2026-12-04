# PR #15 M5 名冊與匯入：最終核准與合併紀錄

## 1. 版本與狀態

| 項目 | 值 |
|---|---|
| PR | #15（`claude/m5-roster` → `main`） |
| 風險等級 | L3（D-57） |
| Final Reviewed Head | `fe7652bc60e22d64a19e2c327697f382344cb4d6` |
| Base | `4aba290ec1e15fe6c3a856f7b46824ef4d21de9c` |
| 審查時的 CI Merge | `e94d3202730266348242f1fdb7914fc193d94296`（CI run 46841625422） |
| 審查結論 | APPROVED（第 3 輪） |
| 負責人授權 | GRANTED — CONDITIONAL（2026-12-03） |
| 狀態 | **MERGED** |
| Merge commit | `01aaa449111336538a538279a6cf9b62a1039ca5`（2026-12-03 05:37:40 UTC，負責人 `hsuanyu9503` 在 GitHub 合併；一般 merge commit） |
| 合併內容核對 | parents＝`4aba290`、`fe7652b`；tree `f911382` 與審查時的 CI merge `e94d320` 完全相同（沒有未經審查的內容） |
| `main` push CI | run 47043970353：三個 job 通過（Lint・單元・建置・安全；Emulator Rules・資料層；E2E） |

Claude 沒有執行合併（指令交付時 PR #15 已由負責人合併）；合併後由 Claude 於 2026-12-04 核對上表。

## 2. 三輪獨立審查

| 輪次 | Reviewed Head | 結論 | 紀錄 |
|---|---|---|---|
| 第 1 輪 | `43ceff9` | REQUEST CHANGES（REV-044～REV-050） | `PR15-review-1.md` |
| 第 2 輪 | `616df21` | REQUEST CHANGES（REV-044-R2、REV-045-R2、姓名比對方案 B） | `PR15-review-2.md` |
| 第 3 輪 | `fe7652b` | APPROVED | 本文件 |
| 負責人最終決策 | `fe7652b` | APPROVED — OWNER AUTHORIZED（2026-12-03） | 本文件 |

歷次審查紀錄保留不變。

## 3. 最終清冊

| 項目 | 結果 |
|---|---|
| REV-044 同帳號重新登入後的延後凍結序列 | CLOSED |
| REV-044-R2 工作階段失效後的讀取競爭窗口 | CLOSED |
| REV-045 最新名冊的學生身分辨識 | CLOSED |
| REV-045-R2 來源內候選變動與老師決定的有效性 | CLOSED |
| REV-046 名冊保守停止、安全結束與重新規劃 | CLOSED |
| REV-047 凍結前讀取被拒的帳號確認 | CLOSED |
| REV-048 Excel 學號、欄位對應與來源解析 | CLOSED（保留：Excel 樣本為程式產生的 OOXML；Big5 0xFF 私用區） |
| REV-049 M5 必要回歸驗收 | CLOSED |
| REV-050 既有學號歧義防護 | ACCEPTED |
| D-65 姓名比對方案 B | ACCEPTED |
| MEASURE-30、MEASURE-30-R1、MEASURE-30-R2 | ACCEPTED |
| 預覽畫面的「null」字樣修正 | ACCEPTED |
| **D-62 跨班同時寫入造成的學號重複** | **RESIDUAL RISK — OWNER ACCEPTED**（沒有全域強一致機制，不是 FIXED） |
| D-65 Unicode 組合字元的轉換順序 | NON-BLOCKING FOLLOW-UP（見 §6） |

## 4. 負責人決策

- **REV-046 方案 A**：第一個未完成的批次暫停後面所有批次；UNKNOWN 先以原 operationId 查詢收據；同帳號恢復後安全續傳；確定失敗後可結束並重新規劃；只取消從未凍結、從未送出的步驟；不刪除結果未確認的命令；已完成的批次不重送、不重建。
- **REV-048 方案 A**：Excel 數字學號可能遺失開頭的 0 時明確警告、老師確認預覽內容；不補零、不猜測長度；來源、欄位對應或預覽改變時確認失效；無效格式與解析錯誤仍擋下。
- **REV-050 方案 A**：維持 D-62 伺服器預先檢查；接受跨班同時提交的競態；不接受過時名冊判斷、忽略已知重複、依查詢順序挑選、建立第三個身分；既有學號對應多個 studentId 時擋下寫入。
- **D-65 姓名比對方案 B**：所有入口統一比對；儲存與顯示只去除前後空白；比對結果只用來找候選人；不做簡繁、模糊比對、任意刪除字元；比對相同仍由老師判斷；不改寫既有姓名；不新增姓名索引或保存比對欄位。
- **2026-12-03 合併授權**：接受第 3 輪複驗與指定 Head 的最終核准，保留 D-62、D-65 改善建議與其他後續 Gate；授權只限指定版本，不含其他版本、正式部署、真實學生資料、M6 實作、W1-B、W1-C。

## 5. 測試證據（來源分開）

| 來源 | 結果 |
|---|---|
| GitHub CI run 46841625422（`fe7652b`，PR） | Unit 361/361、Rules 370/370、Data 73/73、E2E 166/166；Lint、建置、安全檢查、正式建置負向、測試建置正向；3/3 jobs（143323441595、143323442172、143323442190） |
| GitHub CI run 47043970353（`01aaa44`，`main` push） | 同上數量全部通過；3/3 jobs（144039019886、144039020207、144039020294） |
| Claude 本機 | M3／M4／M5 相關 E2E 重複 5 次 375/375；第 2 輪修正前反例：Unit 17 失敗／2 通過、Data 3／2、E2E 6／4；本機完整 E2E 165/165 在加入 null 測試之前執行（CI 166/166 為完整版本） |
| ChatGPT 獨立複驗（第 3 輪） | Node.js v22.16.0；11 份主要檔案 blob hash 前綴一致；獨立單元 74/74（含本輪新增 19）；REV-044-R2、REV-045-R2 原反例通過；以實際 `workspace.js`、`roster.js` 與模擬 Firebase SDK 執行資料層反例（31 位學生分段讀取在第 1～4 次讀取後失效均停止後續 I/O；候選變更未重新確認不形成批次；重新確認後保留全形／半形原始姓名；缺學生資料回傳 ROSTER_INCOMPLETE）。**未**獨立重跑完整 Emulator、Playwright、正式 OAuth、正式 Firebase、Excel 套件完整測試與截圖視覺驗收 |

## 6. D-65 正式契約與改善建議

- 儲存與顯示：原始文字，只去除前後空白。
- 比對（`web/src/data/names.js normalizeNameForMatch`）：NFC → 全形 ASCII（U+FF01–U+FF5E）→ 半形 → 全形空白 → 半形空白 → 去除前後空白。不做 NFKC、簡繁、模糊比對、移除內部空白或標點。
- 每批送出前：有沒有學號的列時讀本班未結束在籍的學生資料在記憶體中比對；缺學生資料＝ROSTER_INCOMPLETE（fail closed）。
- **NON-BLOCKING FOLLOW-UP**：目前先 NFC 再轉換全形 ASCII，「全形拉丁字母＋組合重音」的特殊等價表示可能不相等。已核准版本不修改；日後實作須驗證冪等性、原始姓名保存與既有 D-44、D-65 行為，並依影響範圍審查。

## 7. 成本基線（Emulator 計量與估算，不是正式 Firebase 計費）

| 30 人、8 批，用戶端讀取 | 初版 | R1 | R2 |
|---|---:|---:|---:|
| 有學號、空班 | 209 | 209 | 209 |
| 沒有學號、空班 | 200 | 208 | 312 |
| 沒有學號、已有 30 人 | 558 | 566 | 910 |

R2 其他：混合、已有 30 人 919；已有 30 人其中 10 人停用 910；來源內 10 組同名 312。每次寫入 100 份；Rules 文件存取上限 132。讀取增加來自 D-65 的完整候選辨識，目前接受；整體效能在 M6 評估，未經負責人定案不做反正規化、全域索引或跨批次快取。

## 8. 合併後核對（Claude，2026-12-04）

| Gate | 結果 |
|---|---|
| PR 狀態 | MERGED（`01aaa44`） |
| 合併的 Head／Base | `fe7652b`／`4aba290`（與授權相同） |
| 合併內容 | tree 與審查時 CI merge `e94d320` 相同 |
| `main` CI | run 47043970353 通過 |
| 正式建置不含注入點；測試建置含注入模組 | 通過（CI `check:bundle`、`check:bundle:e2e`） |
| 國定假日批次匯入 | 仍停用：115 學年度 `verified:false`、`checkedAt:null`、`sources:[]`（`web/src/data/holidays.js`） |
| D-64 恢復在籍 | 沒有實作（只有說明文字） |
| 正式 Firebase 憑證、真實學生資料 | 沒有（`check:safety` 通過；只用 `demo-` 專案與 `example.test`） |
| M1～M4 安全契約 | `firestore.rules` 在 M5 只有審查過的 studentNumber 變更；Rules 370/370 |
| D-62、D-65 標示 | 分別為 OWNER ACCEPTED 與 NON-BLOCKING FOLLOW-UP，沒有標為已修正 |
| Branch protection／必要 Review | Claude 無法讀取 Settings（API 受限）；合併由負責人在 GitHub 執行 |

**另請負責人確認**（不阻擋，也不是 M5 的變更）：`gh api` 回報儲存庫 `visibility: public`，與 D-31「改為私人」不一致；GitHub Pages 每次 `main` push 都會發佈（HANDOFF §6 已記錄）。

## 9. 已知限制與剩餘風險

D-62（OWNER ACCEPTED）；D-65 Unicode 改善建議；沒有學號的匯入讀取較高；已發出的單一查詢無法取消（結果丟棄）；Excel 實機樣本未測；Big5 0xFF 私用區；Emulator 不等於正式環境（Q-09）。後續 Gate 不因 M5 合併解除：DATA-HOL-115、D-64、REV-043、D-51、D-52、Q-09、Q-14。
