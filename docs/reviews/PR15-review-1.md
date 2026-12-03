# PR #15 第 1 輪 L3 獨立深度審查：逐項修正回覆

- Reviewed Head：`43ceff9747f1d330a3d5fe5a3c3f9ee32053f96b`（CI run 46823991633）
- 審查結論：REQUEST CHANGES；Merge 未授權
- 修正分支：`claude/m5-roster`。依審查的修正順序分四組；先在 `43ceff9` 上提交反例，再提交修正：

| Commit | 內容 |
|---|---|
| `d9b4a54` | 反例（修正前）：E2E `test/e2e/review-pr15-r1.spec.js`、單元 `test/unit/review-pr15-r1.test.js`；測試支援 `m5-helpers.js`、`readFault`／`holdSubmit` 選項、xlsx 自訂數值格式 |
| `8431bc8` | 第一組：REV-044、REV-045 |
| `e67f5c4` | 第二組：REV-046、REV-047 |
| `7be0f07` | 第三組：REV-048、REV-050（E2E `test/e2e/review-pr15-r1b.spec.js` 同時涵蓋 REV-049 的其他情境） |
| `9b85372` | MEASURE-30-R1 重新實測（`test/data/measure-30-r1.test.js`；原 MEASURE-30 保留） |
| （本文件所在 commit） | 文件、截圖、逐項回覆 |

## 負責人決策（2026-12-02）

| 項目 | 決策 |
|---|---|
| REV-046 | **方案 A**：保守停止（M2 名冊契約）；第一個未完成的批次停住後面所有批次 |
| REV-048 | **方案 A**：Excel 的學號是數字儲存格＝清楚警告，老師必須明確確認預覽中的學號；不自動補零、不猜測；無效格式與解析錯誤仍擋下；來源、欄位對應或預覽改變時確認失效 |
| REV-050 | **方案 A**：維持 D-62（伺服器預先檢查）；跨班同時寫入造成的學號重複競態＝**RESIDUAL RISK — OWNER ACCEPTED**（不加全域鎖或索引文件）；必須偵測既有的學號重複（多位擁有者）並擋下寫入 |

## 修正限制的遵守

- 未修改或放寬 `firestore.rules`；Rules 測試 370/370 不變。
- 未變更 D-57～D-64；未實作恢復在籍（D-64）、M6、W1-B、W1-C；未啟用未驗證的國定假日。
- 未重構 M4：M4 的序列（課表、國定假日）仍是 `stopOnFailure: false`、沒有新的動作；結果卡片只對名冊的檢查碼加說明。
- 未採用強一致架構；只用虛構資料（`example.test`）與 Emulator；沒有上傳檔案；沒有正式 Firebase；沒有自行合併。

## 修改的共用模組與回歸影響

| 模組 | 變更 | 對 M2／M3／M4 的影響 |
|---|---|---|
| `web/src/app/session.js` | `newSequence` 的 freeze 取得 `ctx.read`（綁定序列所屬的工作階段）；`abandonable`／`entry.abandon()`；`watch` 把 NOT_SENT＋permission-denied／unauthenticated 當成被拒；`sequenceStatus` 新增 `cancelled` | 單一操作（`newOperation`）、M3 的 isolate／cleanup／held／epoch／rebind 生命週期未改動；M4 序列沒有 freeze、不是 abandonable，行為不變（單元「REV-046 … M4」與 M4 E2E 重複 5 次驗證）；`cancelled` 只會由 `abandon()` 產生 |
| `web/src/data/sequence.js` | 新增 `StepStatus.CANCELLED`、`abandon()`、`snapshot.cancelled`；`runStep` 跳過 cancelled | 只在呼叫 `abandon()` 時有作用；既有的凍結、查詢、重送規則不變（M2 data 測試 62/62） |
| `web/src/ui/sequence-card.js` | `abandonable` 參數；名冊檢查碼的說明（SEAT_TAKEN、NUMBER_TAKEN、NUMBER_AMBIGUOUS、IDENTITY_CHANGED） | M4 的動作矩陣不變（`review-pr12-r2` 單元與 E2E 重複 5 次通過）；其他命令的步驟文字不變 |
| `web/src/ui/app.js` | 動作 `abandon` 與確認視窗 | 只在名冊的卡片出現 |
| `web/src/data/workspace.js` | `readRosterForBatch` 多讀本班全部在籍（有沒有學號的列時）與同名學生；分項計量 | 只有名冊使用 |

