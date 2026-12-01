# PR #6 第 1 輪獨立深度審查修正回覆（REV-022～032）

- **審查**：ChatGPT 第 1 輪。Reviewed Head `9344ab8d88a68a45cf565b6a18d43aa492014f8c`，Base `83d3196`；Verdict REQUEST CHANGES，Merge Gate BLOCKED
- **新 Head**：見 PR #6 與本檔所在 commit
- **限制遵守**：
  - 沒有修改 Rules，也沒有修改 M2 受控寫入核心（`web/src/data/submit.js`、`operation.js` 未改）；
  - 沒有提前開發 M4、M5；沒有弱化既有測試；只用虛構測資；只連 Emulator。
- **新測試**：
  - `test/unit/review-pr6-r1.test.js`：17 項，工作階段 mock；
  - `test/unit/review-pr6-r1-config.test.js`：5 項；
  - `test/e2e/review-pr6.spec.js`：16 項；
  - `test/e2e/dist-e2e.spec.js`：3 項；
  - `test/e2e/viewports.spec.js`：新畫面截圖 4 項。

## 修正前（Reviewed Head `9344ab8`）

**單元（mock）**：17 項中 12 項失敗。其餘 5 項是本來就該通過的回歸防護：REV-022 #3、REV-024 #3、REV-027 #2／#3、REV-029 #3。

```text
    not ok 1 - A READY → Auth 通知 B → terminate 延遲：公開狀態立即沒有 A 的資料
    not ok 2 - 登出確認視窗等待中收到 B 的 Auth 事件：A 立即被遮蔽，確認視窗的結果不再生效
    ok 3 - 新帳號要等前一個帳號安全清理完成才啟用
    not ok 1 - 被動登出時 submit 尚未完成：公開狀態立即清空；退役與 terminate 都在 submit 結束之後
    not ok 2 - 清理一直無法完成：標示 stuck（提示重新整理），不推論未提交、不強制退役、不啟用新帳號
    not ok 3 - 同帳號重新登入時有進行中的送出：等它結束才保留，之後以同一帳號登入可查詢
    not ok 1 - signOut reject：logout 回 false，不顯示「已登出」，也不能直接登入新帳號
    not ok 2 - signOut 延遲：登出期間保持遮蔽；完成前不能開始登入
    ok 3 - auth 的 null 事件比 signOut 的 promise 先到或晚到：結果都只有一次「已登出」
    not ok 1 - READY → 權限變更 → NOT_ACTIVATED：workspaceId 與 principal 清除；未確認的操作保留
# tests 11
# pass 2
# fail 8
    not ok 1 - 送出被拒（FORBIDDEN／UNKNOWN_FORBIDDEN）：重新確認帳號
# pass 0
# fail 1
# cancelled 0
    not ok 1 - 換帳號後保存的舊操作參照：send／query 都不會進入資料層
    ok 2 - 同帳號重新登入：恢復的操作重新綁定到新的工作階段（使用新的實例）
    ok 3 - 被動結束後（登入頁）：保留的操作不能送出或查詢
# pass 2
# fail 1
# cancelled 0
    not ok 1 - 建立個人空間 FORBIDDEN 後關閉結果：不會停在「正在建立」且沒有任何操作的畫面
    not ok 2 - 離線時不自動送出建立個人空間；恢復連線後才送出
    ok 3 - 結果不明（UNKNOWN）：重新確認帳號也不建立新的 operationId
# pass 1
# fail 2
# cancelled 0
```

**設定與 account（`review-pr6-r1-config.test.js`）**：5/5 失敗。

```text
    not ok 1 - 開發伺服器與 E2E 測試建置（DEV＝false、MODE＝e2e）都必須是 demo-；正式建置不限制
    not ok 2 - E2E 測試建置的規則下，非 demo- 設定被拒絕
    not ok 3 - 測試注入安裝前再次確認：非 demo- 或沒有 Emulator 一律拒絕
not ok 1 - REV-028 測試建置只能用 demo- Emulator
    not ok 1 - readClass 被拒：回傳與不存在相同，另外呼叫 onDenied；不存在時不呼叫
not ok 2 - REV-026 讀取被拒的獨立訊號
    not ok 1 - maskEmail
not ok 3 - REV-032 給下一位使用者的提示不揭露完整 email
```

