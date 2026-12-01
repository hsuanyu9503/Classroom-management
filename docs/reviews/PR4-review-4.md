# PR #4 第 4 輪修正回覆（REV-013-R4）

- **審查**：ChatGPT 第 4 輪，Reviewed Head `60b5e243ecc5b9a027fde15c4175b07c015da937`，Base `40ff0bb`，Verdict REQUEST CHANGES
- **已接受**：REV-013-R3 A、B、C 均 PASS；A 情境的 mock 證據與第 3 輪 M7 的理由也已接受
- **本輪範圍**：只修改 `submit.js` 的「確定未提交」判定，加上對應的反例與一致性論證
- **未改動**：沒有改 Rules、資料模型、畫面，也沒有提前做 M3～M5

## REV-013-R4（HIGH）

### Root Cause

- **反例一**：`inFlight === 1` 只代表檢查當下沒有其他進行中的呼叫，不能證明驗證期間沒有其他嘗試開始並完成。
- **反例二**：版本仍允許時，第 3 輪以「收據當下不存在」加上「已結束的 RPC 不會延遲套用」的假設結案；這個假設沒有充分證據。

### Reproduction（修正前，Reviewed Head `60b5e24`）

**mock**：`test/unit/review-pr4-r3.test.js` 的 `REV-013-R4` describe。
- 假 SDK 新增 `server.afterVerify` 注入點：提交驗證成功之後、回傳結果之前。
- 新增 commitPlan `'delayed'`：提交回 `unavailable`、伺服器端尚未套用，之後以 `applyDelayed()` 在版本前提仍成立時才套用。
- 結果：7 項中 5 項重現，另 2 項是回歸防護（本來就應通過）。

```text
    not ok 1 - 反例一：A 提交被拒 → 一致確認驗證完成（收據不存在、版本 1）→ 回傳前 B 送出相同命令並完成 → A 收到較早的驗證結果：不得回報未獲允許
      expected: 'forbidden'
      actual: 'forbidden'
    not ok 2 - 反例一（變形）：A 送出前就被拒（從未進入提交），驗證後 B 完成：也不得回報未獲允許
      expected: 'forbidden'
      actual: 'forbidden'
    not ok 3 - 反例二：第一次提交回 unavailable（伺服器未定）→ SDK 重試被拒 → 確認時收據不存在、版本仍允許 → 不得回報未獲允許（延遲套用後確實寫入）
      expected: 'forbidden'
      actual: 'forbidden'
    not ok 4 - 反例二（跨呼叫）：前一次呼叫的提交結果不明（unavailable、伺服器未定），之後未標 afterUnknown 重送被拒：不得回報未獲允許
      expected: 'forbidden'
      actual: 'forbidden'
    ok 5 - 先前提交結果不明，但目標版本已不允許該命令：仍是正常衝突（延遲套用也不可能成功）
    not ok 6 - 衝突路徑：提交驗證成功之後、回傳之前，同一 operationId 的另一次嘗試開始並完成：不結案為衝突
      expected: 'conflict'
      actual: 'conflict'
    ok 7 - 沒有任何可能的寫入、沒有其他嘗試：真正首次未獲允許與正常衝突不受影響
not ok 1 - REV-013-R4：確定未提交的證據不能只看當下的 inFlight
# tests 7
# pass 2
# fail 5
```

**Emulator**（反例一的實際時序）：
- 在 `60b5e24` 上只加入 `hooks.afterConfirmRead` 注入點一行，不改邏輯；
- 連跑 3 次，3 次都重現，回 `forbidden`，但操作已由 B 完成。

```text
    not ok 1 - R4 反例一：被拒後一致確認驗證完成（收據不存在、版本 1），判定之前同一操作由另一個請求完成：不得回報未獲允許（Emulator 實際時序）
        Expected "actual" to be strictly unequal to:
      expected: 'forbidden'
      actual: 'forbidden'
not ok 1 - REV-013-R2 被拒後：區分確定未提交與無法確認
# pass 0
# fail 1
      actual: 'forbidden' # pass 0 # fail 1  (run 2)
      actual: 'forbidden' # pass 0 # fail 1  (run 3)
```

**反例二**：只有 mock 證據，Emulator 無法注入「延遲套用」，**未執行**。

### Fix Plan（只改 `web/src/data/submit.js`）

1. **嘗試代數**：`alone()` 的條件是判定當下 `inFlight === 1`，**而且**本次開始之後 `started` 沒有改變。
   - 用在三處：被拒後的確認判定、確認讀取失敗、主交易的衝突／已建立判定。