## 測試預期變更（因 REV-045～REV-048）

| 測試 | 原本 | 現在 | 原因 |
|---|---|---|---|
| `m5.spec.js`「9 人 3 批，第 2 批回應遺失」 | 第 3 批完成；續傳只查詢 | 第 3 批不開始；續傳先查詢第 2 批、再送出第 3 批（submit +1、query +1） | REV-046 方案 A |
| `m5.spec.js`「第 2 批座號被占用」 | 第 1、3 批完成（座號 1–4、6、9） | 第 3 批不開始（座號 1–4、6） | REV-046 方案 A |
| `m5.spec.js`「手動新增：座號被占用」 | 送出序列後衝突 | 先以最新名冊比對：詢問（D-44）→ 選不同人 → 座號被占用、不送出 | REV-045（手動新增改讀伺服器的最新名冊） |
| `m5.spec.js`「Excel」 | 直接確認匯入 | 須勾選學號確認 | REV-048 方案 A |
| `roster-m5.test.js`（單元）Excel | `readXlsxTable` 回傳陣列 | 回傳 `{ table, numericCells }`；多一個 NUMERIC_STUDENT_NUMBER 警告 | REV-048 |
| `data-flow.test.js`、`review-pr4.test.js`（單元） | 模擬的每批讀取沒有 `named` | 加上 `named: []`；缺少 `named` 時凍結失敗（fail closed，新增斷言） | REV-045 |
| `sequence.test.js`、`review-pr4.test.js`（資料層，M2） | freeze 以 `reads.readRoster`（M2 的最小讀取，沒有姓名） | 改用正式的 `readRosterForBatch` | REV-045：沒有學號的列需要同名候選人 |
| `roster-m5.test.js`（資料層）MEASURE-30 | 每批讀取＝`rosterBatch` | `rosterBatch`＋`.numbers`＋`.names`（分項計量後的合計；數字與修正前相同的計算方式） | 量測 |

---

## REV-044｜同帳號重新登入後，尚未凍結的批次永遠無法續傳（HIGH）

- **Root Cause**：名冊的 freeze 以頁面的 `readAs(o, …)` 讀取，`readAs` 要求 `session.context().epoch === o.epoch`。同一個帳號重新登入時，序列被保留並重新綁定（REV-013-R3：`entry.epoch` 更新、`restored=true`），但頁面的來源 `o` 仍是舊 epoch，之後每一批的讀取都被當成「來源已結束」而失敗（尚未送出），序列永遠停在那裡。
- **Fix**：三者分開——
  - 不可變的原始身分與範圍：`o.workspaceId`、`c`、`actor`、`scope`（命令一律以它們組成，`COMMAND_NOT_FROM_ORIGIN` 核對不變）；
  - 序列目前所屬的工作階段：`bound(entry)`（`uid`、`epoch`、`closed`、`current.db`）；
  - 綁定的 Firestore 實例：`current.db`。
  `session.newSequence` 把 freeze 包成 `(step, ctx) => bound(entry) ? freeze(step, { ...ctx, read }) : sessionClosed()`；`ctx.read(fn)` 在**讀取前**檢查 `bound(entry)`，以當下的 `current.db` 讀取，**讀取後**再檢查 `bound(entry) && current.db === db`，否則丟棄（`SESSION_CLOSED`）。`roster-pages.js` 的每批讀取改用 `ctx.read`。`readAs` 的 epoch 保護不變（預覽、手動新增、調整座號仍用它）；沒有把舊來源的讀取改成全域 `session.context()`。
- **Regression Test**：
  - 單元 `review-pr15-r1.test.js`「REV-044」3 項：同帳號恢復後第 3 批以 db 2 讀取並送出（`batch-1@1`、`batch-2@1`、`batch-3@2`）、第 1、2 批的 operationId 不變、不重送；讀取進行中換成 B → 晚到的結果不凍結、不送出、之後不再讀；讀取開始前已失效 → 不開始讀取。
  - E2E `review-pr15-r1.spec.js`「REV-044」2 項（Emulator＋Playwright）：第 2 批回應遺失、第 3 批送出前讀取失敗 → 其他分頁登出 → 同一個帳號登入 → 查詢並續傳：只送出第 3 批（submit +1）、收據 3 份、其中 2 份是原 operationId、在籍與學生各 9；第 2 批讀取進行中換成 B → 舊序列 submit 不增加、B 沒有寫入、A 沒有在籍。
