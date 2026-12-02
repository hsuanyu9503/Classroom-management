# PR #12 第 1 輪 L3 獨立深度審查：逐項修正回覆

- Reviewed Head：`fd3774f3f45845a1e2c3f4c57ceafbd4316d155d`（Base `d0af597`，CI Merge `47f7e7e`，CI run 46690447101）
- 審查結論：REQUEST CHANGES；Merge Gate BLOCKED
- 修正分支：`claude/m4-classes`。依審查的修正順序分三組，每組都先提交反例（在修正前的程式上失敗），再提交修正：

| Commit | 內容 |
|---|---|
| `6cd8931` | 第一組反例：單元 `test/unit/review-pr12-r1.test.js`（8 項失敗）、E2E `test/e2e/review-pr12-r1.spec.js`（7/7 失敗）；測試注入 `afterRead`、`readHoldReached` |
| `b98f458` | 第一組修正：REV-033、REV-034、REV-035（＋REV-039、REV-040 部分） |
| `7a1cb9e` | 第二組反例：E2E `test/e2e/review-pr12-r1b.spec.js`（REV-036、037、038 失敗；REV-041 的 3 項生命週期覆蓋在修正前已通過）；測試注入 `runKept` |
| `73917b5` | 第二組修正：REV-036、REV-037、REV-038（＋REV-042 部分） |
| `c6ce896` | 第三組：E2E `test/e2e/review-pr12-r1c.spec.js`（3/3 在 `6cd8931` 失敗）、REV-040、REV-042 修正與文件 |
| （本文件所在 commit） | 逐項回覆、四種尺寸截圖更新 |

**負責人決策**（2026-12-02）：D-53（同一頁草稿，接受）、D-54（0 節仍是上課日，選項 A）、D-55（國定假日內建清單＋差異預覽）、D-56（D42-Q7 列為 W1-B／W1-C Gate）。記錄在 HANDOFF §3.1、D-42 決策文件 §12。

**修正限制的遵守**：未修改或放寬 `firestore.rules`；未修改 M2 核心（`submit.js`、`operation.js`、`sequence.js`、`timetable.js`、`template.js`）；M3 的 isolate／cleanup／held／epoch／signOutIntent 生命週期未改動（只新增 `origin()`、`isOrigin()`、`admit()`、`sequenceStatus` 的一個狀態）；D-42 資料路徑不變；未開始 M5、W1-B、W1-C；只用虛構資料與 Emulator。

---

## REV-033｜非同步操作跨帳號建立命令（阻擋）

- **Root Cause**：頁面的送出入口在 `await`（其他月份的日曆讀取、國定假日確認前的讀取、確認視窗）之後才以 `actor()`／`W()` 讀取**當下**的帳號與空間組命令；`startOperation`／`startSequence` 也不核對命令來自哪一個工作階段。舊帳號的讀取在換帳號後回來時，就以新帳號的身分送出舊帳號的表單內容。
- **Fix**：
  - `session.origin()` 回傳按下當時的 `{ uid, email, epoch, workspaceId, isAdmin }`；`isOrigin(o)` 核對同一個帳號、同一次登入（epoch）、同一個空間且可送出。
  - `startOperation(kind, label, cmd, { origin })`／`startSequence(kind, label, steps, { origin, ... })` **必須**帶來源，並核對每個命令的 `principalId`、`workspaceId` 與來源相同（`admit()`：`no-origin`／`not-ready`／`stale`／`offline`／`invalid`）。
  - `pages.js` 每個入口（表單、列表按鈕、確認視窗、跨月讀取、國定假日預覽與確認、M1 的撤銷、停用、重新加入）在按下時取得來源，命令一律以來源組成、內容在按下時固定；`await` 與確認視窗返回後先 `alive(o)`；來源失效的讀取失敗不呼叫 `permissionChanged`／`reportQuota`（`readFailed`）；讀取以來源的 epoch 取得 Firestore 實例（`readAs`）。
