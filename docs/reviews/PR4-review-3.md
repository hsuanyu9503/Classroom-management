# PR #4 第 3 輪針對性複驗修正回覆（REV-013-R3）

- **複驗**：ChatGPT 第 3 輪，Reviewed Head `f35b2d697e81a7a7cf360422989393a3ce4aa7dc`，Base `40ff0bb`，Verdict REQUEST CHANGES，Merge Gate BLOCKED
- **已關閉**（不重新開啟）：REV-014、REV-015-R2、REV-016-R2、REV-017、REV-018-R2、REV-019；REV-020、REV-021 已建立 Gate
- **本輪範圍**：只處理 REV-013-R3 的流程、測試、規格與交接紀錄
- **限制遵守**：
  - 未修改 `firestore.rules`、資料模型、畫面；
  - 沒有重構 M2，沒有提前開發 M3～M5；
  - 沒有弱化既有測試；13 種命令與既有受控寫入測試沒有退化。
- **新 Head**：見 PR #4 與本檔所在 commit

## SDK 版本與重試行為（已核對實際原始碼）

- 專案鎖定：`firebase` 13.4.0、`@firebase/firestore` 4.20.0（`package-lock.json`）。
- `TransactionRunner`（`node_modules/@firebase/firestore/dist/common-*.node.mjs`）的行為：
  - **嘗試次數**：`DEFAULT_TRANSACTION_OPTIONS.maxAttempts = 5`。
  - **重試條件**：提交錯誤為 `aborted`、`failed-precondition`、`already-exists`，或 `!isPermanentError(code)`（`cancelled`、`unknown`、`deadline-exceeded`、`resource-exhausted`、`internal`、`unavailable`、`unauthenticated`）時，重新執行整個 callback。
  - **callback 的錯誤**：callback 丟出的錯誤不重試，也不提交。
  - **提交驗證**：`Transaction.commit()` 對讀過但沒有寫的文件附上 `VerifyMutation`（版本前提）一起提交。

**結論**：
- **A 成立**：第一次 callback 的提交可能已在伺服器套用、只是回應遺失（例如 `unavailable`），SDK 會重新執行 callback；這時 `submitCommand` 的呼叫次數仍是 1。
- **B 成立**：callback 內丟出 `VERSION_CONFLICT` 時不會提交，讀到的收據與目標沒有經過伺服器驗證。

## 修正前的結果

```text
## node --test --experimental-test-module-mocks test/unit/review-pr4-r3.test.js（Reviewed Head f35b2d6 的程式）
▶ REV-013-R3 A：SDK 內部重試（先前可能已提交，後續被拒）
  ✖ 第一次 callback 的提交已套用但回應遺失 → SDK 重試時讀取被拒 → 確認讀取也被拒：不得回報未獲允許
  ✔ 同上，但確認讀取可行：相同收據 → 已完成
  ✔ SDK 重試後成功讀到自己的收據：已完成（重送確認），只提交一次
✖ REV-013-R3 A：SDK 內部重試（先前可能已提交，後續被拒）
▶ REV-013-R3 B：callback 提前結案（版本衝突、已建立）
  ✖ 讀收據時不存在 → 讀取期間同一操作由另一請求提交 → 讀到較新版本：不得回報衝突
  ✖ 同上，但另一請求是不同命令（同一 operationId）：MISMATCH
  ✔ 真正未提交的正常版本衝突：仍是衝突（不改成尚未確認）
  ✔ 已結果不明的原操作收到版本衝突、伺服器驗證收據不存在：衝突
  ✖ 已結果不明的原操作：讀收據不存在、讀取期間同一操作被提交、讀到較新版本：已完成（不得回報衝突）
  ✖ 驗證提交本身無法完成（一直 unavailable）：結果尚未確認，不結案
  ✔ bootstrap：principal 已存在（另一個操作建立）→ 已建立：衝突；同一操作 → 已完成
✖ REV-013-R3 B：callback 提前結案（版本衝突、已建立）
▶ REV-013-R3 真正首次未獲允許
  ✔ 讀收據就被拒（從未進入提交）：未獲允許
  ✔ 提交時被 Rules 拒絕（只有一次 callback、錯誤是永久性的）、確認讀取可行且收據不存在：未獲允許
✔ REV-013-R3 真正首次未獲允許
▶ REV-013-R3 C：嘗試紀錄的生命週期契約
  ✖ 有操作執行中時不能清除紀錄
  ✖ 清除紀錄（換帳號）後，舊 operationId 不能再被送出，也不會被當成全新的首次操作
  ✔ 同帳號重新登入（不清除紀錄）：保留提交歷史，舊操作可查詢與重送
✖ REV-013-R3 C：嘗試紀錄的生命週期契約
ℹ tests 15
ℹ pass 8
ℹ fail 7

（反例補充，於 Reviewed Head f35b2d6 的 submit.js 上執行）
  ✖ 驗證後判定衝突、但同一操作另有嘗試在進行中：結果尚未確認（不結案）　〔舊程式直接回衝突〕
  ✔ 結果不明之後被拒、伺服器驗證收據不存在：目前無法存取　〔第 2 輪已正確，作為回歸測試〕

## Emulator 實際時序（f35b2d6 的程式＋只加入 duringTransaction 注入點一行；連跑 3 次）
  ✖ R3-B 主交易中「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突　〔3/3 失敗，實際回傳 'conflict'，但操作已提交〕
  ✔ R3-B 主交易期間另一個不同操作改了目標：正常版本衝突仍正確結案　〔3/3 通過〕

## 無法在 Emulator 重現（只有 mock 證據）
  R3-A：SDK 提交已在伺服器套用但回應遺失、SDK 重新執行 callback。這是網路層時序，Emulator 無法注入。
```