- **Test Result**：修正前單元 3/3 失敗（`ctx.read` 不存在）；E2E 同帳號恢復 1 項失敗（卡在 `unknown`，三次「查詢並續傳」後仍不是完成）；換成 B 的 E2E 在修正前已通過（`readAs` 的 epoch 檢查已保護跨帳號），列為**回歸覆蓋**。修正後全部通過；E2E 重複 5 次 10/10。
- **I/O 與 operationId 證據**：E2E 斷言 `after.submit - before.submit === 1`；收據的 operationId 與遺失回應前記錄的 2 個相同；單元斷言凍結的 operationId 不變、submit 紀錄 `['submit:1','submit:1','submit:2']`。
- **Remaining Risk**：無新增。換帳號後的晚到讀取一律丟棄；同帳號恢復前的讀取結果也丟棄（`current.db` 不同），恢復後重新讀取。
- **Resolution Status**：FIXED，待複驗。

## REV-045｜沒有學號的列，送出前沒有以最新名冊重新辨識（HIGH）

- **Root Cause**：D-44 的「同一人／不同人」只在預覽時以當時的名冊判斷；每批送出前的檢查只有座號與學號。預覽之後其他裝置加入同名學生，或老師選了「不同人」之後又出現新的同名學生，都會直接建立新學生（無法辨識是否重複）。手動新增則用畫面上可能過時的名冊。
- **Fix**：
  - `planRosterImport`：沒有學號的每一列記錄確認時的候選人 `identity`（本班未結束、同名的在籍＋同一份來源前面已排入新增的同名列），鍵＝`studentId|status|seatNo`（`candidateKey`）。同一份來源中兩列同名、沒有學號：後一列需要老師決定（不忽略、也不自動當成同一人），候選人說明「本次來源第 N 列」。
  - `rosterBatchFreezer`：每批送出前以最新名冊重新找候選人（`named`：本班未結束、與這一批姓名相同的在籍；加上這一批前面的同名列），與 `identity` 不同＝衝突 `IDENTITY_CHANGED`，不送出；卡片顯示「名冊已變更：…需要重新預覽並確認」。讀取結果缺少 `named` 時凍結失敗（fail closed）。
  - **候選人不變＝不需要重新確認**（明確規則）：同一組 `studentId|status|seatNo`（不論順序）。前面批次已完成的同名列在伺服器上的鍵與確認時的計畫鍵相同，因此不算新的候選人；候選人新增、消失、狀態或座號改變都算變更。
  - `readRosterForBatch(db, w, c, numbers, names)`：有沒有學號的列時讀本班全部在籍（含停用），並以 `displayName in names` 查詢同名學生。
  - 手動新增：先讀伺服器的最新名冊（`readRosterFull`）再比對。
  - 涵蓋所有入口：手動、Excel、CSV、貼上都經過同一個 `planRosterImport`＋`rosterBatchFreezer`。
- **Regression Test**：單元「REV-045」5 項（候選人不變／新增／狀態改變、確認時沒有候選人、同一份來源兩列同名、同一批中的同名列、有學號不受影響）；E2E「REV-045」3 項（預覽後其他裝置加入同名 → 第 1 批衝突、卡片「名冊已變更」、沒有學生、在籍或收據；手動新增以舊畫面 → 詢問「名冊中已有」；已選不同人之後又出現同名 → 衝突）。
- **Test Result**：修正前單元 4/5 失敗（同一批中的同名列在修正前就會送出，列為回歸覆蓋）；E2E 3/3 失敗（`completed`、沒有對話框）。修正後全部通過；重複 5 次 15/15。
- **Remaining Risk**：
  - 姓名比對是**伺服器上存的字串完全相同**。匯入的姓名經半形化（`toHalfWidth`），手動新增的姓名沒有半形化，所以「王小明（虛構）」與「王小明(虛構)」不算同名。這是 M5 原本的 D-44 比對方式（未因本輪改變），列為已知限制，是否統一正規化請負責人決定。
  - 同名的比對只在本班（D-44 的「名冊」）；其他班的同名學生不是候選人。
