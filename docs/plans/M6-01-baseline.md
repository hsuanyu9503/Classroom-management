# M6-01｜規格覆蓋與基線盤點

> 風險等級：L1（只有文件與唯讀分析；D-67）。分支 `claude/m6-01-baseline`，由 `main` `8d3a11b` 建立。
> 授權：負責人 2026-12-04「PR #16 正式合併與 M6-01 開工指令」方案 A（M6-01 GRANTED — CONDITIONAL；M6-02～M6-06 NOT GRANTED）。
> 開工 Gate（同指令 §10）：PR #16 合併 ✅（`8d3a11b`）、`main` CI ✅（run 47241655771）、M5 收尾 ✅、G-1～G-10 定案 ✅（§2）、G-6 治理核對：**部分完成**（§3）。
> 〔紀錄更正，PR #17 第 1 輪審查 REV-051〕本文件第一版寫「G-6 ✅ → M6-01 START GATE — PASS」。依審查，G-6 中的 Environments、連接器權限、公開歷史內容與 Pages 歷史發布內容仍未驗證，因此改記為：
> - **D-71 負責人決策：CONFIRMED**（2026-12-04 第一次口頭決定「先維持公開方案繼續製作」；同日 PR #17 第 1 輪審查指令正式確認方案 A）。
> - 公開設定與最新決策：**CONSISTENT**；Pages 停用、CI ruleset：**有作者證據**。
> - Environments、連接器權限、歷史敏感內容、Pages 歷史內容：**UNVERIFIED**（§3.2 負責人手動清單）。
> - **G-6：PARTIAL**；M6-01 的文件工作在負責人方案 A 的授權下進行（不視為其餘治理條件已豁免）；**完整的 M6-01 START GATE 不宣告 PASS**，待 §3.2 完成後依證據判定。
> 本工作包沒有修改任何程式、Rules、測試、套件或建置設定。

相關文件：
- `docs/reviews/W1-A-requirements-traceability.md`：需求追蹤矩陣（F-01～F-15、UI-01～UI-04、NF-01～NF-07、安全 Gate、決策分類）。
- `docs/reviews/W1-A-dependency-security-baseline.md`：相依套件安全初步分析（G-5）。
- `docs/plans/M6-integration-test-plan.md`：M6-02＋M6-03 的測試規格（只有規格，沒有測試程式）。
- `docs/plans/M6-device-compatibility-plan.md`：Excel 實機樣本（G-7）與 iPad 實機（G-8）的驗收準備。

## 1. 基線鎖定

| 項目 | 值 |
|---|---|
| `main` | `8d3a11ba2ac0790094412661531ae9459ffb0f3f`（PR #16 merge；parents `01aaa44`、`61b5ae4`） |
| `main` CI | run 47241655771（push）三個 job 通過：144734080672 Emulator・Rules・資料層、144734081237 Lint・單元・建置・安全、144734081390 E2E |
| 測試基線（CI） | Unit 361、Rules 370、Data 73、E2E 166 |
| Node.js | CI：`actions/setup-node` `node-version: 22`；本機分析：v22.23.5 |
| Firebase JS SDK | `firebase` 13.4.0（`@firebase/firestore` 4.20.0） |
| Firebase Admin／Tools | `firebase-admin` 14.5.1、`firebase-tools` 15.37.0、`@firebase/rules-unit-testing` 6.0.0 |
| Firestore Emulator | `cloud-firestore-emulator-v1.22.0.jar`（專案 `demo-classroom-management`） |
| Playwright | `@playwright/test` 1.63.0（Chromium） |
| Excel 解析 | `read-excel-file` 9.3.17（MIT，D-58） |
| 建置工具 | Vite 8.4.0 |
| 建置體積（`npm run build`） | `index-*.js` 706.00 KB（gzip 215.30 KB）；`browser-*.js`（Excel，動態載入）66.61 KB（gzip 18.86 KB）；`index-*.css` 9.76 KB（gzip 2.48 KB）；`index.html` 1.08 KB |
| 既有安全限制 | HANDOFF §6（Emulator 與正式環境差異、D-51、D-52、D-62、D-65 Unicode、名冊讀取成本、Rules 是唯一防線…） |

