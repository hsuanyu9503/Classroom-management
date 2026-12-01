# PR #4 獨立審查（第 1 輪）修正回覆

- **審查**：ChatGPT 獨立深度審查，Reviewed Head `84a5f9cadc57dcdcf0dc032c86e20c3b50a7eb74`，Base `40ff0bb`，Verdict REQUEST CHANGES，Merge Gate BLOCKED
- **風險等級**：L3
- **新 Head**：見 PR #4 與本檔所在 commit
- **修正順序**：依審查要求 A（REV-013、014、019）→ B（REV-015、016）→ C（REV-017、018）
- **限制遵守**：
  - 未修改 `firestore.rules`、資料模型、畫面；
  - 保留命令工廠、template、收據比對、operation、sequence 的模組架構；
  - 13 種命令與既有受控寫入測試沒有退化（`npm run test:data` 36/36、`npm run test:rules` 308/308）。
- **測試結果分類**：已通過／未執行／只經人工檢視

## 修正前的結果（反例在 Reviewed Head 的程式上執行）

新增兩個反例檔：`test/unit/review-pr4.test.js`、`test/data/review-pr4.test.js`。在 `84a5f9c` 的資料層與 Rules 上執行；為了能執行，只新增了測試檔，沒有改資料層。✖＝反例成功（問題存在）。部分 ✔ 是預期本來就正確的回歸案例。

```text
## node --test test/unit/review-pr4.test.js（Reviewed Head 84a5f9c 的程式）
▶ REV-015 匯入計畫、命令與序列狀態必須真正不可變
  ✖ 確認後不能修改計畫中的座號、姓名、ID、operationId、批次順序
  ✖ rosterSteps 的 metadata（operationId、items）不能修改
  ✖ 修改計畫後，送出的命令仍是原本確認的內容
  ✖ deepFreeze 也凍結已凍結父物件內的子物件
  ✖ 命令與呼叫者的輸入隔離：不凍結、不共用呼叫者的物件
  ✖ 序列的 getState 快照不能修改，也不影響內部狀態
  ✖ 操作的 getState 快照（含收據）不能修改
  ✖ 輸入邊界：batchSize 必須是 1–4 的整數；最新版本必須是 0 以上的整數
✖ REV-015 匯入計畫、命令與序列狀態必須真正不可變
▶ REV-016 operation：先取得執行鎖再通知；例外不中斷狀態
  ✖ subscribe callback 同步重入 send：只送出一次
  ✖ subscribe callback 同步重入 query：只查詢一次
  ✖ listener 丟出例外：送出照常完成，其他 listener 照常收到通知
  ✖ submit 同步丟出或 Promise rejection：成為結果尚未確認，不中斷
  ✖ query 同步丟出：仍是尚未確認
  ✖ MISMATCH 不重試，但原操作必須保留：不能直接清除或開始新操作
✖ REV-016 operation：先取得執行鎖再通知；例外不中斷狀態
▶ REV-017 sequence：凍結前讀取失敗形成可用的部分完成結果
  ✖ 第 2 批凍結前權限不足：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行
  ✖ 第 2 批凍結前斷線：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行
  ✖ 第 2 批凍結前額度不足：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行
  ✖ submit／query 本身 rejection：run 不丟出例外，該步成為結果尚未確認
✖ REV-017 sequence：凍結前讀取失敗形成可用的部分完成結果
▶ REV-018 sequence：查詢失敗不等於收據不存在
  ✖ 查詢被拒（UNKNOWN_FORBIDDEN）：不自動重送，保留目前無法存取
  ✖ 查詢失敗（斷線）：不自動重送，保留結果尚未確認
  ✔ 伺服器確認收據不存在：以同一命令自動重送
  ✔ 查到不同收據：MISMATCH，不重送
  ✔ 使用者明確要求重新送出同一操作：查詢失敗時也以同一命令重送
✖ REV-018 sequence：查詢失敗不等於收據不存在
ℹ tests 23
ℹ pass 3
ℹ fail 20

## test/data/review-pr4.test.js（Emulator；Reviewed Head 84a5f9c 的程式與 Rules）
▶ REV-013 第一次送出被拒後，必須先查詢原 operationId 的收據
  ✖ 同一 operationId、同一命令並行提交：兩邊都是已完成，只修改一次
  ✖ 同一 operationId、不同 intent 並行提交：一個完成，另一個 MISMATCH（不是衝突）
  ✖ 同一 operationId、不同目標並行提交：一個完成，另一個 MISMATCH
  ✖ 被拒後的確認查詢失敗：不得當成收據不存在 → 結果尚未確認（測試改為確定性後，舊程式連跑 3 次皆失敗）
✖ REV-013 第一次送出被拒後，必須先查詢原 operationId 的收據
▶ REV-014 關鍵讀取不得使用本機快取
  ✔ 離線時查詢收據：不得以快取的「不存在」回報查不到 → 結果尚未確認（unavailable）
  ✖ 離線時讀最新名冊：不得回傳快取的名冊（座號檢查依據）
  ✖ 跨分頁修改：讀最新名冊看得到另一個分頁剛新增的學生與新版本
  ✔ 權限撤銷後讀最新名冊：被拒，不回傳快取
✖ REV-014 關鍵讀取不得使用本機快取
▶ REV-019 queryReceipt 的 workspace.bootstrap（D-37 例外：先讀 principal）
  ✖ 提交前斷線 → 查詢：伺服器確認尚未建立（not-found），不讀無權限的收據路徑
  ✔ 提交後回應遺失 → 查詢：已完成
  ✔ 另一個 bootstrap 操作已建立空間 → 查詢本操作：查不到；重送：衝突
  ✖ 白名單撤銷後 → 查詢：伺服器確認尚未建立；重送：目前無法存取
✖ REV-019 queryReceipt 的 workspace.bootstrap（D-37 例外：先讀 principal）
▶ REV-017 名冊匯入：第 N 批凍結前讀取被拒
  ✖ 第 2 批凍結前帳號被撤銷：run 不丟出例外；第 1 批保留完成；第 2 批尚未送出；不查詢收據
✖ REV-017 名冊匯入：第 N 批凍結前讀取被拒
ℹ tests 13
ℹ pass 4
ℹ fail 9
```

