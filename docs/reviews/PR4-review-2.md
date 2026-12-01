# PR #4 第 2 輪複驗修正回覆

- **複驗**：ChatGPT 第 2 輪，Reviewed Head `66ddc9e1c84cc8bcb7b97c229ec89f6e79c83259`，Base `40ff0bb`，Verdict REQUEST CHANGES，Merge Gate BLOCKED
- **已關閉**（不重新開啟）：REV-014、REV-017、REV-019；REV-020、REV-021 已建立 Gate
- **本輪範圍**：只處理 REV-013-R2、REV-015-R2、REV-016-R2、REV-018-R2
- **限制遵守**：
  - 未修改 `firestore.rules`、資料模型、業務需求、畫面；
  - 沒有重新設計 M2；
  - 沒有刪除或弱化既有回歸測試；
  - 13 種命令與既有受控寫入測試沒有退化。
- **新 Head**：見 PR #4 與本檔所在 commit
- **測試結果分類**：已通過／未執行／只經人工檢視

## 修正前的結果

- 單元反例：在 `66ddc9e` 的程式上直接執行。
- Emulator 時序反例：在 `66ddc9e` 的 worktree 上，只在 `confirmAfterDenied` 的「讀收據」與「讀目標版本」之間加一行 `hooks.duringConfirm` 呼叫，作為重現時序的注入點，不改邏輯。

✖＝反例成功（問題存在）。

```text
## test/unit/review-pr4-r2.test.js（Reviewed Head 66ddc9e 的程式）
▶ REV-015-R2 planSlotEdits 與非普通物件的契約
  ✖ 不能替換整份 command、修改 operationId 或格子
  ✖ 不能調整格子順序、新增或刪除 step
  ✔ Timestamp（不可變的值物件）：保留原物件並凍結，比較結果不變
  ✖ 不支援的類別物件（Date、Map、Set、一般類別）：拒絕，不宣稱已隔離
  ✔ deepFreeze 仍可凍結任何物件（凍結不等於隔離）
✖ REV-015-R2 planSlotEdits 與非普通物件的契約
▶ REV-016-R2 sequence.run 先建立執行鎖
  ✖ freeze 同步重入 run：同一個 promise，I/O 不重複
  ✖ submit 同步重入 run：同一個 promise，submit 只執行一次
  ✖ query 同步重入 run：同一個 promise，query 只執行一次
  ✔ 同步連續呼叫 run：同一個 promise
✖ REV-016-R2 sequence.run 先建立執行鎖
▶ REV-018-R2 query 丟出例外時不得視為確認不存在
  ✖ query 同步丟出 code not-found：不自動重送
  ✖ query reject code not-found：不自動重送
  ✔ query 丟出例外之後，使用者明確要求仍可重送同一操作
  ✔ 只有 query 正常回傳的伺服器確認不存在才自動重送
✖ REV-018-R2 query 丟出例外時不得視為確認不存在
ℹ tests 13
ℹ pass 5
ℹ fail 8

## test/data/review-pr4-r2.test.js（Emulator；66ddc9e 的程式＋只加入 duringConfirm 注入點一行）
▶ REV-013-R2 被拒後：區分確定未提交與無法確認
  ✖ 撤銷前已由另一個實例提交同一操作 → 撤銷後送出被拒：不得回報未獲允許（無法確認）
  ✖ 確認時「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突
  ✖ 同一操作的另一次嘗試仍在進行中、本次被拒、收據此時不存在：無法確認（不得回報未獲允許）　〔突變測試後補上，於 66ddc9e＋注入點上執行〕
  ✔ bootstrap 並行（同一命令）：兩邊都是已完成，只建立一次
  ✔ bootstrap 並行（同一 operationId、不同輸入）：一個完成，另一個 MISMATCH
  ✔ bootstrap 並行（不同操作）：一個完成，另一個衝突（確定未寫入）
  ✔ 真正的第一次未獲允許：仍是 FORBIDDEN（其他老師、不在白名單）
  ✔ 第一次送出被拒、無其他嘗試、伺服器一致讀取確認收據不存在且版本已改變：衝突
✖ REV-013-R2 被拒後：區分確定未提交與無法確認
ℹ tests 8
ℹ pass 5
ℹ fail 3

修正前兩個關鍵反例的實際回傳值（assert.notEqual 的 actual）：
  撤銷前已提交 → 撤銷後送出：'forbidden'（操作其實已提交）
  確認期間提交：'conflict'（操作其實在確認期間被提交）
```