- **Regression Test**：單元 `review-pr12-r1.test.js`「REV-033：來源工作階段」7 項（A→B 換帳號、命令以 B 組成但來源是 A、同帳號重新登入的新工作階段、序列、命令不屬於來源、沒有來源、有效來源）；E2E `review-pr12-r1.spec.js`「跨月份的日曆」「國定假日：準備（讀取）中換成 B」（A 的讀取已回應、結果延後到 B 已 READY 之後才交給畫面）。
- **Test Result**：修正前單元 6/7 失敗（有效來源那一項通過）；E2E 2/2 失敗（跨月日曆：submit +1；國定假日：submit +12，B 的空間被寫入）。修正後全部通過，I/O 次數不變、A 與 B 的空間都沒有寫入、沒有結果元件、沒有「權限已變更」。
- **Remaining Risk**：來源核對在網頁端；Rules 仍以 `owner(w)` 拒絕寫入他人空間（不變）。
- **Resolution Status**：FIXED，待複驗。

## REV-034｜草稿跨班級、日期及學期沿用（阻擋）

- **Root Cause**：`samePage` 以 `key.split(':').slice(0, 3)` 判斷，路由的 JSON 含冒號而被截斷，不同日期、班級、學期都被當成同一頁；草稿也沒有對應的業務目標與資料版本。
- **Fix**（D-53）：頁面身分（`name|epoch|workspaceId|完整路由 JSON`）與重建版本分開（`ui/drafts.js samePageIdentity`）；每個表單標示 `data-target`（班級、學期、日期、月份、學年度…）與 `data-version`（資料版本簽章）；`draftDecision`：目標不同＝不沿用；同目標同版本＝沿用；資料讀完之前填的（`pending`）＝沿用；同目標但版本改變＝不沿用並在表單上顯示 `draft-dropped` 說明。日曆單日送出時以伺服器現況比對，那一天已有不同設定先確認差異。快取鍵加上空間 ID。
- **Regression Test**：E2E `review-pr12-r1.spec.js` 三項（調課不同日期、班級設定不同班級、課表不同學期；各含尚未讀過與已讀過兩種）；單元 `review-pr12-r1.test.js`「REV-034」6 項（含版本改變＝drop、路由含冒號）；既有的「日曆還在讀取時填的內容與焦點，讀完後仍在」保留（D-5 正向）。
- **Test Result**：修正前 E2E 3/3 失敗（`12/08 的草稿`、`乙班改名草稿`、`115-2 的草稿` 出現在其他目標）。修正後全部通過。
- **Remaining Risk**：版本改變的 drop 路徑目前只會在「同一頁、表單仍在、資料版本變了」時發生，以單元測試覆蓋判斷；畫面上的觸發情境較少。
- **Resolution Status**：FIXED，待複驗。

## REV-035｜國定假日匯入覆蓋既有例外日（阻擋）

- **Root Cause**：預覽只以「目前月份」的例外日判斷，其他月份的既有設定被當成不存在；確認時才讀最新版本並直接組出覆蓋命令。
- **Fix**（D-55）：預覽時以來源工作階段讀取清單中每一天的伺服器資料，標示 `new`／`same`（停用、略過）／`removed`（預設勾、重新加入）／`different`（預設不勾、顯示目前設定）；勾選 `different` 時確認視窗逐日列出差異，取消＝不送出；命令以**預覽時讀到的版本**凍結，確認時不重新讀取，之後被其他裝置修改＝該天衝突。預覽屬於其他工作階段時不顯示、不能確認。
- **Regression Test**：E2E `review-pr12-r1.spec.js`「其他月份的既有補課日」「預覽後其他裝置改了某一天」「相同設定略過、先前撤回的重新加入」「勾選已有不同設定：先確認差異」。
- **Test Result**：修正前 2/2 失敗（沒有差異標示）；修正後 4/4 通過：既有補課日 version 7 不變；預覽後被改的那一天 `conflict`、label 與 version 不變；相同設定沒有送出；確認覆蓋後 version 7→8。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待複驗。

## REV-036｜序列 P4