### 1.1 測試清冊（靜態計數：檔案中的 `it(`／`test(`；迴圈展開後以 CI 數字為準）

| 類別 | 檔案（項目數） |
|---|---|
| Unit（24 檔） | account 7、calendar 22、data-core 16、data-flow 16、firebase-config 11、m3-ui 12、repo-safety 7、review-pr12-r1 20、review-pr12-r2 15、review-pr12-r3 8、review-pr15-r1 26、review-pr15-r2 19、review-pr4 21、review-pr4-r2 13、review-pr4-r3 25、review-pr6-r1 17、review-pr6-r1-config 5、review-pr6-r2 12、roster-m5 16、seed 6、server-reads 6、session 13、session-m4 6、session-m5 4 |
| Rules（15 檔） | calendar 14、classes 12、emulator-ternary 3、happy 8、identity 25、limits 6、matrix 2、receipts 11、review-pr2 28、roster 14、schedule 23、student-number 7、template 34、upsert 2、upsert-all 1 |
| Data（9 檔） | calendar 6、measure-30-r1 1、measure-30-r2 1、review-pr15-r2 5、review-pr4 13、review-pr4-r2 11、roster-m5 6、sequence 7、submit 16 |
| E2E（18 檔） | dist-e2e 3、isolation 3、login 7、m4 11、m5 15、production 2、results 11、review-pr12-r1 10、review-pr12-r1b 6、review-pr12-r1c 3、review-pr12-r2 9、review-pr12-r3 3、review-pr15-r1 10、review-pr15-r1b 14、review-pr15-r2 11、review-pr6 16、review-pr6-r2 6、viewports 6 |

測試數量不是規格覆蓋率；覆蓋情形見需求追蹤矩陣。

## 2. 負責人正式決策（2026-12-04，G-1～G-10 全數採審查建議）

正式編號依 HANDOFF §3.1 的清冊接續（D-65 之後）：

| 決策 | 對應 | 內容 |
|---|---|---|
| **D-66** | G-1 鍵盤驗收 | W1-A 的鍵盤驗收採**實際存在的頁面與合法導覽**：登入（A1）、首次開通（A4）、建立班級（C2）、班級切換與設定（A2、C1、C3）、課表、調課、節次與日曆（S1～S3）、名冊、匯入與結果（R1、R2、P4）、平台管理者白名單（M1）、登出與錯誤畫面（A3、E1～E3）。不強制依頁面編號跳轉。DESIGN §6 原有的 P1～P3 路徑屬 W1-C，保留到該階段；W1-A 不提前實作 W1-C |
| **D-67** | G-2 風險等級 | M6 整體以 L3 規劃與整合安全審查；M6-01 L1、M6-02 L2（與 M6-03 合併送審時 L3）、M6-03 L3、M6-04 L2（限量測）、M6-05 L2、M6-06 L1～L2。涉及權限、帳號隔離、Rules、受控寫入、交易、資料一致性或 SDK 安全行為的修正一律 L3。M6-01 發現需要程式變更的問題先提缺陷報告，不混入 L1 文件 PR |
| **D-68** | G-3 效能門檻 | 先量測基線再提出門檻；目前**沒有**最大載入時間、操作延遲、每日讀取預算、建置體積或記憶體上限，不得自行設為發布 Gate。M6-01 只定義量測方法（§5），M6-04 量測並提出建議 |
| **D-69** | G-4 主程式體積 | Vite 500 KB 提示不直接視為效能失敗；先量測冷啟動、重複載入、解析、初始化與主要操作反應時間。不授權程式碼拆分、Firebase SDK 拆分策略、資料讀取架構變更，也不提高 Vite 的警告門檻 |
| **D-70** | G-5 相依漏洞 | M6-01 提前做初步分析（見安全基線文件），M6-06 完成最終驗收；RC 前須完成處置或取得負責人對有證據的剩餘風險的正式決定。不得 `npm audit fix --force`，不得擅自升降級或替換 Firebase SDK。**2026-12-04 PR #17 第 1 輪：負責人確認方案 A（A＋D 分階段）**：維持現有 SDK、追蹤上游修補、不立即採用 overrides、RC 前重新分析並決定；**這是處置策略，不是剩餘風險接受**（狀態 OPEN — MONITORING / RC SECURITY DISPOSITION PENDING） |
| **D-71** | G-6 儲存庫治理 | 原決定維持 D-31（私人）並列為 M6 開工 Gate；負責人 2026-12-04 改為「暫時維持公開」，同日 PR #17 第 1 輪審查指令**正式確認方案 A**：接受目前公開；D-31 暫緩、不刪除；維持 Pages 停用、main ruleset 與三項必要 CI；維持禁止真實學生資料、正式憑證與其他敏感內容進入儲存庫；**正式部署或使用真實學生資料前重新核對治理與 D-31**；這不是永久公開授權；Claude 不修改 Settings。未驗證項目見 §3.2 |
| **D-72** | G-7 Excel 樣本 | 由負責人提供以 Microsoft Excel 實際存出的虛構名冊樣本；Claude 負責解析、相容性與回歸驗收。其他軟體的樣本只能作補充，不得稱為 Excel 樣本；不得使用真實資料；樣本未提供前不得標 PASS |
| **D-73** | G-8 iPad 實機 | iPad 實機驗收是 W1-A RC 的**必要條件**（Safari、直向與橫向、觸控、虛擬鍵盤、表單與焦點、檔案選取與名冊匯入、P4、班級切換、登出與帳號隔離、無水平溢出）。Playwright 的尺寸模擬不能取代；環境未具備時標 NOT RUN 或 BLOCKED，不得自行部署正式 Firebase |
| **D-74** | G-9 名冊成本 | 允許成本優化評估與方案比較；**不**授權反正規化、全域學號／姓名索引、跨批次持久快取、新資料模型、強一致交易鎖或弱化 D-44／D-65。需要優化時另提方案、成本效益、風險與回歸，由負責人確認 |
| **D-75** | G-10 教師操作說明 | 採儲存庫中的獨立文件；不新增站內說明頁或其他業務功能；正式說明在 M6-06，M6-01 先確認範圍（§8） |