## 修正後的結果

```text
## test/unit/review-pr4-r2.test.js（修正後）
▶ REV-015-R2 planSlotEdits 與非普通物件的契約
  ✔ 不能替換整份 command、修改 operationId 或格子
  ✔ 不能調整格子順序、新增或刪除 step
  ✔ Timestamp（不可變的值物件）：保留原物件並凍結，比較結果不變
  ✔ 不支援的類別物件（Date、Map、Set、一般類別）：拒絕，不宣稱已隔離
  ✔ deepFreeze 仍可凍結任何物件（凍結不等於隔離）
✔ REV-015-R2 planSlotEdits 與非普通物件的契約
▶ REV-016-R2 sequence.run 先建立執行鎖
  ✔ freeze 同步重入 run：同一個 promise，I/O 不重複
  ✔ submit 同步重入 run：同一個 promise，submit 只執行一次
  ✔ query 同步重入 run：同一個 promise，query 只執行一次
  ✔ 同步連續呼叫 run：同一個 promise
✔ REV-016-R2 sequence.run 先建立執行鎖
▶ REV-018-R2 query 丟出例外時不得視為確認不存在
  ✔ query 同步丟出 code not-found：不自動重送
  ✔ query reject code not-found：不自動重送
  ✔ query 丟出例外之後，使用者明確要求仍可重送同一操作
  ✔ 只有 query 正常回傳的伺服器確認不存在才自動重送
✔ REV-018-R2 query 丟出例外時不得視為確認不存在
ℹ tests 13
ℹ pass 13
ℹ fail 0

## test/data/review-pr4-r2.test.js（修正後；Emulator＋Rules）
▶ REV-013-R2 被拒後：區分確定未提交與無法確認
  ✔ 撤銷前已由另一個實例提交同一操作 → 撤銷後送出被拒：不得回報未獲允許（無法確認）
  ✔ 確認時「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突
  ✔ 同一操作的另一次嘗試仍在進行中、本次被拒、收據此時不存在：無法確認（不得回報未獲允許）
  ✔ bootstrap 並行（同一命令）：兩邊都是已完成，只建立一次
  ✔ bootstrap 並行（同一 operationId、不同輸入）：一個完成，另一個 MISMATCH
  ✔ bootstrap 並行（不同操作）：一個完成，另一個衝突（確定未寫入）
  ✔ 真正的第一次未獲允許：仍是 FORBIDDEN（其他老師、不在白名單）
  ✔ 第一次送出被拒、無其他嘗試、伺服器一致讀取確認收據不存在且版本已改變：衝突
✔ REV-013-R2 被拒後：區分確定未提交與無法確認
ℹ tests 8
ℹ pass 8
ℹ fail 0
✔  Script exited successfully (code 0)
```

## 逐條回覆

### REV-013-R2 — HIGH — 區分確定未提交與無法確認

- **Root Cause**：
  - 第 1 輪以「收據讀取被拒」推論先前未寫入，但權限可能在提交與查詢之間變更；
  - 「確認收據不存在」與「讀目標版本」是兩次獨立讀取，中間的空檔可能有同一操作被提交。
- **Reproduction**（Emulator，見上表）：
  1. 撤銷前已由另一個實例提交同一操作，撤銷後送出被拒：回 `forbidden`，但操作其實已提交；
  2. 確認期間（兩次讀取之間）同一操作被另一個請求提交：回 `conflict`，但操作其實已提交；
  3. 同一操作的另一次嘗試仍在進行中，本次被拒：回 `forbidden`，之後那次嘗試提交成功。