## 修正後的結果

```text
## node --test test/unit/review-pr4.test.js（修正後）
▶ REV-015 匯入計畫、命令與序列狀態必須真正不可變
  ✔ 確認後不能修改計畫中的座號、姓名、ID、operationId、批次順序
  ✔ rosterSteps 的 metadata（operationId、items）不能修改
  ✔ 修改計畫後，送出的命令仍是原本確認的內容
  ✔ deepFreeze 也凍結已凍結父物件內的子物件
  ✔ 命令與呼叫者的輸入隔離：不凍結、不共用呼叫者的物件
  ✔ 序列的 getState 快照不能修改，也不影響內部狀態
  ✔ 操作的 getState 快照（含收據）不能修改
  ✔ 輸入邊界：batchSize 必須是 1–4 的整數；最新版本必須是 0 以上的整數
✔ REV-015 匯入計畫、命令與序列狀態必須真正不可變
▶ REV-016 operation：先取得執行鎖再通知；例外不中斷狀態
  ✔ subscribe callback 同步重入 send：只送出一次
  ✔ subscribe callback 同步重入 query：只查詢一次
  ✔ listener 丟出例外：送出照常完成，其他 listener 照常收到通知
  ✔ submit 同步丟出或 Promise rejection：成為結果尚未確認，不中斷
  ✔ query 同步丟出：仍是尚未確認
  ✔ MISMATCH 不重試，但原操作必須保留：不能直接清除或開始新操作
✔ REV-016 operation：先取得執行鎖再通知；例外不中斷狀態
▶ REV-017 sequence：凍結前讀取失敗形成可用的部分完成結果
  ✔ 第 2 批凍結前權限不足：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行
  ✔ 第 2 批凍結前斷線：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行
  ✔ 第 2 批凍結前額度不足：run 不丟出例外，第 1 批保留完成、第 2 批尚未送出、第 3 批不執行
  ✔ submit／query 本身 rejection：run 不丟出例外，該步成為結果尚未確認
✔ REV-017 sequence：凍結前讀取失敗形成可用的部分完成結果
▶ REV-018 sequence：查詢失敗不等於收據不存在
  ✔ 查詢被拒（UNKNOWN_FORBIDDEN）：不自動重送，保留目前無法存取
  ✔ 查詢失敗（斷線）：不自動重送，保留結果尚未確認
  ✔ 伺服器確認收據不存在：以同一命令自動重送
  ✔ 查到不同收據：MISMATCH，不重送
  ✔ 使用者明確要求重新送出同一操作：查詢失敗時也以同一命令重送
✔ REV-018 sequence：查詢失敗不等於收據不存在
ℹ tests 23
ℹ pass 23
ℹ fail 0

## test/data/review-pr4.test.js（修正後；Emulator＋Rules）
▶ REV-013 第一次送出被拒後，必須先查詢原 operationId 的收據
  ✔ 同一 operationId、同一命令並行提交：兩邊都是已完成，只修改一次
  ✔ 同一 operationId、不同 intent 並行提交：一個完成，另一個 MISMATCH（不是衝突）
  ✔ 同一 operationId、不同目標並行提交：一個完成，另一個 MISMATCH
  ✔ 被拒後的確認查詢失敗：不得當成收據不存在 → 結果尚未確認
✔ REV-013 第一次送出被拒後，必須先查詢原 operationId 的收據
▶ REV-014 關鍵讀取不得使用本機快取
  ✔ 離線時查詢收據：不得以快取的「不存在」回報查不到 → 結果尚未確認（unavailable）
  ✔ 離線時讀最新名冊：不得回傳快取的名冊（座號檢查依據）
  ✔ 跨分頁修改：讀最新名冊看得到另一個分頁剛新增的學生與新版本
  ✔ 權限撤銷後讀最新名冊：被拒，不回傳快取
✔ REV-014 關鍵讀取不得使用本機快取
▶ REV-019 queryReceipt 的 workspace.bootstrap（D-37 例外：先讀 principal）
  ✔ 提交前斷線 → 查詢：伺服器確認尚未建立（not-found），不讀無權限的收據路徑
  ✔ 提交後回應遺失 → 查詢：已完成
  ✔ 另一個 bootstrap 操作已建立空間 → 查詢本操作：查不到；重送：衝突
  ✔ 白名單撤銷後 → 查詢：伺服器確認尚未建立；重送：目前無法存取
✔ REV-019 queryReceipt 的 workspace.bootstrap（D-37 例外：先讀 principal）
▶ REV-017 名冊匯入：第 N 批凍結前讀取被拒
  ✔ 第 2 批凍結前帳號被撤銷：run 不丟出例外；第 1 批保留完成；第 2 批尚未送出；不查詢收據
✔ REV-017 名冊匯入：第 N 批凍結前讀取被拒
ℹ tests 13
ℹ pass 13
ℹ fail 0
✔  Script exited successfully (code 0)
```