## 3. G-6 治理核對（Claude 唯讀）

### 3.1 已驗證與未驗證

| 項目 | 2026-12-04 讀取結果 | 判定 |
|---|---|---|
| 可見性 | `gh api repos/...`：`private:false`、`visibility:public`（PR #16 合併前後與負責人處理後都相同） | **CONSISTENT**（D-71 方案 A：暫時公開；不是永久授權） |
| GitHub Pages（停用） | 負責人處理後 `has_pages:false`；最後一次 `pages build and deployment` 是 run 47240101465（`8d3a11b`，01:01 UTC），之後（含 PR #17 的推送）沒有新的 Pages 執行 | **作者證據：已停用** |
| GitHub Pages（來源設定與歷史發布內容） | `repos/.../pages`、`pages/builds/latest` API 被擋；歷史上 2026-12-01～12-04 每次 `main` push 都發布過（以 Jekyll 建置文件） | **UNVERIFIED** |
| Ruleset「protect main」 | `enforcement: active`；規則：deletion、non_fast_forward、pull_request（`required_approving_review_count: 0`）、**required_status_checks：三個 CI job**（負責人新增；`strict_required_status_checks_policy: false`）；`bypass_actors: []` | **作者證據：符合**。不強制其他帳號核准，所以仍須遵守：ChatGPT 獨立審查、負責人正式合併授權、指定 Head SHA、Base 與有效 CI 核對、不繞過檢查 |
| Branch protection（舊式 API） | `branches/main/protection` 回 404（沒有使用舊式保護；**不代表 ruleset 不存在**） | — |
| CI | `ci.yml` 在 PR 與 push 執行；PR #16 合併後的 push CI 延遲約 14 分鐘才開始，最後通過 | 可執行 |
| Environments | `repos/.../environments` API 被擋 | **UNVERIFIED** |
| 連接器權限（Claude、ChatGPT、Actions） | `installation`、`actions/permissions` API 無法使用；只知道 Claude 能讀寫本儲存庫的 PR 與 CI、CI 能執行 | **UNVERIFIED** |
| 歷史敏感內容（檔案內容） | `check:safety` 只檢查目前追蹤的檔案。另做**部分**唯讀掃描：所有分支（19 個遠端分支、93 個 commit）的 710 個 blob 中 478 個文字 blob，以樣式搜尋私鑰、服務帳號 JSON、Google API key、GitHub／Slack／AWS token、硬寫的密碼或 key：**0 件**；`example.test` 以外的 email 網域只有 `package-lock.json` 中第三方套件作者的信箱與測試中的大寫 `Example.test` | **部分證據**（樣式掃描不是完整稽核；沒有掃描已刪除的分支、PR 的未合併 ref、Actions 紀錄或 Pages 產物） |
| 歷史敏感內容（commit 中繼資料） | 16 個經 GitHub 合併的 merge commit 的作者欄位是負責人的個人 `gmail.com` 信箱（GitHub 以操作帳號的信箱記錄；公開儲存庫任何人都看得到）。本文件不列出信箱 | **需負責人決定**（§3.2） |