**E2E**：19 項中 15 項失敗。

做法：在 `9344ab8` 的 worktree 中加入新的 spec、helpers 與測試專用的 `e2e-hooks.js`，`main.js` 只接上測試注入（`signOut`／`terminateDb` 包裝、`attach`），不改任何判定。

注意：一部分失敗是因為新畫面（`transition`、`sign-out-failed`、`after-reload`）在 Reviewed Head 上不存在。以下是確認為實際缺陷的項目：
- #4：確認視窗沒有關閉；
- #7：勾選框仍是勾選；
- #11：沒有切換帳號；
- #15：Reviewed Head 的設定檢查接受非 demo- 設定，只是被另外加入的新防護擋下；
- #2：另一個分頁登出時，這個分頁沒有回到登入頁（原因見下方「另外發現」）。

```text
✘   1 [e2e-build] › test/e2e/review-pr6.spec.js:40:3 › REV-022／REV-031 第 1、2 點：帳號切換與被動登出時立即隔離 › 另一個分頁以
✘   2 [e2e-build] › test/e2e/review-pr6.spec.js:56:3 › REV-022／REV-031 第 1、2 點：帳號切換與被動登出時立即隔離 › 另一個分頁登
✘   3 [e2e-build] › test/e2e/review-pr6.spec.js:69:3 › REV-022／REV-031 第 1、2 點：帳號切換與被動登出時立即隔離 › 送出進行中被
✘   4 [e2e-build] › test/e2e/review-pr6.spec.js:88:3 › REV-022／REV-031 第 1、2 點：帳號切換與被動登出時立即隔離 › 登出確認視窗
✘   5 [e2e-build] › test/e2e/review-pr6.spec.js:107:3 › REV-024／REV-031 第 4 點：登出失敗與延遲 › signOut 失敗：不顯示「已登出」�
✘   6 [e2e-build] › test/e2e/review-pr6.spec.js:123:3 › REV-024／REV-031 第 4 點：登出失敗與延遲 › signOut 延遲：登出期間保持遮蔽�
✓   8 [e2e-build] › test/e2e/review-pr6.spec.js:150:3 › REV-025／REV-031 第 5、6 點：D-43 常用裝置 › 實際關閉分頁後再開啟：未勾選
✘   7 [e2e-build] › test/e2e/review-pr6.spec.js:138:3 › REV-025／REV-031 第 5、6 點：D-43 常用裝置 › A 勾選後登入、登出；B 不碰勾�
✘   9 [e2e-build] › test/e2e/review-pr6.spec.js:167:3 › REV-026／REV-031 第 7 點：權限撤銷、停用 › 班級已載入後白名單被撤銷：下
✘  10 [e2e-build] › test/e2e/review-pr6.spec.js:182:3 › REV-026／REV-031 第 7 點：權限撤銷、停用 › 登入後帳號被停用：下一次讀取
✘  11 [e2e-build] › test/e2e/review-pr6.spec.js:195:3 › REV-026／REV-031 第 7 點：權限撤銷、停用 › 結果不明後撤銷、重送被拒：重
✘  12 [e2e-build] › test/e2e/review-pr6.spec.js:212:3 › REV-027／REV-031 第 8 點：舊操作參照 › 換帳號後實際呼叫保存的舊操作 send�
✘  13 [e2e-build] › test/e2e/review-pr6.spec.js:232:3 › REV-029：A4 失敗復原 › 建立個人空間時白名單被撤銷（第一次送出就被拒�
✘  14 [e2e-build] › test/e2e/review-pr6.spec.js:247:3 › REV-030：重新整理後的說明 › 提交前結果不明（額度用完）後重新整理：�
✓  16 [e2e-build] › test/e2e/review-pr6.spec.js:279:3 › REV-030：重新整理後的說明 › 沒有未確認的操作時重新整理：不顯示說明 (
✘  15 [e2e-build] › test/e2e/review-pr6.spec.js:266:3 › REV-030：重新整理後的說明 › 提交後回應遺失再重新整理：說明先前結果�
✓  17 [e2e-dist] › test/e2e/dist-e2e.spec.js:7:1 › dist-e2e：回應遺失 → 結果尚未確認 → 查詢結果 → 只有一次修改 (883ms)
✓  18 [e2e-dist] › test/e2e/dist-e2e.spec.js:19:1 › dist-e2e：額度用完 → E3，不顯示成功 (704ms)
✘  19 [e2e-dist] › test/e2e/dist-e2e.spec.js:29:1 › dist-e2e：虛構的非 demo- 設定 → 拒絕啟動，沒有注入點，也沒有連到正式服務 
15 failed
4 passed (56.9s)
```

