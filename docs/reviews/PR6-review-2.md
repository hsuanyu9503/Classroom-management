# PR #6 第 2 輪複驗修正回覆（REV-023-R2、REV-024-R2、REV-030-R2、REV-031-R2）

- **複驗**：ChatGPT 第 2 輪。Reviewed Head `e4a9b42360af71585b9ef427390770a54428012c`，Base `83d3196`；Verdict REQUEST CHANGES
- **已關閉**（不重新開啟）：REV-022、025、026、027、028（REV-021 PASS）、029；REV-032 已接受
- **本輪範圍**：只修改 `web/src/app/session.js` 的生命週期，以及 `ui/app.js` 的「實例結束失敗」畫面與測試專用注入點。保留 isolate、cleanup、desired、epoch、held 的設計，沒有新增狀態機框架。
- **未修改**：Rules、M2 受控寫入核心；沒有提前開發 M4、M5；沒有把操作或資料寫入 storage。

## 修正前（Reviewed Head `e4a9b42`）

**確定性 mock**（`test/unit/review-pr6-r2.test.js`）：12 項中 9 項失敗。另 3 項是回歸防護，修正前後都通過：
- 退役期間再次被動登出；
- 簡單情況的退役順序；
- 延遲 query。

REV-024-R2-B #3 第一次寫成呼叫不存在的注入點，結果是空泛的通過；改為直接設定 Auth 目前使用者後重跑，確認失敗。

```text
    not ok 1 - terminateDb(A) reject 後換帳號 B：不啟用 B，維持遮蔽並提供復原；重試成功後才啟用
    not ok 2 - terminate 失敗後被動登出：仍維持遮蔽，不顯示一般的登入頁
    not ok 1 - A 保留操作 → 被動登出 → B 登入（退役中）→ C 登入：C 在退役完成之後才建立實例
    ok 2 - 退役期間再次被動登出：不啟用任何帳號，回到登入頁
    ok 3 - 退役與新工作階段的操作不交錯：retire 一律在新實例建立之前
    not ok 1 - reauth → signOut 失敗兩次 → 再試成功：原操作仍保留，不退役；同帳號登入後可查詢與重送原命令
    not ok 2 - retrySignOut 不重複執行隔離與收尾（只重試 Auth 登出）
    not ok 1 - A 確認登出、收尾等待中另一分頁登入 B：不得把 B 登出；改為切換到 B
    not ok 2 - 登出失敗後（SIGN_OUT_FAILED）另一分頁登入 B：不得把 B 登出
    not ok 3 - 呼叫 signOut 前 Auth 已是 B（事件尚未送到本分頁）：不呼叫 signOut（改寫為實際設定 Auth 目前使用者後重跑）
    not ok 1 - A 送出中 → 換帳號 B → 收尾中：hasPendingWork 仍為 true，公開狀態沒有原操作
    ok 1 - 查詢中換帳號：立即遮蔽；查詢結束後才退役與啟用 B
```

**E2E**（`test/e2e/review-pr6-r2.spec.js`）：6 項全部失敗。
- 做法：在 `e4a9b42` 的 worktree 中只加入新的 spec 與測試專用的 `e2e-hooks.js`、`faults.js`，沒有任何正式程式的修改。
- 第 6 項（延遲 query）的失敗是測試本身的斷言錯誤：查詢中卡片的 `data-status` 仍是 `unknown`，已改為檢查 `data-tone`。它是回歸防護，不是反例；對應的 mock 在修正前也通過。