### 3.2 負責人手動確認清單

| 項目 | 目前證據 | 未確認原因 | 風險 | 負責人待辦 |
|---|---|---|---|---|
| Environments | 無 | API 被擋 | 若有含 secrets 的 environment，公開儲存庫的 workflow 可能誤用 | Settings → Environments：確認沒有 environment，或沒有 secrets |
| Actions secrets 與權限 | `ci.yml` 不使用 secrets（`permissions: contents: read`） | API 被擋 | 公開儲存庫的 fork PR 不會取得 secrets，但仍應確認沒有多餘的 secrets | Settings → Secrets and variables → Actions：確認為空或只有必要項目；Settings → Actions → General 的 fork PR 核准設定 |
| 連接器權限 | Claude 可讀寫 PR／CI | API 無法列出 | 權限過大或過小 | 個人 Settings → Applications → Installed GitHub Apps：Claude、ChatGPT 只限本儲存庫或必要範圍 |
| Pages 歷史發布內容 | `has_pages:false`；過去發布的是 `main` 的文件 | Pages API 被擋 | 已發布的文件可能被快取或存檔（停用不能收回） | 確認過去發布內容只有文件與虛構資料；接受或另行處理 |
| commit 中的個人信箱 | 16 個 merge commit 的作者是個人 gmail | 這是 GitHub 端的紀錄，Claude 無法修改 | 公開可見的個人信箱 | 個人 Settings → Emails：勾選「Keep my email addresses private」（之後的網頁操作改用 noreply 信箱；既有 commit 不會改變）；是否接受既有紀錄由負責人決定 |
| 完整歷史稽核 | §3.1 的部分掃描 | 沒有專用工具與全部 ref | 漏掉非樣式化的敏感內容 | 決定是否需要以專用工具（例如 secret scanning 警示頁）另做稽核；Security → Secret scanning 是否有警示 |
| D-31 重新核對時點 | D-71 方案 A（暫時公開） | — | — | 正式部署或使用真實學生資料前，重新核對儲存庫治理與 D-31 |

以上完成前，G-6 維持 PARTIAL；API 受限不視為自動豁免。

## 4. 規格來源與狀態分類

逐項核對 CLAUDE.md、SPEC、ARCHITECTURE、DESIGN、HANDOFF、M0～M5 審查紀錄（`docs/reviews/PR2`～`PR15-final`）、D-01～D-75、REV 與後續 Gate。分類結果見需求追蹤矩陣 §5；摘要：

- **已實作**：SPEC §4.1 的 W1-A 頁面全部有入口；15 種受控寫入命令都有資料層測試。
- **已定案但未實作**：W1-B（D-12～D-22）、W1-C（D-23～D-30、D-34）、D-56／REV-043、D-64；Q-14 的資料處理說明。
- **已接受剩餘風險**：D-02、D-51、D-52、D-62 跨班競態；D-65 Unicode 組合字元（NON-BLOCKING FOLLOW-UP）。
- **延後**：DATA-HOL-115（國定假日批次匯入停用中）、Q-09。
- **未授權**：W1-B、W1-C、M6-02～M6-06 的實作。

## 5. M6-04 量測方法（D-68、D-69、D-74；本工作包不執行量測）

### 5.1 情境