2. **`mayHaveWritten`**：記錄已結束的提交是否可能已寫入。以下情況會設定：
   - 提交成功（`committed` 或 `replay`）；
   - callback 走到提交之後又被 SDK 重新執行，表示那次提交回了可重試的錯誤，結果不明；
   - 呼叫結束時，最後一次提交回的不是 `permission-denied`。

   只有 Rules 明確拒絕（`permission-denied`）保證那次提交未寫入。
3. **被拒後的判定**：
   - 相同收據＝已完成；不同收據＝MISMATCH；
   - 不是 `alone()`＝結果尚未確認；
   - `afterUnknown`＝目前無法存取（與第 2 輪相同）；
   - 收據不存在、版本已不允許＝衝突；
   - 收據不存在、版本仍允許：`mayHaveWritten` 為 true＝目前無法存取，否則＝未獲允許。
4. **確認讀取失敗**（沒有伺服器證據）：維持第 3 輪的條件「從未有 callback 走到提交」，另外要求 `alone()`。
   - 不改為「每次提交都被明確拒絕」，因為那會讓 R1 的既有測試從「結果尚未確認」變成「未獲允許」。不放寬，也不修改既有測試。
5. **測試注入點**：`hooks.afterConfirmRead`（確認交易驗證完成之後、判定之前）。只由測試傳入，`check:bundle` 確認正式建置不含它。

### 一致性論證

在 `alone()` 的前提下，同一 operationId 的每次嘗試都已結束，或就是本次，而且都早於本次開始：

- **已結束的嘗試**在 `inFlight` 遞減之前，已把結果記進 `mayHaveWritten`。記錄發生在 `runCommandTransaction` 之內，早於 `submitCommand` 的 `finally`。
- **反例一**：B 在 A 開始之後才開始，`started` 改變，`alone()` 為 false，結果尚未確認。即使沒有嘗試代數，B 的成功提交也會設定 `mayHaveWritten`，兩層各自擋下。
- **反例二**：callback 走到提交之後又被重新執行，`mayHaveWritten` 為 true；版本仍允許，所以是目前無法存取。這裡**不再依賴**「已結束的 RPC 不會延遲套用」的假設。
- **衝突仍可結案**：
  - SDK 交易對讀過再寫入的文件附上版本前提，已核對 4.20.0 原始碼：`Transaction.set` 使用 `precondition(key)`，也就是讀取時的 `updateTime`；讀取時不存在則為 `exists: false`。
  - 這個命令的每次提交都要求「目標仍是讀到的 `expectedVersion` 那個版本」。
  - 一致讀取看到收據不存在、版本已不同，表示目標已經改變、而且這個命令的提交沒有在改變之前套用（收據與目標同時寫入）。之後任何先前的提交到達時，前提都不成立。
  - 所以「正常版本衝突」不受影響，沒有一律改成結果尚未確認。
- **真正首次未獲允許仍可結案**：
  - 從未進入提交：沒有任何寫入送出。
  - 唯一一次提交被 Rules 拒絕：`permission-denied` 是伺服器評估 Rules 後拒絕整個提交，不會套用。
- **仍依賴的事實**（只經人工檢視）：交易寫入帶版本前提；Rules 拒絕的提交不套用；operationId 只存在產生它的分頁（第 2 輪起的不變條件）。

### Changed Files

| 檔案 | 變更 |
|---|---|
| `web/src/data/submit.js` | 嘗試代數、`mayHaveWritten`、`alone()`、判定順序、`afterConfirmRead` 注入點；主交易 callback 內容抽成 `transactionBody`，邏輯不變 |
| `test/unit/review-pr4-r3.test.js` | 假 SDK 加入 `afterVerify` 與 `'delayed'`；新增 R4 7 項；既有 17 項不變 |
| `test/data/review-pr4-r2.test.js` | 新增 R4 反例一的 Emulator 時序 1 項 |
| `docs/ARCHITECTURE.md` | §6.2，版本 A1.9 |
| `docs/HANDOFF.md` | 狀態、M2 測試表、M3 Gate 補充未完成序列、交接紀錄 |
| `docs/reviews/PR4-test-output.txt` | 重新產生 |

### Regression Test

**新增**：
- 反例一、反例一（變形：送出前就被拒）；
- 反例二、反例二（跨呼叫、未傳 `afterUnknown`）；
- 先前提交結果不明但版本已不允許＝衝突（`applyDelayed` 確認延遲套用也不成功）；
- 衝突路徑驗證後另一次嘗試完成＝不結案；
- 真正首次未獲允許與正常衝突不受影響；
- Emulator 反例一。