- **Resolution Status**：FIXED，待複驗。

## REV-046｜名冊沒有保守停止（負責人方案 A）

- **Root Cause**：M5 的匯入以 `stopOnFailure: false` 送出，第 2 批衝突或結果不明時第 3 批仍會送出，違反 M2 的名冊契約（版本串接、依序停止）。改成停止後，未送出的批次會讓整個序列一直是「尚未確認」，阻擋新的操作（死結）。
- **Fix**：
  - 名冊匯入改為 `stopOnFailure: true`：UNKNOWN／UNKNOWN_FORBIDDEN → 後面不開始，續傳先以原 operationId 查詢；CONFLICT／FORBIDDEN／ERROR／MISMATCH → 停止；NOT_SENT（凍結前讀取失敗）→ 續傳時重新準備。
  - 結束這次匯入（老師確認）：`sequence.abandon()` 只把**從未凍結**的步驟（等待送出、尚未送出）標為 `cancelled`；有結果不明的步驟、執行中、或步驟已有凍結的命令時拒絕。已完成的命令、收據、失敗的步驟都保留；不刪除未確認的命令、不假裝完成（整體狀態 `cancelled`，不是 `completed`）。結束後序列不再阻擋新的操作；卡片說明「請重新匯入剩下的學生，已完成的學生會顯示為已在名冊」。重新匯入時以最新名冊判斷，已完成的學生不重建。
  - 動作：名冊（`abandonable`）在沒有結果不明的步驟、還有未送出的步驟時顯示「結束這次匯入」；已有失敗的步驟時不顯示「查詢並續傳」（依序停止，續傳不會送出任何批次）。
  - **M4 不變**：課表、國定假日仍是獨立步驟（`stopOnFailure: false`）、沒有「結束」。
- **Regression Test**：單元「REV-046」7 項（四種失敗都停止並可結束、UNKNOWN 不能結束且查詢後續傳、NOT_SENT 可續傳或結束、結束的條件、只有結束的步驟＝cancelled、M4 動作不變、換成 B 後不能結束 A 的序列且結束後不阻擋新的操作）；E2E「REV-046」3 項（第 2 批回應遺失 → 第 3 批不開始 → 查詢後送出；第 2 批版本衝突 → 第 3 批沒有提交 → 結束 → 重新匯入同一份來源「新增 5 人｜不新增 4 人」→ 完成，學生 9 位不重複；第 2 批座號被占用 → 第 3 批沒有提交）。
- **Test Result**：修正前 E2E 3/3 失敗（第 3 批已提交或完成）；單元 6/7 失敗（M4 不變的那一項在修正前已通過）。修正後全部通過；重複 5 次 15/15。
- **對 M4 的回歸影響**：`sequence.js`、`session.js`、`sequence-card.js` 是共用模組；M4 的 E2E（`m4.spec.js`、`review-pr12-r2.spec.js`、`review-pr12-r3.spec.js`）重複 5 次全部通過，`review-pr12-r2` 單元的動作矩陣不變。
- **Remaining Risk**：結果不明的批次查詢一直失敗（例如長時間離線）時不能結束，必須先查到結果——這是刻意的（不刪除未確認的命令）。
- **Resolution Status**：FIXED，待複驗。

## REV-047｜送出前的讀取被拒沒有重新確認帳號

- **Root Cause**：`session.watch` 只把 FORBIDDEN／UNKNOWN_FORBIDDEN 當成被拒。凍結前的讀取被拒時，步驟是 NOT_SENT（code `permission-denied`／`unauthenticated`），不會觸發重新確認帳號。修正前的頁面讀取（`readAs`→`handleReadFailure`）恰好會觸發，但 REV-044 改用 `ctx.read` 之後就沒有了，因此改在工作階段處理。
- **Fix**：`watch` 的 `deniedStep`：DENIED 狀態，或 NOT_SENT 且 code 是 `permission-denied`／`unauthenticated` → `runCheck({ fromDenial: true })`；只在序列屬於目前的工作階段（`entry.epoch === current.epoch`）。離線（`unavailable`）、額度（`resource-exhausted`，另有額度提示）與一般錯誤不觸發。NOT_SENT 沒有命令，不查詢收據；保守停止使後面的批次不開始。
- **Regression Test**：單元「REV-047」2 項（兩種被拒碼：重新確認、步驟 `not_sent`、後面 `pending`、沒有任何 submit／query；三種非權限錯誤：不重新確認）；E2E「REV-047」2 項（白名單撤銷 → 尚未開通；帳號停用 → 已停用；沒有提交與收據）。
- **Test Result**：修正前單元 1/2 失敗（非權限錯誤那一項通過）；E2E 2/2 在修正前已通過（原因見 Root Cause：修正前經頁面讀取觸發），列為**回歸覆蓋**——它們在 REV-044 修正後仍通過，證明改由工作階段觸發。修正後全部通過；重複 5 次 10/10。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待複驗。