## 修正後的結果

```text
## test/unit/review-pr4-r3.test.js（修正後；mock 層）
▶ REV-013-R3 A：SDK 內部重試（先前可能已提交，後續被拒）
  ✔ 第一次 callback 的提交已套用但回應遺失 → SDK 重試時讀取被拒 → 確認讀取也被拒：不得回報未獲允許
  ✔ 同上，但確認讀取可行：相同收據 → 已完成
  ✔ SDK 重試後成功讀到自己的收據：已完成（重送確認），只提交一次
✔ REV-013-R3 A：SDK 內部重試（先前可能已提交，後續被拒）
▶ REV-013-R3 B：callback 提前結案（版本衝突、已建立）
  ✔ 讀收據時不存在 → 讀取期間同一操作由另一請求提交 → 讀到較新版本：不得回報衝突
  ✔ 同上，但另一請求是不同命令（同一 operationId）：MISMATCH
  ✔ 真正未提交的正常版本衝突：仍是衝突（不改成尚未確認）
  ✔ 已結果不明的原操作收到版本衝突、伺服器驗證收據不存在：衝突
  ✔ 已結果不明的原操作：讀收據不存在、讀取期間同一操作被提交、讀到較新版本：已完成（不得回報衝突）
  ✔ 驗證提交本身無法完成（一直 unavailable）：結果尚未確認，不結案
  ✔ 驗證後判定衝突、但同一操作另有嘗試在進行中：結果尚未確認（不結案）
  ✔ 結果不明之後被拒、伺服器驗證收據不存在：目前無法存取（SPEC §4.3），不回報未獲允許
  ✔ bootstrap：principal 已存在（另一個操作建立）→ 已建立：衝突；同一操作 → 已完成
✔ REV-013-R3 B：callback 提前結案（版本衝突、已建立）
▶ REV-013-R3 真正首次未獲允許
  ✔ 讀收據就被拒（從未進入提交）：未獲允許
  ✔ 提交時被 Rules 拒絕（只有一次 callback、錯誤是永久性的）、確認讀取可行且收據不存在：未獲允許
✔ REV-013-R3 真正首次未獲允許
▶ REV-013-R3 C：嘗試紀錄的生命週期契約
  ✔ 有操作執行中時不能清除紀錄
  ✔ 清除紀錄（換帳號）後，舊 operationId 不能再被送出，也不會被當成全新的首次操作
  ✔ 同帳號重新登入（不清除紀錄）：保留提交歷史，舊操作可查詢與重送
✔ REV-013-R3 C：嘗試紀錄的生命週期契約
ℹ tests 17
ℹ pass 17
ℹ fail 0

## test/data/review-pr4-r2.test.js（修正後；Emulator＋Rules，含 R3-B 時序）
▶ REV-013-R2 被拒後：區分確定未提交與無法確認
  ✔ 撤銷前已由另一個實例提交同一操作 → 撤銷後送出被拒：不得回報未獲允許（無法確認）
  ✔ 確認時「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突
  ✔ 同一操作的另一次嘗試仍在進行中、本次被拒、收據此時不存在：無法確認（不得回報未獲允許）
  ✔ R3-B 主交易中「讀收據」與「讀目標版本」之間，同一操作由另一個請求提交：不得回報衝突（Emulator 實際時序）
  ✔ R3-B 主交易期間另一個**不同**操作改了目標：正常版本衝突仍正確結案（Emulator）
  ✔ bootstrap 並行（同一命令）：兩邊都是已完成，只建立一次
  ✔ bootstrap 並行（同一 operationId、不同輸入）：一個完成，另一個 MISMATCH
  ✔ bootstrap 並行（不同操作）：一個完成，另一個衝突（確定未寫入）
  ✔ 真正的第一次未獲允許：仍是 FORBIDDEN（其他老師、不在白名單）
  ✔ 第一次送出被拒、無其他嘗試、伺服器一致讀取確認收據不存在且版本已改變：衝突
✔ REV-013-R2 被拒後：區分確定未提交與無法確認
ℹ tests 10
ℹ pass 10
ℹ fail 0
✔  Script exited successfully (code 0)
```

