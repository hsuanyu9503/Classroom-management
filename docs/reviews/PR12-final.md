# PR #12 M4 最終審查與合併紀錄

## 基本資料

| 項目 | 內容 |
|---|---|
| PR | #12「M4：班級、課表、調課、節次與日曆（D-42）、使用者名單」（`claude/m4-classes` → `main`） |
| 風險等級 | L3 |
| 獨立審查 | ChatGPT 四輪 L3 獨立深度審查 |
| Final Reviewed Head（程式碼） | `39d2685a1512b982ca1cf9a15ab02b3d9eeb056d`（CI Merge `82f9976`，CI run 46792595541，三個 job success） |
| 合併的 Head | `b7f58efc80b3509054f47c68dfe7dd4bde65cce7`：`39d2685` 之後只多一個文件收尾 commit（`docs/ARCHITECTURE.md`、`docs/HANDOFF.md`、`docs/reviews/PR12-review-4.md`，3 個檔案，沒有程式、測試、Rules 或設定變更；CI run 46795168411，三個 job success） |
| 合併授權 | 負責人 2026-12-02 授權條件式合併（指定 `39d2685`）。合併前 Gate 發現遠端 Head 已是 `b7f58ef`，依指令停止合併並回報；負責人確認差異只有文件後，**重新授權 `b7f58ef`** |
| Base | `d0af5975df0134834c0f4b606a44c3199db1b97a` |
| 合併方式 | merge commit（沿用儲存庫既有做法；REST `PUT /pulls/12/merge`，以 `sha=b7f58ef` 確保合併的是授權版本），沒有繞過 ruleset `protect main` |
| **Merge Commit** | `7c6012f798343df488621e606f564dc0a941d58d`（2026-12-02T02:31:07Z） |
| main push CI | run 46795663006：E2E（143169016311）、Lint／單元／建置／安全（143169016394）、Emulator／Rules／資料層（143169016647），**三個 job success** |

## 四輪審查歷程

| 輪次 | Reviewed Head | 結論 | 回覆 |
|---|---|---|---|
| 第 1 輪 | `fd3774f` | REQUEST CHANGES（REV-033～042） | `PR12-review-1.md` |
| 第 2 輪 | `521aae4` | REQUEST CHANGES（剩 REV-036-R2-A／B／C、REV-040-R2） | `PR12-review-2.md` |
| 第 3 輪 | `4a632ad` | REQUEST CHANGES（剩 REV-036-R3-C1／C2） | `PR12-review-3.md` |
| 第 4 輪 | `39d2685` | CONDITIONAL APPROVAL | `PR12-review-4.md` |
| 負責人最終決策 | `39d2685` → 重新授權 `b7f58ef` | APPROVED — OWNER AUTHORIZED（現行啟用功能） | 本文件 |

## REV 最終清冊

**CLOSED**：
- REV-033（非同步操作的帳號隔離）、REV-034（草稿與業務目標隔離）、REV-035（國定假日匯入的覆蓋保護）；
- REV-036（現行啟用功能的序列 P4 與重新讀取），含 R2-A（ERROR 整體狀態）、R2-B（混合狀態的復原動作）、R2-C（原操作目標的重新讀取）、R3-C1（準備期間切換頁面）、R3-C2（頁面月份與命令月份不同）；
- REV-037（重新整理的提示標記）、REV-038（0 節與既有課表）、REV-040 與 REV-040-R2（送出控制）、REV-041（序列的登入生命週期）。

**ACCEPTED**：REV-042（文件與後續 Gate）。

**DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE**（併入 HANDOFF §4.1 DATA-HOL-115；**不是** FIXED、CLOSED 或 PASS）：
- REV-039：官方假日資料核對；
- REV-036-R4-C3：同月份多日期的重新讀取判定。

REV-036 的關閉範圍只限現行啟用的功能，不代表 R4-C3 已修正。

**既有 Gate**：REV-011 PASS；REV-012 PASS（現行多格課表序列）；REV-013-R3 的 M3、M4 接入部分 PASS；REV-014 PASS；REV-021 PASS。

## 負責人決策（2026-12-02）

- D-53：同一業務目標的草稿保留。
- D-54：0 節仍是上課日。
- D-55：國定假日內建清單＋差異預覽。
- D-56：D42-Q7 → REV-043（W1-B／W1-C）。
- REV-039 方案 A：官方清單另以獨立資料 PR 核對及啟用。
- REV-036-R4-C3 延後至 DATA-HOL-115：修正與官方資料核對完成前不得啟用批次匯入。
- 接受指定版本現行功能的審查結果，授權條件式合併。這不代表接受錯誤的重新讀取提示進入正式啟用的功能。
- 合併前 Gate 發現 Head 改變後，重新授權 `b7f58ef`。

D-53～D-56 記錄在 HANDOFF §3.1 與 `docs/decisions/D-42-calendar.md` §12。

## 證據

- **GitHub Actions**：
  - Reviewed Head（run 46792595541）：Unit 296/296、Rules 362/362、Data 53/53、E2E 116/116；lint、build、安全檢查、正式建置負向檢查、測試建置正向檢查都通過。
  - 合併的 Head（run 46795168411）與 main（run 46795663006）同樣三個 job success；main 的單元 296 通過、正式建置不含注入點、測試建置含注入模組（CI 紀錄）。
- **Claude Code**：
  - M4＋審查 E2E 重複 5 次 210/210；
  - 第 4 輪三項 E2E 反例在 `4a632ad` 上 3/3 失敗、修正後 3/3 通過。
- **ChatGPT 獨立複驗**：
  - Node.js v22.16.0；
  - 主要程式與測試檔案的 Git blob hash 前綴相符；
  - calendar、session-m4、review-pr12-r1／r2／r3 共 71/71；
  - 第 3 輪兩組實際頁面程式的 mock 反例通過；
  - 確認 R4-C3 尚未修正；
  - 遠端 PR 狀態與 CI Jobs 已獨立核對。
- **審查限制**：ChatGPT 沒有獨立重跑完整 Firebase Emulator、Playwright、正式 OAuth、正式 Firebase，也沒有做官方假日資料的逐日核對或截圖的視覺驗收。上述 GitHub Actions 與 Claude Code 的測試**不是** ChatGPT 的獨立實測。

## 合併後驗證

| 項目 | 結果 |
|---|---|
| PR #12 狀態 | MERGED（closed、merged=true） |
| 遠端 main | `7c6012f`；內容與 `b7f58ef` 相同（`git diff b7f58ef origin/main` 沒有差異） |
| main push CI | run 46795663006 三個 job success |
| 正式建置與測試建置隔離 | 通過（main CI：「建置檢查通過：3 個檔案不含測試注入點」「測試建置檢查通過：注入模組 e2e-hooks-…js」） |
| 國定假日批次匯入 | 仍未啟用：main 的 `web/src/data/holidays.js` 115 學年度 `verified: false`、`checkedAt: null`、`sources: []` |
| 正式憑證與真實資料 | 沒有：`check:safety` 通過（241 個追蹤檔案）；只用 `demo-` Emulator 與 `example.test` 虛構資料 |

## 已知限制與剩餘風險

- DATA-HOL-115：官方清單尚未核對，REV-036-R4-C3 尚未修正；批次匯入停用，老師逐日加入例外日。
- 「已重新讀取」只代表送出後讀到過一次，不代表之後其他裝置沒有再修改。
- Google 彈出視窗、正式 OAuth、正式 Firebase 沒有自動化測試（Q-09 正式環境演練）。
- D-52 跨分頁登出的剩餘風險；D-51 heartbeat 與 Q-14 資料處理說明待辦。