- **Root Cause**：序列卡片把 `unknown_forbidden` 當成一般的「尚未確認」，只提供續傳與重送；不一致與錯誤用同一個字；完成的步驟沒有版本與收據；寫入結果與重新讀取沒有分開。
- **Fix**：`ui/sequence-card.js` 改為純函式 `sequenceModel` ＋ DOM。`unknown_forbidden`（且尚未以同一個帳號恢復）＝只有「重新登入」（`session.reauth()`：保留原操作與提交歷史）；恢復後「查詢並續傳」以原 `operationId` 查詢，並保留「重新登入」；不一致、錯誤、衝突各自說明，不一致時沒有關閉與重試；完成的步驟顯示「（版本 N）」與「收據：operationId」；「寫入結果」與「畫面資料：已重新讀取／正在重新讀取／無法重新讀取」分開（`pages.rereadState()`，一般操作的結果元件也用）。`sequenceStatus` 新增 `UNKNOWN_FORBIDDEN`（優先於一般的尚未確認）。已完成、衝突、不一致的步驟不重送（M2 `sequence.js` 不變）。
- **Regression Test**：E2E `review-pr12-r1b.spec.js`「白名單撤銷 → 續傳的查詢被拒 → 只有重新登入；同帳號重新登入後以原操作編號查詢」；單元 `review-pr12-r1.test.js`「REV-036」5 項。
- **Test Result**：修正前 E2E 失敗（完成的步驟沒有版本）；修正後通過：submit 次數不變、query 增加、該格 version 1、收據 committed、顯示「已重新讀取最新內容」。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待複驗。

## REV-037｜路由與重新整理復原標記

- **Root Cause**：只在 pending 改變時才 `replaceState`；換頁產生的新歷史項目沒有標記，上一頁／下一頁回到的舊項目保留過時的標記。
- **Fix**：每次畫面更新都比對**目前歷史項目**的 `history.state.cmPendingAtUnload` 與實際狀態，不同就同步；仍只有一個布林值（D-50）。
- **Regression Test**：E2E `review-pr12-r1b.spec.js`「結果尚未確認 → 換頁 → 重新整理：仍提示；上一頁、下一頁、更早的項目同步為 false；標記只有布林值」。
- **Test Result**：修正前失敗（換頁後 `history.state` 為 null）；修正後通過。
- **Remaining Risk**：沒有造訪過的更早歷史項目在被造訪之前不會同步；造訪時（hashchange → 畫面更新）會先同步。
- **Resolution Status**：FIXED，待複驗。

## REV-038｜零節次與既有課表

- **Root Cause**：畫面把 0 節稱為「不上課」，與 D-42 的判斷（0 節仍是上課日）不一致；週末的欄只在有節數時顯示，節數改成 0 後既有的週末格子從課表消失。
- **Fix**（D-54 選項 A）：選項改稱「0 節」；週末有既有格子時仍顯示該欄並標示「超過當天節數」；今天的課與調課頁在 0 節的日子說明「這天的節數設定是 0 節（仍算上課日）」。`resolveDay` 不變。
- **Regression Test**：E2E `review-pr12-r1b.spec.js`「0 節」；單元 `test/unit/calendar.test.js`「0 節（D-54）」3 項（`resolveDay`、`nextSchoolDay`、封存＋超過）。
- **Test Result**：修正前 E2E 失敗（「不上課」）；修正後通過；單元 22/22。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待複驗。

## REV-039｜國定假日清單

- **Root Cause**：清單由開發者整理、沒有核對紀錄，且漏列 2027-02-04（除夕前一日）。
- **Fix**：`holidays.js` 改為每個學年度一份，含 `verified`、`checkedAt`、`sources`，每一天標示類別（法定節日／補假／調整放假；學校自訂行事曆不列入）；**`verified: false` 的學年度不提供批次匯入**（畫面說明只能逐日加入）；依審查引用補上 2027-02-04。仍須老師預覽確認（REV-035）。
- **未完成**：**逐日核對沒有完成**。開發環境無法連到 `www.dgpa.gov.tw` 與 `law.moj.gov.tw`（DNS 失敗，2026-12-02），因此 115 學年度維持 `verified: false`，正式建置**不提供**批次匯入。E2E 以測試建置的虛構核對紀錄（`__cmTest.useVerifiedHolidays`）測試預覽與差異；正式建置沒有這個注入點。
- **Regression Test**：E2E `review-pr12-r1.spec.js`「尚未核對的學年度不能批次加入」。
- **Test Result**：通過。
- **Remaining Risk**：清單內容（含補假與調整放假）**尚未核對**；需要負責人核對或開放官方網站的連線後由開發者核對。
- **Resolution Status**：PARTIALLY FIXED（機制完成；資料核對待負責人）。

## REV-040｜操作控制及 M1 規格