## 逐條回覆

### REV-013 — HIGH — 被拒後未優先查詢原 operationId 的收據

- **Root Cause**：`deniedBecauseOfNewerVersion` 只看目標版本。同一操作的另一次提交先完成、或同一 operationId 用於不同命令時，會被誤判成衝突。
- **Reproduction**：同一命令並行、不同 intent 並行、不同目標並行，在 Reviewed Head 都得到衝突；確認查詢失敗的情況沒有處理（上表）。
- **Fix Plan**：`confirmAfterDenied` 先以原 operationId 向伺服器查收據。
  - 相同收據＝COMPLETED；不同收據＝MISMATCH；
  - 伺服器**確認**不存在，才看版本：版本改變＝CONFLICT，否則＝FORBIDDEN；
  - 收據讀取被拒＝FORBIDDEN（理由：收據只有主人能建立、也只有主人能讀）；
  - 收據讀取因其他原因失敗＝UNKNOWN（`stage: 'confirm'`）；
  - 結果不明之後的重送被拒＝UNKNOWN_FORBIDDEN，不做確認、保留原操作。
- **Changed Files**：`web/src/data/submit.js`（新增 hooks 注入點 `beforeDeniedCheck`，只由測試傳入）
- **Regression Test**：`test/data/review-pr4.test.js` REV-013（4 項）。並行測試由 Emulator 實際競爭產生；確認查詢失敗的測試兩方都帶注入點，結果是確定性的。
- **Test Result**：已通過
- **Remaining Risk**：「收據讀取被拒」維持 FORBIDDEN 的前提，是該帳號此時沒有這個空間的權限。若同一 operationId 在撤銷前一刻由另一次提交完成，會顯示未獲允許。同一操作的並行提交已由 `operation`／`sequence` 的執行鎖避免。正式環境的交易競爭行為須另外驗證（Q-09）。
- **Resolution Status**：已修正，待複驗