**保留**：
- 真正首次未獲允許：mock 2 項、Emulator 1 項；
- 正常版本衝突：mock、Emulator；
- 已提交後回應遺失；
- SDK 內部重試（R3 A 3 項）；
- 13 種命令；
- bootstrap 並行（Emulator 3 項）；
- registry 生命週期（R3 C 3 項）；
- R1、R2 的全部反例。

### 修正後的結果

```text
    ok 1 - 反例一：A 提交被拒 → 一致確認驗證完成（收據不存在、版本 1）→ 回傳前 B 送出相同命令並完成 → A 收到較早的驗證結果：不得回報未獲允許
    ok 2 - 反例一（變形）：A 送出前就被拒（從未進入提交），驗證後 B 完成：也不得回報未獲允許
    ok 3 - 反例二：第一次提交回 unavailable（伺服器未定）→ SDK 重試被拒 → 確認時收據不存在、版本仍允許 → 不得回報未獲允許（延遲套用後確實寫入）
    ok 4 - 反例二（跨呼叫）：前一次呼叫的提交結果不明（unavailable、伺服器未定），之後未標 afterUnknown 重送被拒：不得回報未獲允許
    ok 5 - 先前提交結果不明，但目標版本已不允許該命令：仍是正常衝突（延遲套用也不可能成功）
    ok 6 - 衝突路徑：提交驗證成功之後、回傳之前，同一 operationId 的另一次嘗試開始並完成：不結案為衝突
    ok 7 - 沒有任何可能的寫入、沒有其他嘗試：真正首次未獲允許與正常衝突不受影響
# tests 7
# pass 7
# fail 0
```

### Test Result

| 項目 | 結果 |
|---|---|
| 單元測試 | 已通過 158/158 |
| 資料層整合測試（Emulator） | 已通過 47/47，連跑 3 次穩定 |
| Rules 測試 | 已通過 308/308（Rules 未修改） |
| E2E | 已通過 6/6 |
| lint、建置、`check:bundle`、安全檢查 | 已通過 |
| 原始輸出 | `docs/reviews/PR4-test-output.txt` |
| 反例二在 Emulator 上 | **未執行**（無法注入延遲套用） |
| 正式環境 | **未執行**（Q-09 之後） |

### 突變測試（手動腳本，只經人工檢視）

```text
M1 alone() 去掉嘗試代數（回到只看當下 inFlight）：抓到（單元 fail 1、資料層 fail 0）
M2 SDK 重新執行 callback 時不記錄先前提交結果不明：抓到（單元 fail 1、資料層 fail 0）
M3 呼叫結束時最後一次提交非明確拒絕也不記錄：存活（單元 fail 0、資料層 fail 0）
M4 驗證收據不存在、版本允許時不看 mayHaveWritten：抓到（單元 fail 2、資料層 fail 0）
M5 衝突路徑改回只看 inFlight：抓到（單元 fail 1、資料層 fail 0）
M6 確認驗證後的判定改在驗證之前（alone 檢查移到注入點前）：存活（單元 fail 0、資料層 fail 0）
M7 成功提交不記錄 mayHaveWritten：存活（單元 fail 0、資料層 fail 0）
```

存活的 3 條都是多一層的防護，沒有為了數字補測試：
- **M3**：只在「單一次提交以非 `permission-denied` 的不可重試錯誤結束」時才有差別。可重試的錯誤會讓 callback 再執行，已由 M2 涵蓋的那一處記錄。
- **M6**：把 `alone()` 移到注入點之前。驗證之後才開始、而且已完成的嘗試，它的結果已記進 `mayHaveWritten`，判定結果相同；嘗試代數是第二層。
- **M7**：成功的提交一定留下收據，一致讀取與查詢都會讀到；`mayHaveWritten` 只是多一層。

### Remaining Risk

- 反例二只有 mock 證據。
- 「交易寫入帶版本前提」與「Rules 拒絕的提交不套用」是依 SDK 原始碼與 Firestore 文件的人工判斷，沒有在正式環境實測（Q-09）。
- 判定比第 3 輪保守：曾有結果不明的提交、又被撤銷權限時，會顯示「目前無法存取」而不是「未獲允許」，需要使用者之後以原 operationId 查詢。

### Resolution Status

已修正，待 REV-013 針對性最終複驗。