```text
✘  2 [e2e-build] › test/e2e/review-pr6-r2.spec.js:14:1 › REV-023-R2-A：舊實例結束失敗 → 不啟用新帳號、維持遮蔽；再試一�
✘  1 [e2e-build] › test/e2e/review-pr6-r2.spec.js:28:1 › REV-024-R2-A：重新登入時登出失敗兩次再成功 → 同一個帳號登入後�
✘  3 [e2e-build] › test/e2e/review-pr6-r2.spec.js:55:1 › REV-024-R2-B：A 確認登出、收尾期間另一分頁登入 B → 不把 B 登出，
✘  4 [e2e-build] › test/e2e/review-pr6-r2.spec.js:70:1 › REV-024-R2-B：登出失敗後另一分頁登入 B → 切換到 B；不顯示登出失
✘  6 [e2e-build] › test/e2e/review-pr6-r2.spec.js:99:1 › 延遲 query：查詢中另一分頁登入 B → 立即遮蔽；查詢結束後才啟�
✘  5 [e2e-build] › test/e2e/review-pr6-r2.spec.js:82:1 › REV-030-R2：收尾卡住（送出未回應）時重新整理 → 保留「先前送出
6 failed
```

```text
1. REV-023-R2-A：舊實例結束失敗 → 不啟用新帳號、維持遮蔽；再試一次成功後才啟用
     Error: expect(locator).toBeVisible() failed | Locator: getByTestId('transition-failed') | Expected: visible | Error: element(s) not found | > 19 |   await expect(page.getByTestId('transition-failed')).toBeVisible();
2. REV-024-R2-A：重新登入時登出失敗兩次再成功 → 同一個帳號登入後原操作仍在，可
     Error: expect(locator).toContainText(expected) failed | Locator: locator('#main') | Expected substring: "可以查詢先前尚未確認的操作" | Received string:    "Classroom Management老師用的班級管理網站。請以學校或個人的 Google 帳號登入。登入已結束，請重新登入。這是我的常用裝置勾選後，關閉瀏覽器仍會保持登入。共用或公用電腦請不要勾 | > 46 |   await expect(page.locator('#main')).toContainText('可以查詢先前尚未確認的操作'); // 仍保留
3. REV-024-R2-B：A 確認登出、收尾期間另一分頁登入 B → 不把 B 登出，改為
     Error: expect(locator).toContainText(expected) failed | Locator: getByTestId('account') | Expected substring: "teacher.a17@example.test" | Error: element(s) not found | > 64 |   await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
4. REV-024-R2-B：登出失敗後另一分頁登入 B → 切換到 B；不顯示登出失敗、B 
     Error: expect(locator).toContainText(expected) failed | Locator: getByTestId('account') | Expected substring: "teacher.a17@example.test" | Error: element(s) not found | > 77 |   await expect(page.getByTestId('account')).toContainText(SEED.a17.email);
5. REV-030-R2：收尾卡住（送出未回應）時重新整理 → 保留「先前送出結果無法自動確認
     Error: expect(locator).toHaveText(expected) failed | Locator: getByTestId('after-reload') | Expected pattern: /先前的送出結果無法自動確認，請以目前內容判斷。/ | Error: element(s) not found | > 93 |   await expect(page.getByTestId('after-reload')).toHaveText(/先前的送出結果無法自動確認，請以目前內容判斷。/);
6. 延遲 query：查詢中另一分頁登入 B → 立即遮蔽；查詢結束後才啟用 B ────
     Error: expect(locator).toHaveAttribute(expected) failed | Locator:  locator('.result-card') | Expected: "sending" | Received: "unknown" | > 107 |   await expect(resultCard(page)).toHaveAttribute('data-status', 'sending');
```

## 修正後

- mock 12/12 通過；
- E2E 74/74 通過：既有 68 項＋本輪 6 項；
- 單元 225/225、Rules 348/348、資料層 47/47；
- 原始輸出：`docs/reviews/M3-test-output.txt`。