```text
1. 另一個分頁以其他帳號登入、而這個分頁的實例結束被延遲：立即不顯示前一個帳號的資料；收尾後才顯示新帳號 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('transition') | Expected: visible | Timeout: 5000ms
2. 另一個分頁登出（被動結束）：這個分頁立即回到登入頁，沒有前一個帳號的資料 
     Error: expect(locator).toBeVisible() failed | Locator: getByRole('button', { name: '使用 Google 帳號登入' }) | Expected: visible | Timeout: 5000ms
3. 送出進行中被切換帳號：立即遮蔽；送出結束前不啟用新帳號、提示可重新整理；結束後才啟用 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('transition') | Expected: visible | Timeout: 5000ms
4. 登出確認視窗開啟時另一個分頁以其他帳號登入：視窗關閉、前一個帳號被遮蔽，不會把新帳號登出 
     Error: expect(locator).toHaveCount(expected) failed | Locator:  getByRole('dialog') | Expected: 0 | Received: 1
5. signOut 失敗：不顯示「已登出」、資料已清除、不能直接登入；登入憑證仍在；再試一次成功後才清除 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('sign-out-failed') | Expected: visible | Timeout: 5000ms
6. signOut 延遲：登出期間保持遮蔽、沒有登入按鈕；完成後才可以登入 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('transition') | Expected: visible | Timeout: 5000ms
7. A 勾選後登入、登出；B 不碰勾選框直接登入：預設不勾，B 只用 sessionStorage 
     Error: expect(locator).not.toBeChecked() failed | Locator:  getByLabel('這是我的常用裝置') | Expected: not checked | Received: checked
8. 班級已載入後白名單被撤銷：下一次讀取被拒 → 權限已變更 → A3；班級資料從畫面與快取清除 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('not-activated') | Expected: visible | Timeout: 5000ms
9. 登入後帳號被停用：下一次讀取被拒 → 停用畫面；已停用帳號登入也是停用畫面 
     Error: expect(locator).toContainText(expected) failed | Locator: getByTestId('disabled') | Expected substring: "已停用" | Timeout: 5000ms
10. 結果不明後撤銷、重送被拒：重新確認帳號 → A3，原操作保留（結果仍顯示） 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('not-activated') | Expected: visible | Timeout: 5000ms
11. 換帳號後實際呼叫保存的舊操作 send／query：資料層沒有任何 I/O 
     Error: expect(locator).toContainText(expected) failed | Locator: getByTestId('account') | Expected substring: "teacher.a17@example.test" | Received string:    "新老師 1（虛構）fresh.oldref-3044-mx4ms7x1-1@example.test"
12. 建立個人空間時白名單被撤銷（第一次送出就被拒）：重新確認帳號 → A3，顯示未獲允許的結果 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('not-activated') | Expected: visible | Timeout: 5000ms
13. 提交前結果不明（額度用完）後重新整理：說明先前結果無法自動確認；不自動建立新操作，由使用者按「建立個人空間」 
     Error: expect(locator).toHaveText(expected) failed | Locator: getByTestId('after-reload') | Expected pattern: /先前的送出結果無法自動確認，請以目前內容判斷。/ | Timeout: 5000ms
14. 提交後回應遺失再重新整理：說明先前結果無法自動確認；依重新讀取的內容顯示（已開通） 
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('after-reload') | Expected: visible | Timeout: 5000ms
15. dist-e2e：虛構的非 demo- 設定 → 拒絕啟動，沒有注入點，也沒有連到正式服務 ──
     Error: expect(locator).toHaveText(expected) failed | Locator: locator('#app-status') | Expected pattern: /無法啟動：開發環境只能使用 demo- 開頭的 Emulator 專案/ | Received string:  "無法啟動：測試注入只能在 demo- Emulator 專案啟用"
```