| 類別 | 情境 |
|---|---|
| A 新教師初始化 | 第一次登入（A4）→ 建 2 個班 → 學期 → 節次 → 課表 10 格 → 匯入 30 人 |
| B 日常 | 冷啟動進入首頁；重複載入；讀班級與今天的課；切換班級；開名冊；改 1 格課表；調整 1 個座號；重新讀取 |
| C 名冊負載 | 15、30、60、200 人（D-60 上限）× 有學號／沒有學號／混合 × 空班／已有同等人數／已有其中 1/3 停用 |
| D 異常 | 回應遺失後查詢；版本衝突後重新讀取；同帳號恢復續傳；結束這次匯入後重新規劃；跨分頁（兩個 context） |
| E 環境 | Chromium（Playwright）、iPad Safari（實機，D-73）；網路：本機不限速、Playwright 模擬慢速（例如 1.6 Mbps／150 ms）——**不是**真實行動網路 |

人數是量測情境，不是新的班級人數限制。

### 5.2 量測項目與方法

| 項目 | 方法 | 記錄方式 |
|---|---|---|
| 用戶端讀取 | 沿用 MEASURE-30 的 `countReads`（單份 1、查詢 N 份計 N、0 份計 1）；E2E 情境改以測試注入的計量 | Emulator 實測 |
| Rules 文件存取 | 依 `firestore.rules` 推算每種命令的上限（M5 名冊為每批 9＋每人 2） | 理論推算 |
| 實際寫入 | 以 Admin SDK 計算新增的文件（current、收據、事件、稽核、revision） | Emulator 實測（ADMIN-CHECK） |
| 提交與查詢次數 | 測試注入的 `ioCount()` | Emulator 實測 |
| 載入與操作時間 | Playwright `performance` API（Navigation Timing、`performance.mark`）；冷啟動（新 context、無快取）與重複載入分開 | 本機瀏覽器實測；不代表 iPad 或正式網路 |
| 建置體積 | `npm run build` 的檔案大小與 gzip；正式建置的模組清單 | 實測 |
| 記憶體（必要時） | Chromium `performance.memory`／CDP heap 快照 | 本機實測；只作比較 |
| Spark 額度 | 讀 50,000、寫 20,000／日；以 A～D 的實測加總推算 | 理論推算；**不是正式計費** |

### 5.3 重複與統計

- 每個時間類項目在同一台機器重複至少 5 次（冷啟動每次新的 browser context），報告中位數與最大值。
- 〔PR #17 第 1 輪修正〕讀寫次數**不預設是固定常數**：可能因 SDK 重試、版本競爭、額外的伺服器讀取、收據查詢、工作階段變化與重新讀取而不同。分開記錄：正常情境的基準、異常情境的結果、重複量測之間的差異與原因、SDK 呼叫次數與實際文件讀寫的區別、Rules 文件存取估算。
- 每次量測記錄 `main` SHA、Node、瀏覽器版本、機器資訊、是否同時有其他工作負載。
- Emulator 計量、本機瀏覽器實測、理論推算、待正式環境確認的數字分開列；保留 MEASURE-30、-R1、-R2，不覆蓋。
- 量測結果只提出**建議**門檻（D-68）；名冊成本若需要優化，只提方案比較（D-74）。

## 6. M6-02＋M6-03 建議驗收範圍

詳見 `docs/plans/M6-integration-test-plan.md`。重點：
- 一條從白名單到名冊與重新登入的完整教師旅程（伺服器資料核對）。
- 補足需求追蹤矩陣標示「部分覆蓋」的項目：F-07（R1／S1 的切換殘留）、F-08（同一教師帳號的兩個獨立 client 真正並行）、F-09（其他表單的雙擊）、F-10（其他命令的回應遺失）、F-12（名冊、課表網址的 E1 一致性）、F-13（看過名冊與課表後的 storage 與畫面）。
- M4 獨立格子序列與 M5 保守停止序列在同一工作階段中的對照。
- 已接受的剩餘風險（D-52、D-62）與已保證的行為分開列出。
- 只新增測試；發現缺陷依 §9 程序另案。

## 7. 歷史規格一致性修正（本 PR）