## REV-048｜Excel 學號、欄位對應與 CSV 驗證（負責人方案 A）

- **Root Cause**：只在學號長度不一致時提醒；長度相同的數字儲存格（例如全部被存成 5 位數）不會提醒。欄位對應沒有檢查重複或不存在的欄；CSV 沒有檢查未關閉的引號與無法解碼的內容；姓名超過 50 字到送出時才被 Rules 拒絕。
- **Fix**：
  - `readXlsxTable` 以 `parseNumber` 標記數字儲存格，回傳 `{ table, numericCells }`；`toRosterRows` 對學號欄的數字儲存格（不論長度）產生 `NUMERIC_STUDENT_NUMBER`（列出列號）。預覽顯示警告與勾選框「我已核對下表的學號，內容正確」；未勾選時不能確認匯入。確認綁定這一次預覽的 token：回到欄位對應再預覽、重新選擇來源、換班或換帳號都會產生新的預覽，確認失效。不補零、不猜測：寫入的就是預覽中顯示的值。
  - `checkMapping`：座號、姓名必選；學號可以不選；欄必須存在（`COLUMN_OUT_OF_RANGE`）；同一欄不能對應兩個欄位（`DUPLICATE_COLUMN`）。
  - `readCsv`：解碼後有替代字元（UTF-8 與 Big5 都無法正確解碼）＝`INVALID_ENCODING`；雙引號沒有關閉＝`UNCLOSED_QUOTE`；兩者都擋下、不進入欄位對應。引號中的逗號與換行、空白列照常。
  - `planRosterImport`：姓名超過 50 字＝`NAME_TOO_LONG`。無效學號（含超出安全整數、以科學記號存的數字）仍是 `INVALID_NUMBER`。2 MB、200 人上限不變（D-60）。
- **樣本**（全部虛構；**程式產生的 OOXML**，`test/support/xlsx.js`，不是 Microsoft Excel 存出的檔案）：

| 樣本 | 儲存格 | 結果 |
|---|---|---|
| 文字 `0012345` | 文字（sharedStrings） | 讀成 `0012345`，不警告 |
| 數字 `12345` | 數字 | 讀成 `12345`，警告並須確認 |
| 自訂格式補零（顯示 `0012345`） | 數字＋`numFmt 0000000` | 檔案中是 `12345`，讀成 `12345`，警告並須確認（不補零） |
| 全部同長度的數字（`12345`、`12346`） | 數字 | 長度相同仍警告（列出第 2、3 列） |
| 超出安全整數 | 數字 `1.2345678901234567E+19` | 照原文讀取 → `INVALID_NUMBER` 擋下 |
| 空白 | 無 | `null`（沒有學號） |
| 全形 `０１２３４５６` | 文字 | 半形化為 `0123456` |
| 無效 `12-34` | 文字 | `INVALID_NUMBER` 擋下 |
| 重複對應（學號欄＝姓名欄） | — | `DUPLICATE_COLUMN` 擋下 |

- **Regression Test**：單元「REV-048」6 項；E2E `review-pr15-r1b.spec.js`「REV-048」6 項（數字儲存格警告與確認、確認失效、寫入值；鍵盤操作；文字儲存格與無效格式；欄位對應；CSV 三種；姓名超過 50 字）。
- **Test Result**：修正前單元 6/6 失敗；E2E 5/6 失敗（「文字儲存格」那一項在修正前已通過，列為回歸覆蓋）。修正後全部通過；重複 5 次 30/30。
- **Remaining Risk**：
  - 沒有 Microsoft Excel 存出的真正 .xlsx 樣本（只經人工檢視的項目，同 M5 原本的限制）。
  - Node／瀏覽器的 Big5 解碼器把單一位元組 0xFF 轉成私用區字元（U+F8F8），不是替代字元，因此不會被 `INVALID_ENCODING` 擋下；私用區也是 Big5 造字（罕用字姓名）會用到的範圍，所以不一律擋下。這類內容會在預覽中顯示為無法辨識的字，由老師檢查。