```text
    ok 1 - terminateDb(A) reject 後換帳號 B：不啟用 B，維持遮蔽並提供復原；重試成功後才啟用
    ok 2 - terminate 失敗後被動登出：仍維持遮蔽，不顯示一般的登入頁
    ok 1 - A 保留操作 → 被動登出 → B 登入（退役中）→ C 登入：C 在退役完成之後才建立實例
    ok 2 - 退役期間再次被動登出：不啟用任何帳號，回到登入頁
    ok 3 - 退役與新工作階段的操作不交錯：retire 一律在新實例建立之前
    ok 1 - reauth → signOut 失敗兩次 → 再試成功：原操作仍保留，不退役；同帳號登入後可查詢與重送原命令
    ok 2 - retrySignOut 不重複執行隔離與收尾（只重試 Auth 登出）
    ok 1 - A 確認登出、收尾等待中另一分頁登入 B：不得把 B 登出；改為切換到 B
    ok 2 - 登出失敗後（SIGN_OUT_FAILED）另一分頁登入 B：不得把 B 登出
    ok 3 - 呼叫 signOut 前 Auth 已是 B（事件尚未送到本分頁）：不呼叫 signOut
    ok 1 - A 送出中 → 換帳號 B → 收尾中：hasPendingWork 仍為 true，公開狀態沒有原操作
    ok 1 - 查詢中換帳號：立即遮蔽；查詢結束後才退役與啟用 B
# tests 12
# pass 12
# fail 0
```

---

## REV-023-R2-A（阻擋）Firestore 結束失敗仍啟用下一帳號

- **Root Cause**：`terminateDb` 失敗時只記 `warning`，收尾照常完成，接著啟用下一個帳號。
- **Reproduction**：
  - mock：2 項失敗，順序是 `create:1 → terminate:1 → retire → create:2`，並且顯示 `cleanup-warning`；
  - E2E 1 項失敗。
- **Fix Plan**：
  - 新增 `terminateUntilDone`：terminate 失敗時**收尾鎖保持持有**，畫面維持遮蔽（`transition.failed`），提供「再試一次」（`retryCleanup`）與「重新整理頁面」。
  - 沒有 SDK 證據能證明 terminate 失敗的實例已安全結束，所以不推論；重新整理頁面一定會結束所有實例。
  - 移除 `CLEANUP_WARNING` 這條「警告後繼續」的路徑。
- **Changed Files**：`session.js`、`ui/app.js`（`transition-failed` 畫面）、`e2e-hooks.js`（`failNextTerminate`）
- **Regression Test**：
  - mock 2 項：換帳號、被動登出；
  - E2E：另一分頁登入 B 時，舊實例結束失敗 → 不啟用 B → 再試一次後才啟用。
- **Test Result**：已通過
- **Remaining Risk**：terminate 一直失敗時，使用者只能重新整理；重新整理後依 REV-030 說明結果無法自動確認。
- **Resolution Status**：已修正，待複驗

## REV-023-R2-B（阻擋）連續登入繞過退役等待

- **Root Cause**：`startSession` 在收尾鎖之外 `await retire(held)`；期間 C 的登入事件直接呼叫 `startSession`，提前建立實例。
- **Reproduction**：mock「A → 被動登出 → B → C」失敗，順序是 `create:1 → terminate:1 → create:2 → retire`。
- **Fix Plan**：
  - 新增 `queueHeldRetire()`：換帳號時把保留操作的退役排入**共用的收尾鎖**。執行時再確認 `desired`；期間又回到原帳號就不退役。
  - `startSession` 改為同步，收尾中一律不啟用。Auth 事件只更新 `desired`，收尾全部完成後由 `afterCleanup` 依最新的 `desired` 啟用。
- **Changed Files**：`session.js`
- **Regression Test**：mock 3 項：A→B→C、退役期間再次被動登出、退役一律在新實例建立之前。
- **Test Result**：已通過。**只有 mock 證據**：Emulator 上無法控制退役與 Auth 事件的先後。
- **Remaining Risk**：無
- **Resolution Status**：已修正，待複驗

## REV-024-R2-A（阻擋）重新登入失敗後重試遺失原操作

- **Root Cause**：`retrySignOut` 重新執行整個 `signOutFlow`；第二次 `isolate` 時 `user` 已是 null，進入退役分支。
- **Reproduction**：
  - mock 2 項失敗：重試後 `held = null`，log 出現 `retire`；
  - E2E 1 項失敗。
- **Fix Plan**：
  - 拆成 `signOutFlow`（隔離＋收尾，只做一次）與 `attemptSignOut(intent)`（只呼叫 Auth 登出）。
  - `retrySignOut` 只重試 `attemptSignOut`，不重做隔離與收尾。
  - 保留的操作只有在換帳號（`queueHeldRetire`）或使用者確認登出時退役。