## 修正後

- 單元反例 22/22 通過。
- E2E 全部 68 項通過（測試建置 63〔含新增截圖 4 項〕、正式建置 2、實際 `dist-e2e` 產物 3），連跑 2 次穩定。
- 原始輸出：`docs/reviews/M3-test-output.txt`。

```text
    ok 1 - 開發伺服器與 E2E 測試建置（DEV＝false、MODE＝e2e）都必須是 demo-；正式建置不限制
    ok 2 - E2E 測試建置的規則下，非 demo- 設定被拒絕
    ok 3 - 測試注入安裝前再次確認：非 demo- 或沒有 Emulator 一律拒絕
    ok 1 - readClass 被拒：回傳與不存在相同，另外呼叫 onDenied；不存在時不呼叫
    ok 1 - maskEmail
    ok 1 - A READY → Auth 通知 B → terminate 延遲：公開狀態立即沒有 A 的資料
    ok 2 - 登出確認視窗等待中收到 B 的 Auth 事件：A 立即被遮蔽，確認視窗的結果不再生效
    ok 3 - 新帳號要等前一個帳號安全清理完成才啟用
    ok 1 - 被動登出時 submit 尚未完成：公開狀態立即清空；退役與 terminate 都在 submit 結束之後
    ok 2 - 清理一直無法完成：標示 stuck（提示重新整理），不推論未提交、不強制退役、不啟用新帳號
    ok 3 - 同帳號重新登入時有進行中的送出：等它結束才保留，之後以同一帳號登入可查詢
    ok 1 - signOut reject：logout 回 false，不顯示「已登出」，也不能直接登入新帳號
    ok 2 - signOut 延遲：登出期間保持遮蔽；完成前不能開始登入
    ok 3 - auth 的 null 事件比 signOut 的 promise 先到或晚到：結果都只有一次「已登出」
    ok 1 - READY → 權限變更 → NOT_ACTIVATED：workspaceId 與 principal 清除；未確認的操作保留
    ok 2 - 送出被拒（FORBIDDEN／UNKNOWN_FORBIDDEN）：重新確認帳號
    ok 1 - 換帳號後保存的舊操作參照：send／query 都不會進入資料層
    ok 2 - 同帳號重新登入：恢復的操作重新綁定到新的工作階段（使用新的實例）
    ok 3 - 被動結束後（登入頁）：保留的操作不能送出或查詢
    ok 1 - 建立個人空間 FORBIDDEN 後關閉結果：不會停在「正在建立」且沒有任何操作的畫面
    ok 2 - 離線時不自動送出建立個人空間；恢復連線後才送出
    ok 3 - 結果不明（UNKNOWN）：重新確認帳號也不建立新的 operationId
# tests 22
# pass 22
# fail 0
```

---

## REV-022（阻擋）帳號切換期間立即隔離

- **Root Cause**：`endSession` 先 `await terminateDb`、`settleAll`、退役，最後才清空公開狀態；登入事件與登出都經同一個 serial queue，確認視窗等待期間收到的 B 事件會排在後面。
- **Reproduction**：
  - 單元：REV-022 #1、#2 失敗；
  - E2E：#1、#3、#4 失敗。