- **Root Cause**：列表內的按鈕直接呼叫 `startOperation`，被擋下時沒有說明；離線與登出中沒有統一在工作階段層擋下；M1 少了加入日期。
- **Fix**：所有入口經 `begin()` → `sendOp`／`sendSeq` → `started()`，在按下的地方顯示同樣的說明（尚未處理的送出、準備中、離線、帳號確認中或登出中、內容不屬於目前帳號）；`admit()` 擋下離線與登出中；「準備中」期間不能開始另一個送出。M1 加入「加入日期」欄（台灣時間的日期）。平台管理者保護（D-38）與自己空間的教師功能（D-39）不變。
- **Regression Test**：單元 `review-pr12-r1.test.js`「REV-040」2 項（離線、登出中）；E2E `review-pr12-r1c.spec.js`「列表內的按鈕也說明原因、不送出」「M1 加入日期」。
- **Test Result**：修正前單元 2/2、E2E 2/2 失敗；修正後通過。
- **Remaining Risk**：無。
- **Resolution Status**：FIXED，待複驗。

## REV-041｜序列 E2E

| 要求 | 測試（`review-pr12-r1b.spec.js` 等） | 修正前 |
|---|---|---|
| 1. 多格序列回應遺失後同帳號重新登入查詢原收據 | 「被動登出 → 同帳號登入 → 查詢原收據；沒有重送」；「白名單撤銷 → 重新登入」 | 前者通過（行為已正確，補覆蓋） |
| 2. 進行中的序列遇到被動登出或換帳號 | 「序列送出中換帳號：之後的步驟不送出；新帳號沒有任何寫入」 | 通過（補覆蓋） |
| 3. 舊序列不得向新 Firestore 實例 I/O | 「換帳號：保存的舊序列參照不能做 I/O」（`runKept`） | 通過（補覆蓋） |
| 4. UNKNOWN_FORBIDDEN 的重新登入與原操作保留 | 「白名單撤銷 → 只有重新登入；同帳號重新登入後以原操作編號查詢」 | 失敗（REV-036） |
| 5. 國定假日準備中及跨月讀取中換帳號 | `review-pr12-r1.spec.js` REV-033 兩項 | 失敗 |
| 6. 草稿跨班級、學期、日期的隔離 | `review-pr12-r1.spec.js` REV-034 三項 | 失敗 |
| 7. 同時驗證 DOM、I/O 計數、伺服器版本與收據 | 上述各項都核對 `ioCount`、Admin SDK 讀到的 version 與 `operationReceipts` | — |

- **Resolution Status**：FIXED，待複驗。既有測試全部保留；序列的狀態檢查沒有以 mock 取代 Emulator E2E。

## REV-042｜非阻擋建議

- HANDOFF 過時的 60/60 已更正為 66/66（並註明原因）。
- `ui.opPhase`：換帳號時清除；已移除的操作不再累積。
- 科目預設值：自動帶入的科目在換班時跟著換，老師手動修改後不覆蓋（E2E `review-pr12-r1c.spec.js`；修正前失敗）。
- D42-Q7：依 D-56 列為 W1-B／W1-C 強制 Gate（HANDOFF §4.1 REV-043），不提前實作。
- 學期重疊：維持 D-42 已確認的網頁端檢查，沒有新增 Rules 架構。
- **Resolution Status**：DONE。

---

## 測試結果（修正後，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 結果 |
|---|---|
| `npm run test:unit` | 273/273 通過（新增 `review-pr12-r1.test.js` 20 項、`calendar.test.js` 3 項） |
| `npm run test:rules` | 362/362 通過（Rules 未修改） |
| `npm run test:data` | 53/53 通過 |
| `npm run test:e2e` | 104/104 通過（新增 r1 10 項、r1b 6 項、r1c 3 項） |
| lint、build、check:bundle、build:e2e、check:bundle:e2e、check:safety | 通過 |
| 四種尺寸截圖 | `docs/screenshots/m4/` 40 張（新增：國定假日未核對、差異預覽、序列無法存取時的重新登入） |
| 鍵盤 | 結果元件的「重新登入」「重新讀取」可用 Tab 到達，焦點外框可見 |
| 115 學年度國定假日清單核對 | **未執行**（官方網站無法連線） |

完整原始輸出與修正前反例的輸出見第 2 輪證據包（`PR12-r2-test-output.txt`）。