- **Fix Plan**：
  1. **確定未提交的依據改為「這個 operationId 只有這一次嘗試、而這次被拒」**，不再用「目前沒有權限」。被拒的交易不寫入任何文件，所以這個推論成立。`submit.js` 以模組內的嘗試紀錄（`attempts`：已開始次數、進行中次數）判斷。前提是 `operationId` 由命令工廠在這個分頁產生，只存在這個分頁的記憶體中（SPEC §4.3 第 5 點），因此同一 operationId 的所有嘗試都經過這個模組。不變條件寫在 ARCHITECTURE §6.2；登出時由 M3 呼叫 `resetAttemptRegistry()`。
  2. **一致讀取**：`consistentLookup` 在同一個唯讀交易中讀收據與目標版本（bootstrap 先讀 principal）。
  3. 判定：

     | 一致讀取結果 | 唯一嘗試且先前沒有結果不明 | 其他情況 |
     |---|---|---|
     | 相同收據 | 已完成 | 已完成 |
     | 不同收據 | MISMATCH | MISMATCH |
     | 收據不存在、版本已改變 | 衝突 | 結果尚未確認（結果不明之後：目前無法存取） |
     | 收據不存在、版本未改變 | 未獲允許 | 同上 |
     | 確認讀取被拒 | 未獲允許 | 目前無法存取 |
     | 確認讀取因其他原因失敗 | 結果尚未確認 | 結果尚未確認 |

  4. 結果不明之後的重送被拒也做這個確認：讀得到相同收據就回已完成（第 1 輪是直接回目前無法存取）。
- **Changed Files**：`web/src/data/submit.js`
- **Regression Test**：`test/data/review-pr4-r2.test.js`，8 項：
  - 撤銷前提交、確認期間提交、另一次嘗試進行中；
  - bootstrap 並行 3 種（同一命令、同一 operationId 不同輸入、不同操作）；
  - 真正的第一次未獲允許（其他老師、不在白名單）；
  - 唯一嘗試、版本已改變時回衝突。
  - 第 1 輪的 REV-013 測試全部保留並通過。
- **Test Result**：已通過（連跑 3 次穩定）
- **Remaining Risk**：
  - 判定依賴上述不變條件。若日後讓凍結操作跨分頁或持久化，必須重新設計。
  - 突變 M2（把一致讀取改回兩次獨立讀取）未被測試抓到。理由：在不變條件下，「唯一嘗試」時沒有其他請求能用同一 operationId 提交，兩次讀取之間的空檔不影響「是否已提交」的判斷，只影響衝突與未獲允許之間的標籤，而兩者都是「確定未寫入」。「其他嘗試」時一律回無法確認，不看版本。一致讀取保留為第二道防線，保證這兩個值來自同一時間點；不宣稱它被測試涵蓋。
  - 正式環境的交易競爭行為須另外驗證（Q-09）。
- **Resolution Status**：已修正，待複驗

### REV-015-R2 — MEDIUM — planSlotEdits 可修改；非普通物件的契約

- **Root Cause**：`planSlotEdits` 只凍結命令，陣列與 step 物件可變；`deepCopy` 對所有非普通物件都保留原物件，卻宣稱已隔離。
- **Reproduction**：替換 command、修改 key、調整順序、push／splice／length 都成功；Date、Map、Set、一般類別沒有被拒絕（上表）。
- **Fix Plan**：
  - `planSlotEdits` 回傳整份 `immutableCopy`；
  - 明定 `deepCopy` 的支援型別：基本型別、普通物件（prototype 為 `Object.prototype` 或 `null`）、陣列、`TS` 佔位符、Timestamp（以介面判斷；不可變的值型別，保留原物件並凍結）；
  - 其他物件（Date、Map、Set、一般類別）丟出 TypeError；
  - `isPlainObject` 改為檢查 prototype。
- **Changed Files**：`web/src/data/timetable.js`、`web/src/data/values.js`
- **Regression Test**：`test/unit/review-pr4-r2.test.js` REV-015-R2，5 項
- **Test Result**：已通過
- **Remaining Risk**：Timestamp 是以介面（seconds、nanoseconds、toMillis、isEqual）判斷的，相同介面的物件都會被當成 Timestamp。資料層只會從 Firestore 收到 Timestamp。
- **Resolution Status**：已修正，待複驗