- **Fix Plan**：把「隔離」與「收尾」分開。`isolate()` 是同步的，會做這些事：
  - epoch 失效；
  - 目前工作階段設成 null，`context().db` 改為 null；
  - 操作解除綁定；
  - 公開狀態清空，畫面顯示「轉換中」。

  Auth 事件不再排隊，直接觸發隔離。收尾全部完成後才啟用新帳號。
  登出確認視窗等待期間帳號改變時，UI 關閉視窗，`logout()` 回傳 false，不會把新帳號登出。
- **Changed Files**：`web/src/app/session.js`（重寫生命週期）、`web/src/ui/app.js`（轉換畫面、epoch 改變時關閉確認視窗）
- **Regression Test**：
  - 單元 REV-022 #1～#3；
  - E2E 4 項：另一分頁換帳號且 terminate 延遲、另一分頁登出、送出中換帳號、確認視窗開啟時換帳號；
  - 都檢查 DOM、畫面快取與工作階段記憶體。
- **Test Result**：已通過
- **Remaining Risk**：前一個帳號仍在進行中的交易，若 SDK 以新帳號的 token 重試，會被 Rules 拒絕（命令的 `principalId` 是前一個帳號），結果視為「結果不明／未獲允許」並捨棄。只經人工檢視。
- **Resolution Status**：已修正，待複驗

## REV-023（阻擋）Firestore 終止與操作等待

- **Root Cause**：先 `terminateDb` 再等操作；terminate 不保證待回應的 Promise 結束。
- **Reproduction**：單元 REV-023 #1～#3 失敗。
- **Fix Plan**：收尾順序固定為下列四步：
  1. 等前一個工作階段所有送出、查詢自然結束：不以逾時或 terminate 推論未提交。
  2. terminate 舊實例。失敗時記錄並提示 `CLEANUP_WARNING`（建議重新整理），不吞掉。
  3. 依情況處理操作：
     - 換帳號或登出：退役；
     - 同帳號重新登入或被動結束：保留，不退役。
  4. 退役遇到「有操作執行中」就等待重試，不強制。

  **無法正常完成時的安全復原**：
  - 收尾超過 10 秒仍未完成時標示 `stuck`，畫面提示「重新整理頁面」。
  - 重新整理會清除記憶體中的全部操作；依 SPEC §4.3 第 5 點，重新整理後說明「先前的送出結果無法自動確認」（REV-030）。
  - 期間新帳號不會啟用。
- **Changed Files**：`session.js`、`app.js`（stuck 提示）、`testing/e2e-hooks.js`（`holdTerminate`）
- **Regression Test**：
  - 單元 REV-023 #1～#3：被動登出、換帳號、同帳號重新登入時都有進行中的交易；
  - E2E「送出進行中被切換帳號」：實際在 Emulator 上等 stuck 出現，放行後才啟用新帳號。
- **Test Result**：已通過
- **Remaining Risk**：送出永遠不回應時，使用者需要重新整理頁面。
- **Resolution Status**：已修正，待複驗

## REV-024（阻擋）登出失敗仍回報成功

- **Root Cause**：`try { await platform.signOut() } catch {}` 吞掉錯誤；`expectingSignOut` 旗標與 auth 事件的先後有競爭。
- **Reproduction**：
  - 單元 REV-024 #1、#2 失敗；
  - E2E #5、#6 失敗。
- **Fix Plan**：
  - 登出流程是：隔離 → 收尾 → `signOut`。成功才顯示「已登出」；失敗時進入 `SIGN_OUT_FAILED`：
    - 資料已清空；
    - 不能開始新的登入；
    - 提供「再試一次」（`retrySignOut`）。
  - 以 `signOutPending` 取代 `expectingSignOut`：登出期間 auth 事件只更新 `desired`，完成後以 `currentUser()` 為準。
  - `signIn` 在登出或收尾期間一律忽略。