### REV-014 — HIGH — 關鍵讀取可能使用本機快取

- **Root Cause**：`queryReceipt`、被拒後確認、`readRoster` 使用 `getDoc`／`getDocs`，有監聽時可能回傳快取。
- **Reproduction**：在 Reviewed Head 上：
  - 有監聽時，離線讀名冊回傳快取；
  - 跨分頁修改後讀到舊版本（上表）。
- **Fix Plan**：
  - 全部改用 `getDocFromServer`／`getDocsFromServer`；
  - `serverSnapshotData` 拒絕 `fromCache` 或 `hasPendingWrites`，丟出 `STALE_READ`，並對應為結果尚未確認；
  - 離線或被拒時丟出例外，不回傳快取，也不當成不存在；
  - `readRoster` 以「先版本、後清單」的順序保證一致性：之後的批次以這個版本為 expectedVersion，版本讀取之後的任何修改都會讓該批衝突；
  - ESLint 禁止資料層匯入 `getDoc`、`getDocs`、`getDocFromCache`、`getDocsFromCache`、`onSnapshot`。
- **Changed Files**：`web/src/data/submit.js`、`web/src/data/reads.js`、`web/src/data/errors.js`、`eslint.config.js`、`package.json`（單元測試加 `--experimental-test-module-mocks`）
- **Regression Test**：
  - `test/data/review-pr4.test.js` REV-014（4 項）：同一 client 快取、跨分頁修改、斷線、恢復、權限撤銷；
  - `test/unit/server-reads.test.js`（6 項，以 module mock 讓伺服器讀取回傳快取或本機待寫入的快照）。
- **Test Result**：已通過
- **Remaining Risk**：伺服器讀取每次都要連線，讀取次數不變；離線時查詢一律為「結果尚未確認」。
- **Resolution Status**：已修正，待複驗

### REV-015 — HIGH — 計畫、命令、序列狀態不是真正不可變

- **Root Cause**：
  - `planRosterImport` 只做淺層 `Object.freeze`；
  - `rosterSteps` 的 metadata 可變；
  - `deepFreeze` 遇到已凍結的父物件就停止；
  - 命令直接凍結呼叫者的物件，並共用同一份；
  - 序列與操作的快照沒有凍結內層。
- **Reproduction**：上表 REV-015，共 8 項（含審查者的反例 1、2、3）。
- **Fix Plan**：
  - `deepFreeze` 一律遞迴（以 WeakSet 避免循環）；
  - 新增 `deepCopy`／`immutableCopy`（Timestamp 等類別物件保留原物件，`TS` 佔位符保留身分）；
  - 命令、計畫、`rosterSteps`、序列步驟、操作與序列的狀態快照都是隔離、深度凍結的副本；
  - 輸入邊界：`batchSize` 為 1–4 的整數、最新名冊版本為 0 以上的整數、`workspaceId`／`classId`／actor／source 必填且合法；
  - expectedVersion 仍依 D-40 在第一次送出前取得，凍結後不變。
- **Changed Files**：`web/src/data/values.js`、`commands.js`、`roster.js`、`sequence.js`、`operation.js`
- **Regression Test**：`test/unit/review-pr4.test.js` REV-015（8 項）
- **Test Result**：已通過
- **Remaining Risk**：既有測試中有 3 處比較物件身分（`op.command === cmd`、`submit` 收到的命令），因為隔離改成比較內容與 operationId（`test/unit/data-flow.test.js`、`test/data/submit.test.js`）。
- **Resolution Status**：已修正，待複驗

### REV-016 — MEDIUM — operation 先通知再建立 inFlight

- **Root Cause**：`set`（通知 listener）在 `inFlight` 指定之前執行，listener 同步重入會再送一次；listener、`submit`、`query` 的例外沒有攔截。
- **Reproduction**：上表 REV-016，共 6 項（含審查者的反例 4）。
- **Fix Plan**：
  - `lock()` 先建立涵蓋到狀態更新的 `inFlight`，再於下一個 microtask 通知與執行 I/O；所有呼叫者拿到同一個 promise，結果都是更新後的狀態；
  - listener 例外各自隔離；`submit`／`query` 同步丟出或 rejection 轉成送出狀態；
  - MISMATCH 不再送出但保留原操作：`needsAttention()`；`createOperationSlot` 遇到 MISMATCH 時不能開始新操作，`clear()` 需要 `acknowledgeMismatch`。