- **Changed Files**：`session.js`
- **Regression Test**：
  - mock 2 項：失敗兩次再成功，原 operationId 與提交歷史保留；同帳號登入後以同一個 operationId 重送；重試時 terminate 與 retire 次數不變。
  - E2E：重新登入時登出失敗兩次 → 再試成功 → 同一個帳號登入 → 查詢結果完成，收據是原 operationId。
- **Test Result**：已通過
- **Remaining Risk**：無
- **Resolution Status**：已修正，待複驗

## REV-024-R2-B（阻擋）舊登出意圖錯誤登出新帳號

- **Root Cause**：`signOutFlow` 收尾完成後無條件呼叫 `platform.signOut()`，而 Firebase Auth 的登出是整個瀏覽器的。
- **Reproduction**：
  - mock 3 項失敗，log 出現 `signout:uid-b`；
  - E2E 2 項失敗。
- **Fix Plan**：
  - 登出意圖 `signOutIntent = { uid, kind, gen }` 綁定原帳號與世代。
  - 呼叫 `signOut` 前以 `platform.currentUser()` 重新確認：Auth 已是其他帳號 → 不登出，意圖作廢，改為切換到新帳號（提示「已切換帳號」）。
  - `SIGN_OUT_FAILED` 期間收到其他帳號的事件 → 意圖作廢並切換；收到 null → 視為已登出。
  - 確認視窗期間的換帳號由第 1 輪的 `alive()` 處理（REV-022 已關閉）。
- **Changed Files**：`session.js`
- **Regression Test**：
  - mock 3 項：收尾等待中、登出失敗後、呼叫前 Auth 已是 B 但事件尚未送到；
  - E2E 2 項：另一個分頁的 B 沒有被登出，本分頁切換到 B。
- **Test Result**：已通過
- **Remaining Risk**：在「確認 currentUser」與「signOut 送出」之間極短的時間內另一個分頁登入，仍可能被登出；Firebase Auth 沒有「只登出某個 uid」的 API。只經人工檢視。
- **Resolution Status**：已修正，待複驗

## REV-030-R2 安全收尾期間遺失 pending 標記

- **Root Cause**：`isolate` 把操作移出公開狀態後，`hasPendingWork` 只看公開狀態與 held。
- **Reproduction**：
  - mock 1 項失敗：收尾中 `hasPendingWork = false`；
  - E2E 1 項失敗：stuck 時重新整理後沒有說明。
- **Fix Plan**：
  - `inCleanup` 集合記錄收尾中的操作，不放回公開狀態；`hasPendingWork` 一併計入。
  - `history.state` 仍只有一個布林值。
  - 不因逾時、terminate 或重新整理推論未寫入。
- **Changed Files**：`session.js`
- **Regression Test**：
  - mock 1 項；
  - E2E：送出未回應、換帳號、stuck 時重新整理 → 顯示「先前的送出結果無法自動確認」；並確認 `history.state` 不含 email、operationId、空間 ID。
- **Test Result**：已通過
- **Remaining Risk**：無
- **Resolution Status**：已修正，待複驗

## REV-031-R2 測試要求

| 要求 | 結果 |
|---|---|
| 五組反例先於 Reviewed Head 重現 | mock 9/12 失敗（另 3 項是回歸防護）；E2E 5/6 失敗（第 6 項是回歸防護，原本的失敗來自斷言錯誤） |
| 修正後重新驗證 | mock 12/12、E2E 6/6 通過 |
| 生命週期競爭以確定性 mock 驗證 | `review-pr6-r2.test.js`：Auth 事件、terminate、signOut、退役、submit、query 都由測試控制 |
| Emulator 可重現者補 E2E | `review-pr6-r2.spec.js` 6 項；A→B→C 只有 mock |
| 延遲 query 的安全收尾 | mock 1 項＋E2E 1 項（新增測試專用 `holdQuery`） |
| 既有測試不弱化 | 單元 213 → 225、Rules 348、資料層 47、E2E 68 → 74，全部通過；既有測試沒有修改 |