- **Changed Files**：`session.js`、`app.js`（登出沒有完成的畫面）、`main.js`（`currentUser`）、`e2e-hooks.js`（`failNextSignOut`、`holdSignOut`）
- **Regression Test**：
  - 單元 REV-024 #1～#3：reject、延遲、重複的 null 事件、快速重登入；
  - E2E 2 項：失敗時登入憑證仍在 sessionStorage，再試一次後清除；延遲期間沒有登入按鈕。
- **Test Result**：已通過
- **Remaining Risk**：無
- **Resolution Status**：已修正，待複驗

## REV-025（阻擋）D-43 常用裝置勾選跨帳號保留

- **Root Cause**：`ui.rememberDevice` 只在掛載時初始化；helpers 的 `signIn` 會自動把勾選框調成測試要的值，所以掩蓋了缺陷。
- **Reproduction**：E2E #7 失敗。登出後勾選框仍是勾選。
- **Fix Plan**：
  - 回到登入頁時（登出、被動結束、換帳號）重設為不勾。
  - `signIn` helper 只在 `remember: true` 時勾選，其他情況不碰勾選框。
- **Changed Files**：`app.js`、`test/e2e/helpers.js`
- **Regression Test**：
  - E2E：A 勾選並登入、登出，B 不碰勾選框直接登入。預設不勾，B 只有 sessionStorage。
  - E2E：實際關閉分頁後再開啟。
- **Test Result**：已通過
- **Remaining Risk**：無
- **Resolution Status**：已修正，待複驗

## REV-026（阻擋）權限撤銷與資料清除

- **Root Cause**：
  - `readClass` 把被拒正規化為無法存取後，沒有觸發重新確認；
  - `runCheck` 在非 READY 時沒有清除 `workspaceId`、`principal`；
  - UI 的班級快取在非 READY 時仍保留。
- **Reproduction**：
  - 單元 REV-026 #1、#2 失敗；
  - 設定與 account #4 失敗；
  - E2E #8～#10 失敗。
- **Fix Plan**：
  - `readClass` 的 `onDenied` 只是另外的訊號，回傳值仍與不存在完全相同（E1 不變）。
  - 自己空間被拒時呼叫 `permissionChanged()`，獨立確認自己的帳號；結果不是 READY 時才提示「權限已變更」。
  - 送出被拒（FORBIDDEN、UNKNOWN_FORBIDDEN）也重新確認。
  - 非 READY 時清除 `workspaceId`、`principal`、畫面快取；操作與提交歷史保留。
- **Changed Files**：`data/account.js`、`session.js`、`app.js`
- **Regression Test**：
  - 單元 2 項、account 1 項；
  - E2E 3 項：班級已載入後撤銷、登入後停用與停用帳號登入、結果不明後撤銷再重送被拒。
- **Test Result**：已通過
- **Remaining Risk**：權限變更要等下一次讀寫才被發現（SPEC §4.2 第 4 點本來就是這樣）。
- **Resolution Status**：已修正，待複驗

## REV-027 舊操作的執行邊界

- **Root Cause**：操作的 submit／query 使用全域的目前 db，沒有核對所屬帳號與工作階段。
- **Reproduction**：
  - 單元 REV-027 #1 失敗；
  - E2E #11 失敗：Reviewed Head 甚至沒有完成切換。
- **Fix Plan**：
  - 每個操作記錄 `uid`、`epoch`、`closed`。I/O 前檢查屬於目前的工作階段，否則回 `SESSION_CLOSED`，不進入資料層。
  - 同一個帳號重新登入時，明確重新綁定（`epoch`、`restored`）。
  - M2 的退役機制不變。
- **Changed Files**：`session.js`、`e2e-hooks.js`（`keepOperations`、`sendKept`、`queryKept`、`ioCount`）
- **Regression Test**：
  - 單元 3 項；
  - E2E：保存舊操作參照，換帳號後實際呼叫 send／query，資料層 I/O 次數不變。