### REV-016-R2 — MEDIUM — sequence.run 在指定 running 前同步執行 runAll

- **Root Cause**：`running = runAll(opts)` 在 `runAll` 的同步部分執行完之後才指定，freeze、submit 或 query 同步重入時會再啟動一次。
- **Reproduction**：重入次數 2、拿到不同的 promise（上表，與審查者的反例相同）。
- **Fix Plan**：沿用 operation.js 的做法，先建立 `running`，再於下一個 microtask 執行 `runAll`。
- **Changed Files**：`web/src/data/sequence.js`
- **Regression Test**：`test/unit/review-pr4-r2.test.js` REV-016-R2，4 項：freeze、submit、query 同步重入，以及同步連續呼叫
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

### REV-018-R2 — MEDIUM — query rejection 保留 not-found 導致自動重送

- **Root Cause**：`safely()` 把 query 的例外轉成狀態時保留了原錯誤碼；錯誤碼若是 `not-found`，就被當成伺服器確認不存在。
- **Reproduction**：query 丟出或 reject `code: 'not-found'` 時，送出次數變成 2（上表，與審查者的反例相同）。
- **Fix Plan**：
  - sequence 的 `safeQuery`：query 丟出例外時，一律記為 `code: 'query-failed'`，原錯誤碼放在 `cause`；
  - 只有 query 正常回傳的 `not-found` 才自動重送；
  - `run({ resendUnconfirmed: true })` 仍可明確重送同一操作；
  - operation.js 的 query 例外也改為 `query-failed`（operation 本來就不自動重送，只是統一語意）。
- **Changed Files**：`web/src/data/sequence.js`、`web/src/data/operation.js`
- **Regression Test**：`test/unit/review-pr4-r2.test.js` REV-018-R2，4 項
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

## 突變測試（修正後的程式，逐一移除一條防線，跑 lint、單元、資料層整合）

第一次執行：

```text
M0 | R2 收據不存在時不檢查是否唯一嘗試 | lint 通過 | 單元失敗 0 | 整合失敗 0 | 未被抓到
M1 | R2 確認讀取被拒時不檢查是否唯一嘗試 | lint 通過 | 單元失敗 0 | 整合失敗 1 | 被抓到
M2 | R2 收據與版本改成兩次獨立讀取（不在同一交易） | lint 通過 | 單元失敗 0 | 整合失敗 0 | 未被抓到
M3 | R2 planSlotEdits 不做 immutableCopy | lint 失敗 | 單元失敗 2 | 整合失敗 0 | 被抓到
M4 | R2 deepCopy 不拒絕不支援的物件 | lint 失敗 | 單元失敗 1 | 整合失敗 0 | 被抓到
M5 | R2 sequence.run 不先建立執行鎖 | lint 通過 | 單元失敗 3 | 整合失敗 0 | 被抓到
M6 | R2 query 丟出例外時保留原錯誤碼 | lint 通過 | 單元失敗 2 | 整合失敗 0 | 被抓到
M7 | R2 isPlainObject 不檢查 prototype | lint 通過 | 單元失敗 1 | 整合失敗 0 | 被抓到
```

- **M0**：既有的時序測試中，本確認的交易因競爭被中止、由 SDK 重試，重試時讀到另一個請求的收據，所以碰不到這個分支。補上確定性測試「同一操作的另一次嘗試仍在進行中、本次被拒、收據此時不存在」後重跑：

  ```text
M0 | R2 收據不存在時不檢查是否唯一嘗試 | 整合失敗 1
  ```

  這個測試在 Reviewed Head（＋注入點）上也失敗，已加入修正前的結果。
- **M2**：見 REV-013-R2 的 Remaining Risk。

**結果**：8 條中 7 條被抓到；M2 依上述理由保留為第二道防線（只經人工檢視：以腳本逐條套用，未納入 CI）。

## 測試原始輸出

見 `docs/reviews/PR4-test-output.txt`：單元 134、資料層整合 44、Rules 308，0 失敗。
