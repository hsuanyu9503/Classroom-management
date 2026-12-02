# PR #12 第 2 輪獨立複驗：逐項修正回覆

- Reviewed Head：`521aae46350f21fdccd7c11eec54efe9bf76e454`（Base `d0af597`，CI Merge `4909fd5`，CI run 46781944549）
- 結論：REQUEST CHANGES；Merge Gate BLOCKED。CLOSED：REV-033、034、035、037、038、041；ACCEPTED：REV-042；剩下 REV-036-R2-A／B／C、REV-040-R2。
- 負責人決策（2026-12-02）：
  - REV-039 採方案 A，狀態為 **DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE**（HANDOFF §4.1 DATA-HOL-115），不阻擋 M4 程式合併；
  - D-54 改寫為明文行為「0 節仍是上課日；上課日判斷依 D-42 日曆，節數設定只決定排課節次」，移除選項字母；
  - REV-043 維持為 W1-B／W1-C 的 Gate。

| Commit | 內容 |
|---|---|
| `61ced24` | 反例（修正前失敗）：單元 `test/unit/review-pr12-r2.test.js`、E2E `test/e2e/review-pr12-r2.spec.js` |
| `3546550` | 修正：REV-036-R2-A／B／C、REV-040-R2。依負責人指定，補上更多組合的測試 |
| `42c5239` | 文件：本文件、HANDOFF、ARCHITECTURE §6.4、D-42 決策文件 §12；截圖 |
| （本文件更新所在 commit） | 重複執行發現的兩個測試時序問題（只修正測試） |

**修正前的反例結果**（最終版測試檔放在 `521aae4` 上執行；只另外加上測試建置的 `readFault` `only` 選項）：

- 單元：7 項失敗、8 項通過。通過的是已正確行為的確認：恢復後的動作、只有 MISMATCH、只有 ERROR、未確認＋衝突、實際 I/O、UF＋UNKNOWN 的動作、ERROR＋UNKNOWN、COMPLETED＋CONFLICT。
- E2E：8 項失敗、1 項通過。通過的是離線：修正前離線就已停用，這裡確認送出結束後也不會恢復。
- 修正後：單元 15/15、E2E 9/9。

**修正限制的遵守**：
- 未修改 `firestore.rules`；
- 未修改 M2 `sequence.js`、`submit.js`、`operation.js`；
- 未改 M3 生命週期；
- 未改已接受的來源工作階段與草稿隔離（只把重新讀取的目標比對加在 `pages.js` 的送出入口）；
- 未開始 M5、W1-B、W1-C；
- 未使用真實資料或正式 Firebase。

---

## REV-036-R2-A｜序列 ERROR 的整體狀態

- **Root Cause**：`sequenceStatus` 在 `snap.failed > 0` 時一律回傳 CONFLICT，把 ERROR（以及其他未逐一判斷的失敗）都當成版本衝突。
- **Fix**：`web/src/app/session.js` `sequenceStatus` 依明確的優先順序判定：
  - MISMATCH ＞ UNKNOWN_FORBIDDEN ＞ UNKNOWN（有尚未確認、尚未送出或等待送出的步驟）＞ FORBIDDEN ＞ ERROR ＞ CONFLICT ＞ COMPLETED；
  - 只有全部步驟都是 COMPLETED 才回傳 COMPLETED，不認得的狀態不當成完成；
  - 整體狀態只決定標題與色調，各步驟的真實結果仍逐步顯示。
  - M2 `sequence.js` 未修改。
- **Regression Test**：`review-pr12-r2.test.js`「REV-036-R2-A」3 項，涵蓋：
  - ERROR-only、ERROR＋COMPLETED；
  - 優先順序：ERROR 分別混合 MISMATCH、UNKNOWN_FORBIDDEN、UNKNOWN、FORBIDDEN、CONFLICT，以及 CONFLICT＋COMPLETED、全部 COMPLETED；
  - 實際 `startSequence`：資料層回 `error`／`invalid-argument`。
- **Test Result**：修正前 3/3 失敗（整體為 `conflict`）；修正後通過。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待第 3 輪複驗。

## REV-036-R2-B｜序列混合狀態的復原動作

- **Root Cause**：動作是逐項疊加：「有衝突就加重新讀取」獨立於「尚未恢復的 UNKNOWN_FORBIDDEN 只能重新登入」，因此 UNKNOWN_FORBIDDEN＋CONFLICT 會出現重新讀取。MISMATCH 混合 UNKNOWN 時，說明文字沒有講清楚不一致的步驟不會重送。
- **Fix**：`web/src/ui/sequence-card.js` 以動作矩陣決定（矩陣寫在 `sequenceModel` 的註解與 ARCHITECTURE §6.4）：