- **Resolution Status**：FIXED，待複驗。

## REV-049｜測試

- **保留**：316 Unit、370 Rules、59 Data、131 E2E 全部保留（因 REV-045～048 的預期變更見上表）。
- **新增**：

| 檔案 | 項目 | 內容 |
|---|---|---|
| `test/unit/review-pr15-r1.test.js` | 26 | REV-044 3、REV-045 5、REV-046 7、REV-047 2、REV-048 6、REV-050 3 |
| `test/e2e/review-pr15-r1.spec.js` | 10 | REV-044 2、REV-045 3、REV-046 3、REV-047 2 |
| `test/e2e/review-pr15-r1b.spec.js` | 14 | REV-048 6、REV-050 3、REV-049 其他 5 |
| `test/data/measure-30-r1.test.js` | 3 | MEASURE-30-R1 三種情境 |

- **REV-049 指定情境**：

| 情境 | 測試 |
|---|---|
| 每個 REV | 上表 |
| 重新整理後重新匯入 | r1b「重新整理後重新匯入同一份來源」：第 1 批完成、第 2 批提交前重新整理 → 重新匯入「新增 5 人｜不新增 4 人」→ 學生 9 位不重複 |
| 預覽的班級隔離 | r1b「預覽與班級隔離」 |
| 預覽之後名冊版本改變 | r1b「預覽之後名冊版本改變」：以最新版本送出、不覆蓋其他裝置的學生 |
| 舊工作階段晚到的解析或讀取 | r1b「Excel 解析完成時已換成 B」（解析器載入延後到 B READY 之後）；單元 REV-044「讀取進行中換成 B」；m5.spec「預覽的名冊讀取回來時已換成 B」 |
| 操作中切換班級或頁面 | r1b「送出中切換到其他班與其他頁面」 |
| 同帳號恢復保留 ID 與收據 | r1 REV-044 第 1 項（E2E）、單元 REV-044 第 1 項 |
| 完整名冊的重新讀取 | m5.spec「匯入完成時在匯入頁…到名冊頁讀到完整名冊後才說」（保留）；`reread-targets` 單元（保留） |
| M4 P4 不退步 | M4 E2E 重複 5 次；單元 REV-046「M4」；`review-pr12-r2` 單元 |

- **修正前的反例結果**（最終版測試檔放在 `d9b4a54`＝`43ceff9`＋測試支援上執行）：單元 22 失敗／4 通過；E2E 15 失敗／9 通過。修正前通過的都是回歸覆蓋：單元 4 項（同一批中的同名列、非權限錯誤、同一位學生重複出現、M4 不變）；E2E 9 項（REV-044 換成 B、REV-047 兩項、REV-048 文字儲存格、REV-049 的 5 項）。
- **Resolution Status**：FIXED，待複驗。

## REV-050｜同一個學號對應到多位不同的學生（負責人方案 A）

- **Root Cause**：`planRosterImport` 與 `rosterBatchFreezer` 以 `Map` 建立「學號 → 學生」，同一個學號有多位擁有者時後面的覆蓋前面的（依讀取順序挑最後一位）：可能把列當成某一位學生、或在擁有者之一就是這一列時照常送出。
- **Fix**：`ownersByNumber` 以「學號 → 學生 ID 的集合」建立（同一位學生重複出現不算）。計畫、預覽、手動新增：多位擁有者＝錯誤 `NUMBER_AMBIGUOUS`（列出學生 ID），沒有 duplicates、沒有 items；每批送出前的重新查詢：多位擁有者（不論順序、包括其中一位就是這一列）＝衝突 `NUMBER_AMBIGUOUS`。不挑第一位或最後一位、不建立第三位、不合併。
- **Regression Test**：單元「REV-050」3 項（兩種順序、名冊與空間查詢不同的學生、同 id 重複不算、送出前兩種順序）；E2E「REV-050」3 項（預覽、預覽後才出現、手動新增）。
- **Test Result**：修正前單元 2/3 失敗（同 id 重複那一項通過）；E2E 3/3 失敗。修正後全部通過；重複 5 次 15/15。
- **Remaining Risk**：**RESIDUAL RISK — OWNER ACCEPTED**：兩個班（或兩個分頁）在預先檢查之後、同時寫入同一個學號，仍可能產生重複（Rules 無法跨文件檢查，D-62）。發生後，之後的預覽、手動新增與每批送出都會以 `NUMBER_AMBIGUOUS` 擋下，不會再擴大；修正資料需要管理者處理（目前沒有介面）。
- **Resolution Status**：FIXED（偵測與擋下）；競態本身 OWNER ACCEPTED。