| 位置 | 修正 |
|---|---|
| HANDOFF §4.1 REV-020 | 移除「目前以同座號＋同姓名辨識，M5 須改為 D-44」的現在式描述，改為 M5 已實作的 D-44、D-62、D-65 契約，舊做法標為歷史 |
| HANDOFF §4.1 REV-010 | 加上「依序停止」條目：第一個未完成的批次停住後面所有批次（REV-046 方案 A）；結束這次匯入只取消從未凍結的批次 |
| HANDOFF §7 M5 初版測試結果 | 「第 2 批座號被占用＝衝突、其他批完成」標為**第一版行為，已由 REV-046 方案 A 取代**（M6 的驗收以保守停止為準） |
| `docs/plans/M5-pre-implementation.md` §6 | 「目前以同座號＋同姓名…暫定做法」標為已由 M5 實作取代 |
| DESIGN §6 鍵盤路徑 | 依 D-66 改為 W1-A 的實際路徑；P1～P3 的原路徑保留給 W1-C |
| `docs/plans/M6-pre-implementation.md` | 加上 2026-12-04 定案紀錄（G-1～G-10、風險分級、五個 PR、G-5 提前、G-6、G-8、M6-01 授權、M6-02～M6-06 未授權）；原內容保留 |
| HANDOFF §3.1、§6 | 新增 D-66～D-75；D-31 註記由 D-71 暫緩；儲存庫公開的已知限制更新 |
| Q-14 | 不修改：部署前資料處理說明與真實資料使用前的 Gate 保留；M6-06 的文件草稿不等於 Q-14 完成 |

## 8. 教師操作說明的範圍（D-75，M6-06 撰寫）

- 位置：`docs/guide/`（建議）。
- 內容：登入與常用裝置（D-43）；建班與班級設定；學期、節次、日曆（國定假日批次匯入未啟用，逐日加入）；課表與調課；名冊（新增、停用、調整座號）；匯入（Excel／CSV／貼上、欄位對應、預覽、同名的選擇、數字學號的確認、分批與「結束這次匯入」）；送出結果（尚未確認、查詢結果、重新送出同一操作、衝突）；登出與換帳號；離線與額度用完；只能用虛構資料（Q-14 前）。
- 不新增站內說明頁或業務功能。

## 9. 本階段發現的問題（沒有修改程式）

M6-01 沒有發現需要立即修正的程式缺陷。下列是**測試覆蓋缺口**（不是已證實的缺陷），列入 M6-02／M6-03：F-07、F-08、F-09、F-10、F-12、F-13 的部分覆蓋；UI-01 的 M4／M5 尺寸測試無法在 CI 重現；UI-02 鍵盤路徑；UI-04 reduced-motion 與 44×44 沒有測試。

若 M6-02 以後發現缺陷：列出問題／可重現證據／影響範圍／風險分級／最小修正方案／回歸驗收／授權需求，取得授權後才修正。

## 10. 已知限制與後續 Gate（不因 M6-01 完成而解除）

DATA-HOL-115（`verified:false`、`checkedAt:null`、`sources:[]`）；D-64（W1-B Gate）；REV-043（W1-B／W1-C）；D-51、D-52；D-62（OWNER ACCEPTED）；D-65 Unicode（NON-BLOCKING）；Q-09（正式環境演練另行授權）；Q-14（資料處理說明、真實資料限制）；D-70 的相依漏洞處置（RC 前）；D-72 Excel 實機樣本、D-73 iPad 實機（RC 前）。

## 11. 需要負責人另行決定或提供

1. Microsoft Excel 存出的虛構樣本（D-72，規格見裝置與相容性計畫）。
2. iPad 實機與安全的測試環境（D-73）：〔PR #17 第 1 輪更正〕現行設定不能直接在 iPad 使用（HTTP 缺安全來源、HTTPS 遇混合內容、Emulator 與 `LOCAL_HOSTS` 只限本機）；候選方案 A1、A2（需要 L3 測試模式程式變更）與 B（獨立授權的測試專案或 Q-09）見 `docs/plans/M6-device-compatibility-plan.md` §2；需負責人選擇並授權，在那之前 iPad 驗收 BLOCKED。
3. 相依漏洞的處置方案（D-70，RC 前）。
4. Environments 與連接器權限的確認（G-6，API 無法讀取）。
5. M6-02＋M6-03 的開工授權（Gate B）。