| 步驟狀態的組合 | 動作 |
|---|---|
| 送出中 | （無） |
| 有 UNKNOWN_FORBIDDEN，尚未以同一個帳號恢復（不論混合什麼） | 重新登入 |
| 有 UNKNOWN_FORBIDDEN，已恢復 | 查詢並續傳、重新登入（＋重新讀取，有衝突／未獲允許時） |
| 有其他未解決的步驟（含混合 MISMATCH、ERROR、CONFLICT） | 查詢並續傳、重新送出未確認的項目（有 UNKNOWN 時）（＋重新讀取） |
| 沒有未解決的步驟，有 MISMATCH | （沒有重試，也不能關閉；請重新整理頁面）（＋重新讀取） |
| 沒有未解決的步驟，沒有 MISMATCH | 關閉（＋重新讀取） |

  - MISMATCH 混合 UNKNOWN 時，說明「不一致的項目不會重送，也不會自動重試；其他尚未確認的項目仍可查詢並續傳」。
  - MISMATCH 步驟保留原操作編號與錯誤說明。
  - 實際 I/O 仍由 M2 `sequence.js` 決定：已完成、衝突、未獲允許、不一致、錯誤的步驟一律跳過。文件不宣稱 MISMATCH 步驟會被重送。
- **Regression Test**：`review-pr12-r2.test.js`「REV-036-R2-B」共 12 項。
  - 動作矩陣，涵蓋負責人指定的組合：
    - UF＋CONFLICT、UF＋UNKNOWN（重新登入前後）；
    - MISMATCH＋UNKNOWN、ERROR＋UNKNOWN、COMPLETED＋CONFLICT；
    - 另有只有 MISMATCH、ERROR＋CONFLICT。
  - 實際 I/O 兩項：
    - MISMATCH＋UNKNOWN＋ERROR＋CONFLICT＋COMPLETED：續傳只 `query` 未確認的那一步，之後續傳與重送都沒有 I/O；
    - UF＋UNKNOWN＋CONFLICT 跨同一個帳號重新登入：重新登入前沒有 I/O；恢復後以原 `operationId` 查詢兩步，沒有 `submit`，衝突的步驟不重送，凍結的命令不變。
- **Test Result**：修正前 4 項失敗：
  - UF 混合其他狀態仍有重新讀取；
  - MISMATCH＋UNKNOWN 的說明不足；
  - 恢復後 UF＋CONFLICT；
  - 跨重新登入的動作。

  另 8 項通過，屬於已正確行為的確認。修正後全部通過。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待第 3 輪複驗。

## REV-036-R2-C｜重新讀取結果綁定原操作的目標

- **Root Cause**：`pages.rereadState()` 依目前頁面的 `pageDeps`。使用者在送出中切換到其他學期或日期，該頁讀取成功，原操作的結果元件就顯示「已重新讀取最新內容」。
- **Fix**：
  - `web/src/ui/pages.js`：送出時記錄每個操作的目標，包含空間＋完整路由、網址、用到的讀取。目標不含 epoch，同一個帳號重新登入後恢復的操作仍對應原頁面。
  - `rereadState(opId)` 只看原目標：不在原頁面時回傳 `elsewhere`；在原頁面時才回傳讀取中、失敗或已重新讀取。
  - `ui/result-model.js` 與 `ui/sequence-card.js` 在 `elsewhere` 時說明「寫入已確認，目前畫面不是這個操作修改的頁面」，序列卡片並附「回到原頁面」連結。
  - 寫入結果（收據、版本）另外顯示，讀取失敗不改變「寫入已完成」。
  - 讀取中或讀取失敗的頁面（課表、調課、節次與日曆、使用者名單）原本不顯示結果元件，現在會顯示。
  - 快取與頁面依賴架構不變。
- **Regression Test**：`review-pr12-r2.spec.js` 3 項：
  - 115-1 課表送出中切換到 115-2，再由連結回到 115-1；
  - 日期 A 調課送出中切換到日期 B，再回到 A；
  - 原目標讀取失敗、目前頁面讀取成功：核對收據 `committed`、目標文件版本 1、步驟收據顯示；回到原學期時課表讀取失敗，顯示「無法重新讀取」且仍是已完成；重新讀取成功才顯示「已重新讀取」，畫面是新內容。
- **既有測試的修正**：`review-pr12-r1b.spec.js` 有一項在同帳號重新登入後（畫面在首頁）斷言「已重新讀取最新內容」，這正是本項指出的錯誤行為。已改為先確認「不是這個操作修改的頁面」，經「回到原頁面」後才斷言「已重新讀取」。檢查並沒有變少。
- **Test Result**：修正前 3/3 失敗（在其他學期或日期就顯示「已重新讀取最新內容」）；修正後通過。
- **Remaining Risk**：送出時尚未讀完的資料，會在原頁面讀完後才計入；目標的讀取清單是送出當下頁面用到的讀取。
- **Resolution Status**：FIXED，待第 3 輪複驗。