- **Test Result**：已通過
- **Remaining Risk**：無
- **Resolution Status**：已修正，待複驗

## REV-028 測試建置限制

- **Root Cause**：`requireDemo: import.meta.env.DEV`；`build:e2e` 的 DEV 是 false，所以測試建置會接受非 demo- 設定。
- **Reproduction**：
  - 設定 #1～#3 失敗；
  - E2E #15 失敗：Reviewed Head 的設定檢查沒有拒絕。
- **Fix Plan**：
  - `mustUseDemo(env)` 讓 DEV 或 `MODE === 'e2e'` 都必須是 demo-；
  - `installTestHooks(config)` 安裝前再次確認，非 demo- 或沒有 Emulator 時丟出錯誤、不啟動；
  - 新增 Playwright 專案 `e2e-dist`，以實際的 `dist-e2e` 產物執行。
- **Changed Files**：`firebase/config.js`、`main.js`、`testing/e2e-hooks.js`、`playwright.config.js`、`test/e2e/dist-e2e.spec.js`
- **Regression Test**：
  - 單元 3 項，使用虛構設定 `fake-prod-project`；
  - `dist-e2e` 3 項：回應遺失、額度用完、虛構非 demo- 設定被拒且沒有任何連到非本機的請求；
  - 正式建置負向檢查（`production.spec.js`、`check:bundle`）保留。
- **Test Result**：已通過
- **Remaining Risk**：正式建置本來就允許非 demo- 設定（部署用）；正式建置不含注入點。
- **Resolution Status**：已修正，待複驗

## REV-029 A4 失敗復原

- **Root Cause**：關閉失敗結果後，`phase=bootstrap` 且沒有操作，畫面停在「正在建立」；自動建立不檢查連線狀態。
- **Reproduction**：
  - 單元 REV-029 #1、#2 失敗；
  - E2E #12 失敗。
- **Fix Plan**：
  - 已有建立個人空間的操作（任何狀態）時，不自動建立新的。
  - 確定未寫入（FORBIDDEN、CONFLICT、ERROR）並關閉結果後，顯示「個人空間沒有建立」＋「再試一次」，由使用者建立新的操作。
  - UNKNOWN 不建立新的 operationId。
  - 離線時等待連線，`setOnline(true)` 後才送出。
  - 被拒時依 SPEC §4.2 第 4 點重新確認帳號。
- **Changed Files**：`session.js`（`maybeStartBootstrap`、`startBootstrap`、`setOnline`）、`app.js`
- **Regression Test**：
  - 單元 3 項；
  - E2E：建立時白名單被撤銷，重新確認後是 A3，並顯示未獲允許的結果。
- **Test Result**：已通過。離線時不自動送出：**只有 mock 證據**，E2E 無法在登入流程中精確切換離線。
- **Remaining Risk**：見上
- **Resolution Status**：已修正，待複驗

## REV-030 重新整理後的說明

- **Root Cause**：只有 `beforeunload`，沒有 SPEC §4.3 第 5 點的重新整理後說明。
- **Reproduction**：E2E #13、#14 失敗。
- **Fix Plan**：
  - 有進行中或未確認的操作時，在 `history.state` 記一個布林值 `cmPendingAtUnload`。這不是 storage，也不含任何操作、資料、帳號或 ID。
  - 重新整理後顯示「先前的送出結果無法自動確認，請以目前內容判斷。」
  - **與 A4 自動建立的衝突**：重新整理後若帳號仍需要建立個人空間，**不自動建立**，改由使用者按「建立個人空間」。這是保守做法，已列為負責人確認事項 **C-6**。
- **Changed Files**：`app.js`、`main.js`、`session.js`（`afterReload`）
- **Regression Test**：E2E 3 項：提交前結果不明（額度用完）、提交後回應遺失、沒有未確認操作時不顯示；並確認 storage 中沒有 operationId。
- **Test Result**：已通過
- **Remaining Risk**：`history.state` 只在同一個分頁的瀏覽紀錄中保留。
- **Resolution Status**：已修正（C-6 待負責人確認）