- **修正過程中另外發現**：第二個呼叫者原本拿到的是未套用 `absorb` 的 promise，結果是原始回應而非狀態。已一併修正，由既有測試「送出中再按」抓到。
- **Changed Files**：`web/src/data/operation.js`
- **Regression Test**：`test/unit/review-pr4.test.js` REV-016（6 項）；`test/unit/data-flow.test.js`（2 項調整：等待 submit 被呼叫、比較內容）
- **Test Result**：已通過
- **Remaining Risk**：`submit`／`query` 延後一個 microtask 才呼叫；呼叫端不應依賴同步呼叫。
- **Resolution Status**：已修正，待複驗

### REV-017 — MEDIUM — sequence 的凍結前失敗直接丟出例外

- **Root Cause**：`freeze`（含 `readRoster`）的例外沒有攔截，`run()` 直接 reject，批次停在 pending。
- **Reproduction**：上表 REV-017 單元 4 項、Emulator 1 項（含審查者的反例 5）。
- **Fix Plan**：
  - `run()` 永遠不丟出例外；每一步記錄 `stage`（freeze／submit／query）、`status`、`code`、`quota`；
  - 凍結前失敗＝`not_sent`：沒有命令，不查詢收據；下次執行重新凍結；
  - 凍結時判定衝突（座號被占用）＝conflict；
  - 注入的 `submit`／`query` 丟出例外時轉成狀態；
  - 名冊（`stopOnFailure`）停在第一個未完成的步驟，已完成的批次保留。
- **Changed Files**：`web/src/data/sequence.js`
- **Regression Test**：
  - `test/unit/review-pr4.test.js` REV-017（4 項：第 2 批凍結前權限不足、斷線、額度不足、submit rejection）；
  - `test/data/review-pr4.test.js` REV-017（第 2 批凍結前帳號被撤銷）。
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

### REV-018 — MEDIUM — 查詢失敗與確認不存在混為一談

- **Root Cause**：續傳時查詢只要不是完成或 MISMATCH，就自動重送。
- **Reproduction**：查詢被拒、查詢斷線時自動重送（上表，含審查者的反例 6）。
- **Fix Plan**：
  - 相同收據＝完成；不同收據＝MISMATCH；
  - 伺服器確認不存在（`code: 'not-found'`）＝以同一命令自動重送；
  - 查詢失敗或被拒＝保留結果尚未確認／目前無法存取，不自動重送；
  - 使用者明確要求時，`run({ resendUnconfirmed: true })` 以同一命令重送。
- **Changed Files**：`web/src/data/sequence.js`；`test/unit/data-flow.test.js`：原本依賴舊行為的 1 個測試，改用 `not-found`，保留原測試目的
- **Regression Test**：`test/unit/review-pr4.test.js` REV-018（5 項）
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

### REV-019 — MEDIUM — queryReceipt 未處理 bootstrap 的 D-37 例外

- **Root Cause**：`queryReceipt` 直接讀 `workspaces/ws_{uid}/operationReceipts`；個人空間建立前沒有權限，而且會讓同一個 SDK 實例記住被拒。
- **Reproduction**：提交前斷線後查詢，得到目前無法存取，而不是查不到；白名單撤銷後查詢的情況相同（上表）。
- **Fix Plan**：`lookupReceipt` 對 `workspace.bootstrap` 先向伺服器讀自己的 principal。
  - 不存在，或個人空間不是 `ws_{uid}`：伺服器確認尚未提交（`not-found`），不讀收據路徑；
  - 否則才讀收據。
  - 這個流程同時用於查詢結果與被拒後確認。
- **Changed Files**：`web/src/data/submit.js`
- **Regression Test**：`test/data/review-pr4.test.js` REV-019（4 項）：
  - 提交前斷線 → 查詢 → 同一 client 重送 → 查詢；
  - 提交後回應遺失；
  - 其他 bootstrap 操作；
  - 白名單撤銷。
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

### REV-020 — 後續 Gate（M5）