## REV-040-R2｜送出中按鈕真正停用

- **Root Cause**：`submitDisabled()` 只判斷離線，而且只在頁面重建時套用；送出中、準備中、登出中的按鈕仍可按（只靠底層擋下）。
- **Fix**：`web/src/ui/pages.js` `submitBlocked()` 在以下任一情況時停用所有新送出入口：
  - 離線、不在 READY（帳號確認中、轉換中、換帳號）、登出中；
  - 準備中（伺服器讀取或確認視窗）；
  - 有操作正在送出或查詢。

  入口一律標示 `data-submit`。`app.js` 每次畫面更新都呼叫 `pages.syncSubmit(main)` 即時同步，不等頁面重建；準備開始與結束時也觸發畫面更新。
  - 結果尚未確認時入口仍可按，按下後說明原因（第 1 輪已接受的 REV-040 行為）。
  - 一般表單編輯、導覽，以及結果元件的查詢、重新登入、續傳不受影響。
  - 學期的「修改」按鈕只把內容填入表單，不算送出，不停用。
  - 底層 `admit()`、`prepareSlot()`、`begin()` 保留。
- **Regression Test**：`review-pr12-r2.spec.js` 6 項，涵蓋：
  - 延遲單筆送出：其他頁面的送出按鈕停用、編輯與導覽可用、只送出一次、完成後恢復；
  - 延遲多格序列：以程式繞過停用送出表單，仍被入口擋下，I/O 不增加；
  - 國定假日預覽讀取期間；
  - 跨月日曆讀取期間；
  - 登出確認期間：結果元件的查詢仍可用；
  - 離線期間：送出結束也不會恢復，恢復連線後才可用。
- **Test Result**：修正前 5/6 失敗（離線那一項在修正前就已停用，屬於確認）；修正後通過。
- **Remaining Risk**：換帳號期間頁面已換成轉換畫面，沒有送出入口；以 `st.phase !== 'ready'` 涵蓋。
- **Resolution Status**：FIXED，待第 3 輪複驗。

## REV-039｜負責人正式決策（紀錄）

- 2026-12-02 負責人選擇方案 A：官方清單另以獨立資料 PR 核對及啟用，核對前維持 `verified: false`，不阻擋 M4 程式合併。
- 本 PR 的現況：
  - 115 學年度 `verified: false`、`checkedAt: null`、`sources: []`；
  - 正式建置不提供批次匯入，老師逐日加入例外日；
  - 差異預覽、版本凍結與覆蓋保護不變；
  - 測試建置的虛構核對紀錄只供 E2E，不是正式資料。
- 後續資料啟用 Gate：HANDOFF §4.1 **DATA-HOL-115**，列出 8 項要求，最後以獨立 PR 交付並取得負責人核准。
- **Resolution Status**：DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE（不是 CLOSED 或 PASS）。

---

## 測試結果（修正後，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 結果 |
|---|---|
| `npm run test:unit` | 288/288（新增 `review-pr12-r2.test.js` 15 項；既有 273 項保留） |
| `npm run test:rules` | 362/362（Rules 未修改） |
| `npm run test:data` | 53/53 |
| `npm run test:e2e` | 113/113（新增 `review-pr12-r2.spec.js` 9 項；既有 104 項保留，其中一項修正錯誤的斷言，見 R2-C） |
| lint、build、check:bundle、build:e2e、check:bundle:e2e、check:safety | 通過 |

完整原始輸出與修正前的反例輸出見第 3 輪證據包（`PR12-r3-test-output.txt`）。

## 重複執行發現的測試時序問題（只修正測試，產品程式未變）

第 3 輪證據包的第一次完整執行（Head `42c5239`）中，M4 與審查規格重複 3 次，117 項有 2 項失敗：

1. `m4.spec.js`「今天的課與課表一致…」：`todayAt` 輔助函式連續兩次換頁（`#/timetable` → `#/`）可能被合併，首頁沒有重建，標題仍是前一個日期。已改成先確認課表頁出現，再回首頁。
2. `review-pr12-r2.spec.js`「原目標讀取失敗…」：送出結束後 115-2 頁面會重新讀取課表；如果這次讀取在注入「課表讀取失敗」之後才開始，注入的失敗就會被它用掉。已改成先等頁面讀取完畢再注入。

修正後，同一組規格重複 5 次 195/195 通過，完整結果見 `PR12-r3-test-output.txt`。

## 已知限制與剩餘風險

- 115 學年度國定假日清單尚未核對（DATA-HOL-115）；核對前正式建置只能逐日加入假日。
- Google 彈出視窗的實際登入流程、正式 Firebase、正式 OAuth 都沒有自動化測試，留待 Q-09 正式環境演練。
- D-52（跨分頁登出）的剩餘風險不變。