## REV-031 測試覆蓋

| # | 項目 | 測試 |
|---|---|---|
| 1 | 被動登出與跨分頁換帳號 | E2E REV-022 前 2 項 |
| 2 | terminate／submit 延遲期間的畫面隔離 | E2E REV-022 #1、#3；單元 REV-023。**query 延遲**：只有單元 `settleAll` 的同一路徑，E2E 未個別注入 |
| 3 | 登出確認視窗開啟時 Auth 改變 | 單元 REV-022 #2；E2E REV-022 #4 |
| 4 | signOut 失敗與登入憑證狀態 | 單元與 E2E REV-024 |
| 5 | D-43 實際關閉分頁後再開啟 | E2E REV-025 #2 |
| 6 | 帳號切換後 checkbox 預設不勾 | E2E REV-025 #1 |
| 7 | 已停用帳號及登入後被撤銷 | E2E REV-026 #1、#2 |
| 8 | 舊操作參照實際不可再送出或查詢 | 單元 REV-027；E2E REV-027 |
| 9 | 檢查 session 與 UI 快取 | E2E `expectNoTrace`（DOM＋`uiSnapshot`＋`snapshot`） |
| 10 | 實際 dist-e2e 正向與正式建置負向 | `dist-e2e.spec.js`、`production.spec.js`、`check:bundle`／`check:bundle:e2e` |

helper 不再自動修正勾選框。

## REV-032（非阻擋）

- **`replaceState`**：註解改為「只取代目前的瀏覽紀錄項目；更早的項目仍可能留有 ID（不含資料）」。也保留 `history.state`，避免覆蓋 REV-030 的標記。
- **email**：一般登出的提示不保留 email；重新登入提示改為遮蔽的 `t•••@example.test`（`maskEmail`）。
- **P4 文字**：建立個人空間完成後寫「已重新讀取帳號資料」，與班級清單的讀取分開。
- **sessionStorage 的限制**（寫入 ARCHITECTURE §6.3）：
  - 瀏覽器「還原分頁」、複製分頁或由本站 `window.open` 開啟的分頁，可能複製 sessionStorage，也就是沿用登入；
  - 共用電腦仍應登出。

## 另外發現：跨分頁的 Auth 同步

- **症狀**：Reviewed Head 上，未登入開啟、之後勾選常用裝置登入的分頁，收不到其他分頁的登出或換帳號（修正前 E2E #2）。
- **原因**：已核對 `@firebase/auth` 原始碼。SDK 只在啟動時選定的保存方式上監聽 `storage` 事件，`setPersistence` 不會移動監聽；原本的順序是 session 在前。
- **修正**：`initializeAuth` 的保存方式順序改為 `[browserLocalPersistence, browserSessionPersistence]`。sessionStorage 中找到的登入仍不會被搬到 localStorage（D-43 不變），D-43 的 E2E 全部通過。

## 驗收證據更新

- **REV-021**：
  - 正式建置負向：`check:bundle`、`production.spec.js`；
  - 測試建置正向：`check:bundle:e2e`，並以**實際的 `dist-e2e` 產物**完成回應遺失與額度用完；
  - 非 demo- 設定被拒（REV-028）。
- **REV-013-R3**：
  - 同帳號重新登入時保留並重新綁定；
  - 換帳號時捨棄並退役，而且在所有送出結束之後；
  - 登出中有送出進行時，先等它結束；
  - 舊操作參照不能 I/O；
  - 未完成的序列：M4、M5 接上畫面時沿用同一個工作階段綁定（`uid`／`epoch`）。

## 負責人決策

- C-1～C-5 仍待負責人確認。
- 新增 **C-6**：重新整理後不自動建立個人空間。
- SDK heartbeat IndexedDB：建議寫入資料處理說明（Q-14）後由負責人確認。