- **處理**：HANDOFF §4.1 新增 REV-020，涵蓋三點：
  - 所有名冊入口在送出前，以伺服器讀取的名冊檢查既有座號；
  - 重複匯入的辨識策略須經負責人確認，不得依姓名推定學生身分；
  - 每個入口要有 E2E。
- 目前 `planRosterImport` 的「同座號＋同姓名」標記為**暫定**，M5 須依確認的策略修改。
- **Resolution Status**：已建立 Gate

### REV-021 — 後續 Gate（M3）

- **處理**：HANDOFF §4.1 新增 REV-021：
  - 正式建置的負向測試：不含注入模組，也無法開啟注入；
  - 測試建置的正向測試：E2E 能以注入完成 SPEC §5 第 10、15 項；
  - `check:bundle` 目前只證明「沒有被匯入」。
- **Resolution Status**：已建立 Gate

## 突變測試（修正後的程式，逐一移除一條防線，跑單元＋資料層整合測試）

第一次執行：

```text
M0 | REV-013 被拒後不先查收據，直接看版本 | 單元失敗 0 | 整合失敗 3 | 被抓到
M1 | REV-013 確認查詢失敗當成收據不存在 | 單元失敗 0 | 整合失敗 1 | 被抓到
M2 | REV-014 收據確認改用 getDoc（可能是快取） | 單元失敗 0 | 整合失敗 0 | 未被抓到
M3 | REV-014 名冊讀取改用 getDocs（可能是快取） | 單元失敗 0 | 整合失敗 0 | 未被抓到
M4 | REV-019 bootstrap 查詢不先讀 principal | 單元失敗 0 | 整合失敗 2 | 被抓到
M5 | REV-015 deepFreeze 跳過已凍結父物件 | 單元失敗 1 | 整合失敗 0 | 被抓到
M6 | REV-015 命令不複製呼叫者的輸入 | 單元失敗 1 | 整合失敗 0 | 被抓到
M7 | REV-015 匯入計畫只淺層凍結 | 單元失敗 1 | 整合失敗 0 | 被抓到
M8 | REV-015 batchSize 不檢查整數 | 單元失敗 1 | 整合失敗 0 | 被抓到
M9 | REV-016 執行鎖之前就通知 listener | 單元失敗 TIMEOUT | 整合失敗 0 | 被抓到
M10 | REV-016 listener 例外不隔離 | 單元失敗 1 | 整合失敗 0 | 被抓到
M11 | REV-016 MISMATCH 不需明確處理即可清除 | 單元失敗 1 | 整合失敗 0 | 被抓到
M12 | REV-017 凍結前失敗不攔截 | 單元失敗 3 | 整合失敗 1 | 被抓到
M13 | REV-018 查詢失敗也自動重送 | 單元失敗 2 | 整合失敗 0 | 被抓到
M14 | REV-014 名冊不檢查快照是否來自快取 | 單元失敗 0 | 整合失敗 0 | 未被抓到
```

M2、M3、M14 未被抓到，原因分析：
- **M2（收據改用 `getDoc`）**：收據一旦建立就不變，而且記憶體快取離線時不提供已快取的「不存在」，所以結果與伺服器讀取相同。
- **M3（名冊清單改用 `getDocs`）**：名冊版本已由伺服器讀取；離線時版本讀取先失敗，到不了清單讀取。
- **M14（不檢查清單快照）**：伺服器讀取本來就不會回傳快取的快照。

三者都是重複防線，但審查要求明確保證，所以補上兩項：
1. ESLint 禁止資料層匯入可能回傳快取的讀取；
2. `test/unit/server-reads.test.js`：以 module mock 讓伺服器讀取回傳快取或本機待寫入的快照，驗證會被拒絕。

補上後重跑這 3 條：

```text
M2 | REV-014 收據確認改用 getDoc（可能是快取） | lint 失敗 | 單元失敗 1
M3 | REV-014 名冊讀取改用 getDocs（可能是快取） | lint 失敗 | 單元失敗 1
M14 | REV-014 名冊不檢查快照是否來自快取 | lint 通過 | 單元失敗 1
```

**結果**：15/15 被抓到（只經人工檢視：以腳本逐條套用，未納入 CI；lint 與單元測試已納入 CI）。

## 完整測試原始輸出

見 `docs/reviews/PR4-test-output.txt`：單元 121、資料層整合 36、Rules 308，0 失敗。