## REV-013-R3 — HIGH

### Root Cause

- **A**：嘗試紀錄只算 `submitCommand` 的呼叫次數，沒有反映 SDK 內部的 callback 重試。只要有一次 callback 已經交出寫入，就可能已提交。
- **B**：版本衝突與 `ALREADY_BOOTSTRAPPED` 在 callback 內丟出例外提前結案，讀到的「收據不存在」和「較新的版本」沒有經過伺服器驗證。
- **C**：`resetAttemptRegistry()` 會讓舊 `operationId` 看起來像全新的首次操作，而且可以在操作執行中呼叫。

### Reproduction

- **mock 層**（確定性）：`test/unit/review-pr4-r3.test.js` 模擬 SDK 4.20.0 的 TransactionRunner。在 Reviewed Head 上 17 項中 8 項重現，包括審查者描述的 A、B 反例（上表）。
- **Emulator 實際時序**：B 在 `f35b2d6`（只加入注入點）上連跑 3 次都重現，回傳 `conflict`，但操作已提交。
- **無法在 Emulator 重現**：A 是網路層時序（提交已套用但回應遺失、SDK 重試 callback），只有 mock 證據，**沒有宣稱已在 Emulator 實測**。

### Fix Plan（`web/src/data/submit.js`；沿用 SDK 自動重試）

1. **callback 執行歷程**：callback 產生寫入、交給 SDK 提交時，標記這個 operationId 的 `reachedCommit`。
2. **提前結案改為提交驗證**：版本不符與 `ALREADY_BOOTSTRAPPED` 改為 callback 回傳結果，不丟出例外，由 SDK 提交驗證讀過的收據與目標。
   - 收據在讀取後出現：驗證失敗，SDK 重新執行 callback 而讀到收據（已完成或 MISMATCH）；
   - 驗證成功且沒有其他嘗試在進行中：**衝突**；
   - 有其他嘗試在進行中：**結果尚未確認**；
   - 驗證提交本身無法完成：**結果尚未確認**。
   - 真正未提交的正常版本衝突仍是衝突，沒有一律改成尚未確認。
3. **被拒時的確認**：一致讀取（唯讀交易，提交時驗證）。
   - 相同收據＝已完成；不同收據＝MISMATCH。
   - 「確定未提交」只採用兩種證據：
     - (1) **從未寫入**：從來沒有 callback 走到提交階段，且沒有其他嘗試在進行中；
     - (2) **伺服器驗證收據不存在**，且沒有其他嘗試在進行中。
   - 證據成立：版本已改變＝衝突，未改變＝未獲允許；先前結果不明＝目前無法存取（SPEC §4.3）。
   - 證據不成立：結果尚未確認／目前無法存取。
   - 不以「目前沒有權限」推論先前未寫入。
4. **生命週期**：
   - `resetAttemptRegistry()` 在有操作執行中時拒絕；
   - 清除時，已知的 operationId 轉為**已退役**，之後送出一律回 `ERROR`／`OPERATION_RETIRED`，不送出；
   - M3 Gate 寫在 HANDOFF §4.1。
5. **測試注入點**：新增 `hooks.duringTransaction`（主交易的「讀收據」與「讀目標版本」之間），只由測試傳入。

### 一致性論證

- **「已完成／MISMATCH」**：收據建立後不會改變。讀到收據時，結論在任何時間點都成立。
- **「衝突」（主交易）**：結論來自 SDK 的提交驗證。驗證成功表示提交時收據不存在、版本不符，而且這兩者在同一個原子提交中被驗證。另外要求沒有其他同一操作的嘗試在進行中。依不變條件（operationId 只存在這個分頁），這表示沒有任何尚未結束的提交可能在之後建立這張收據。
- **「衝突／未獲允許」（被拒後）**：結論依據證據 (1) 或 (2)，理由同上。證據 (1) 不需要讀取：沒有任何寫入曾經送往伺服器。
- **假設**（只經人工檢視）：已向 client 回報錯誤而結束的提交 RPC，不會在之後的驗證完成後才被伺服器套用。
- **突變 M2（第 2 輪，一致讀取改回兩次讀取）的限制**：如實保留。在證據 (1) 與 (2) 的規則下，讀取之間的空檔只影響衝突與未獲允許之間的標籤，兩者都是確定未寫入。

### Changed Files