---

## MEASURE-30（重新實測；原 MEASURE-30 保留）

Emulator 實測，30 人、8 批（D-40 每批 4 人）。讀取依計費方式（單份 1；查詢回傳 N 份計 N、0 份計 1）。修正前＝同一份測試在 `43ceff9` 上執行（每批讀取用舊的簽章、`stopOnFailure: false`）。Rules 上限＝每批 9＋每人 2（Rules 未改變）。Spark 估算＝每日讀 50,000、寫 20,000，只算匯入（讀取以用戶端＋Rules 上限計）。

| 情境 | 版本 | 預覽 | 每批（其中學號查詢／同名查詢） | 交易內 | 完成後重讀 | 用戶端合計 | Rules 上限 | 寫入 | 每日可匯入（人） |
|---|---|---|---|---|---|---|---|---|---|
| 有學號、空班 | 修正前 | 3 | 129（8／—） | 16 | 61 | 209 | 132 | 100 | 4,380 |
| 有學號、空班 | 修正後 | 3 | 129（8／0） | 16 | 61 | 209 | 132 | 100 | 4,380 |
| 沒有學號、空班 | 修正前 | 2 | 121（0／—） | 16 | 61 | 200 | 132 | 100 | 4,500 |
| 沒有學號、空班 | 修正後 | 2 | 129（0／8） | 16 | 61 | 208 | 132 | 100 | 4,410 |
| 沒有學號、班上已有 30 人 | 修正前 | 61 | 360（0／—） | 16 | 121 | 558 | 132 | 100 | 2,160 |
| 沒有學號、班上已有 30 人 | 修正後 | 61 | 368（0／8） | 16 | 121 | 566 | 132 | 100 | 2,130 |

- 修正後每批多一次同名查詢（沒有學號的列）：每次 30 人匯入多 8 次讀取。寫入不變（100 份：學生 30、在籍 30、收據 8、事件 8、稽核 8、修訂 8、名冊版本 8）。
- 有沒有學號的列時，每批讀本班**全部**在籍（含停用、結束）：班上停用或調整座號的紀錄越多，每批讀取越多（量測情境沒有停用的在籍）。
- 原始輸出：證據檔 `PR15-r1-test-output.txt`（`MEASURE-30-BEFORE`、`MEASURE-30-R1`、`MEASURE-30`）。

## 介面截圖

`docs/screenshots/m5-r1/`：四種尺寸（手機 390×844、平板 820×1180、桌面 1440×900、課堂 1024×768）× 6 個畫面（Excel 數字學號警告、學號屬於多位學生、依序停止、結束這次匯入的確認、已結束、名冊已變更）。全部頁面沒有水平溢出（確認視窗為視窗截圖）。鍵盤：E2E「鍵盤操作」以 Tab／空白鍵勾選、Enter 匯入；確認視窗沿用 M3 的 `confirmDialog`（Escape＝取消、焦點回到原按鈕）。

## 已知限制與資料影響

- 沒有資料遷移；沒有改變已寫入的資料格式。結束的匯入不刪除任何資料（只把未送出的批次標為已結束，存在記憶體中）。
- 姓名的同名比對是完全相同的字串（見 REV-045）。
- Excel 樣本是程式產生的 OOXML；真正的 Excel 檔只經人工檢視。
- 學號重複的跨班競態：OWNER ACCEPTED（見 REV-050）。
- 本文件的 Resolution Status 是 Claude 的修正狀態，不代表 ChatGPT 複驗結果；沒有任何項目標為 CLOSED。