- `web/src/data/submit.js`：嘗試紀錄（`reachedCommit`、退役）、`runCommandTransaction`、`submitCommand`、`confirmAfterDenied`
- `test/unit/review-pr4-r3.test.js`：新增 17 項
- `test/data/review-pr4-r2.test.js`：新增 2 項 R3-B Emulator 時序測試，既有 8 項不變
- `docs/ARCHITECTURE.md` §6.2（A1.8）
- `docs/HANDOFF.md`（§4.1 新增 REV-013-R3 M3 Gate、狀態、測試結果、交接紀錄）

### Regression Test（對應審查的 7 項驗收要求）

| # | 要求 | 測試 |
|---|---|---|
| 1 | SDK 內部重試，先前可能提交，後續被拒 | mock A 3 項（確認讀取被拒＝目前無法存取；確認讀取可行＝已完成；SDK 重試讀到收據＝已完成且只提交一次） |
| 2 | 讀收據與判斷目標版本之間，同一 operationId 提交成功 | mock B（相同命令＝已完成、不同命令＝MISMATCH、結果不明後＝已完成）；Emulator R3-B（實際時序）；第 2 輪「確認期間提交」 |
| 3 | 已結果不明的原操作收到 VERSION_CONFLICT | mock：驗證收據不存在＝衝突；讀取期間收據出現＝已完成；驗證無法完成＝結果尚未確認 |
| 4 | 真正未提交的正常版本衝突仍正確結案 | mock「真正未提交的正常版本衝突」；Emulator「不同操作改了目標」、第 1 輪「兩個分頁同時修改」、「expectedVersion 過期」 |
| 5 | 真正首次未獲允許仍是 FORBIDDEN | mock 2 項（讀收據就被拒；提交時被 Rules 拒絕）；Emulator「其他老師、不在白名單」 |
| 6 | bootstrap 並行不退化 | Emulator 第 2 輪 3 項（同一命令、同一 operationId 不同輸入、不同操作）；mock bootstrap 1 項 |
| 7 | registry 清除與舊操作保留的契約 | mock C 3 項（執行中不能清除；清除後舊操作回 OPERATION_RETIRED 且不送出；同帳號重新登入保留歷史） |

另外：mock「驗證後判定衝突、但同一操作另有嘗試在進行中」＝結果尚未確認；「結果不明之後被拒、收據不存在」＝目前無法存取。

### Test Result

| 項目 | 結果 |
|---|---|
| mock 層反例 | 已通過 17/17 |
| Emulator 時序 | 已通過 10/10，連跑 3 次穩定 |
| 單元測試 | 已通過 151/151 |
| 資料層整合測試 | 已通過 46/46 |
| Rules 測試 | 已通過 308/308 |
| E2E | 已通過 6/6 |
| lint、建置、`check:bundle` | 已通過 |
| A 情境在 Emulator 上 | **未執行**（Emulator 無法注入網路層時序） |
| 正式環境 | **未執行**（Q-09 之後） |

### 突變測試（只經人工檢視）

```text
M0 | R3 走到提交階段時不標記 reachedCommit | 單元失敗 1 | 整合失敗 2 | 被抓到
M1 | R3 版本衝突在 callback 內直接結案（不經提交驗證） | 單元失敗 5 | 整合失敗 1 | 被抓到
M2 | R3 驗證後的衝突不檢查其他嘗試 | 單元失敗 1 | 整合失敗 0 | 被抓到
M3 | R3 確認讀取失敗時不檢查 reachedCommit | 單元失敗 1 | 整合失敗 2 | 被抓到
M4 | R3 不檢查已退役的 operationId | 單元失敗 1 | 整合失敗 0 | 被抓到
M5 | R3 執行中仍可清除紀錄 | 單元失敗 1 | 整合失敗 0 | 被抓到
M6 | R3 結果不明之後被拒、收據不存在時回未獲允許 | 單元失敗 1 | 整合失敗 1 | 被抓到
M7 | R3 bootstrap 已建立在 callback 內直接結案 | 單元失敗 0 | 整合失敗 0 | 未被抓到
```

**M7 未被抓到**：個人空間不是 `ws_{uid}` 時直接結案，不經驗證。principal 的 `homeWorkspaceId` 建立後不會改變，而本操作只會建立 home 為 `ws_{uid}` 的 principal，所以這個分支的 principal 不可能是本操作建立的，也不會因競爭而改變結論。直接結案在這個分支同樣正確；保留驗證只是為了一致，不為了數字補測試。

### Remaining Risk

- 判定依賴兩項：「operationId 只存在產生它的分頁記憶體中」的不變條件，以及上述「已結束的提交 RPC 不會延遲套用」的假設。
- A 情境只有 mock 證據。
- 正式環境的交易競爭行為須另外驗證（Q-09）。

### Resolution Status

已修正，待 REV-013 針對性最終複驗。
