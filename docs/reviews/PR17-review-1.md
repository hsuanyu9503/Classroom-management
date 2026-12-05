# PR #17 第 1 輪 L1 獨立文件審查：逐項修正回覆

- Reviewed Head：`070b0978e18423e428f8002327bc1d57e6ac1d11`（Base `8d3a11b`，CI Merge `c3d5842`，CI run 47248744156）
- 審查結論：REQUEST CHANGES — LIMITED DOCUMENT AND GOVERNANCE REVIEW；合併未授權；M6-02＋M6-03 未授權
- 負責人補充決策（2026-12-04）：**D-71 方案 A**（暫時維持公開）、**D-70 方案 A**（A＋D 分階段）、**iPad 只做安全可行性評估**（不修改程式）
- 編號：REV-051～REV-054 沿用審查暫編（接續 PR #15 的 REV-050）
- 本輪只改文件；沒有修改程式、Rules、測試、套件、lockfile、建置設定或 Settings；沒有執行任何 iPad 候選方案

---

## REV-051｜D-71 與儲存庫治理

- **Finding**：第一版把 G-6 記為完成、M6-01 START GATE 記為 PASS，但 Environments、連接器權限、公開歷史內容與 Pages 歷史發布內容都沒有驗證；D-71 的負責人授權來源也需要確認。
- **Owner Decision**：D-71 方案 A（2026-12-04 正式確認）：暫時維持公開（不是永久授權）；D-31 暫緩、不刪除；維持 Pages 停用、main ruleset 與三項必要 CI；禁止真實資料、正式憑證與敏感內容；正式部署或使用真實資料前重新核對。
- **Document Fix**：
  - `M6-01-baseline.md` 開工 Gate 改記：D-71 CONFIRMED、公開設定 CONSISTENT、Pages 停用與 CI ruleset 有作者證據、其餘 UNVERIFIED → **G-6 PARTIAL**，**不宣告完整的 M6-01 START GATE PASS**（保留第一版的寫法並加註更正，不回填驗證或日期）。
  - §3.1 已驗證／未驗證分列。
  - §3.2 新增負責人手動確認清單（項目／目前證據／未確認原因／風險／負責人待辦）。
  - D-71 的決策文字更新。
  - HANDOFF D-71、§1 狀態，M6 前置計畫的定案註記同步更新。
- **Evidence**：
  - `gh api` 讀取結果：`private:false`、`visibility:public`、`has_pages:false`；ruleset `protect main` active、三項必要檢查、`strict:false`、必要核准 0、bypass actors 空。
  - Environments、Pages、Actions permissions、installation API 被擋或無法使用。
  - **另做部分歷史掃描**：19 個遠端分支、93 個 commit 的 478 個文字 blob，私鑰、服務帳號、API key、token、硬寫密碼的樣式 0 件。
  - **發現**：16 個經 GitHub 合併的 merge commit 作者欄位是負責人的個人 `gmail.com` 信箱（公開可見；文件中不列出信箱）。
- **Remaining Risk**：樣式掃描不是完整稽核；Pages 停用不能收回已發布或已被存檔的內容；ruleset 不強制其他帳號核准（仍須 ChatGPT 審查與負責人授權）。
- **Resolution Status**：負責人決策已確認；作者修正完成；手動清單待負責人處理；待第 2 輪複驗。

## REV-052｜整合測試規格補強

- **Finding**：
  - IT-01 要求每一步都以教師身分讀取，不符合 Rules（events、auditLog、revisions 不開放讀取；收據只能單筆 get）。
  - IT-03 的全頁斷言與 D-35（教師課表包含多個班）衝突。
  - IT-14 的「同時點擊」不能保證兩個命令有相同的 `expectedVersion`，且用詞像是不同教師共用班級。
  - IT-01 重新整理、IT-22、IT-24、IT-26、IT-28 的定義不精確。
  - 矩陣沒有分開「既有測試結果」與「需求覆蓋」。
- **Owner Decision**：無（規格修正）。
- **Document Fix**（`M6-integration-test-plan.md`、`W1-A-requirements-traceability.md`）：
  - 新增 §0：教師身分讀取與 ADMIN-CHECK 依 `firestore.rules` 分表；事件、稽核、revision 以 ADMIN-CHECK 核對，並另外斷言教師讀取被拒；不放寬 Rules。
  - IT-01：12a／12b 分開正常重新整理與有 `cmPendingAtUnload` 標記的重新整理（D-50）；步驟 14 的核對依讀取權限分開。
  - IT-03：改為依頁面作用域驗收（C1、C3、R1、R2、S1、S2 各自的正確方向）；S1 可以合法顯示多個任教班級。
  - IT-14：改為「同一教師帳號的兩個獨立 client」；新增 §2.1 同步控制（以既有 `holdSubmit`／`releaseAll` 確保兩個命令都已凍結且 `expectedVersion` 相同），以及依序完成的合法對照測試；新的同步工具留待 Gate B 授權後評估。
  - IT-22：分開記錄讀取回呼、實際 SDK 讀取、`queryReceipt`、`submit`、晚到結果。
  - IT-24：同目標同版本保留、同目標不同版本失效、不同目標不沿用。
  - IT-26：依 D-43、D-51、D-52 核對內容、來源與保存目的。
  - IT-28：依每種命令的實際資料模型核對 `operationId`、`expectedVersion`、`previousVersion`、`currentVersion` 的關係；不要求所有文件同一個 `version` 欄位；名冊依 `meta/roster`。
  - 矩陣：新增 §0.1 狀態總表（既有測試是否執行／既有結果／需求覆蓋／M6 整合驗收／Q-09／證據層級）；F-08 統一為「同一教師帳號的兩個獨立 client」。
- **Evidence**：`firestore.rules` 第 548～575 行（收據 get 限本人、list 拒絕；events、auditLog `read: false`）、各 revisions `read: false`；`web/src/ui/app.js` 的 `PENDING_MARK`／`after-reload` 條件；`test/data/submit.test.js` 的兩個 `owner()` client。
- **Remaining Risk**：IT 規格仍待 Gate B 實作驗證；同步控制若既有注入不足，需要新的測試工具（另行授權）。
- **Resolution Status**：作者修正完成；待第 2 輪複驗。

## REV-053｜iPad 實機安全可行性

- **Finding**：第一版寫「同網段開發機＋Emulator」即可，與現行設定矛盾（Vite 與 Emulator 只綁 127.0.0.1、`LOCAL_HOSTS` 只允許本機、iPad 的 localhost 是 iPad 自己）。
- **Owner Decision**：先做安全可行性評估，不授權修改程式；D-73（iPad 實機是 RC 必要條件）維持。
- **Document Fix**（`M6-device-compatibility-plan.md` §2，`M6-01-baseline.md` §11）：
  - §2.1 現行技術限制。另外發現兩項：
    - (1) 寫入的 ID 來自 `crypto.randomUUID()`，只有安全來源（HTTPS 或 localhost）才有，以 `http://區域網路位址` 開啟時**所有寫入都會失敗**；
    - (2) Firestore SDK 13.4.0 的 `connectFirestoreEmulator` 只有 Cloud Workstations 網域才用 HTTPS，網頁改 HTTPS 時，連 Emulator 的 `http://` 會被當成混合內容擋下。
  - §2.2 三個候選方案，各列技術架構、可行性、所需變更、安全風險、安全契約影響、Safari 限制、成本、清理、風險等級、授權需求：
    - **A1**：區域網路＋HTTP＋測試專用模式；L3；代表性有限。
    - **A2**：區域網路＋HTTPS 本機 CA＋TLS 代理；L3；需在 iPad 安裝與移除根憑證。
    - **B**：獨立授權的測試專案或 Q-09 演練；不改程式，需要負責人授權部署與正式 OAuth。
  - §2.3 禁止方案；§2.4 建議；iPad 驗收維持 BLOCKED。
  - Excel E6：改為依實際解析值驗收（A 文字、B 數字但仍合法＝警告與核對、C 不合法＝擋下），並記錄 Excel 存的值。
- **Evidence**：`vite.config.js`（`host: '127.0.0.1'`）、`firebase.json`、`config/firebase-config.emulator.json`、`web/src/firebase/config.js`（`LOCAL_HOSTS`、`mustUseDemo`）、`web/src/firebase/init.js`（`http://` Auth Emulator、`signInWithPopup`）；SDK 原始碼 `connectFirestoreEmulator`（`ssl: isCloudWorkstation(host)`）；`crypto.randomUUID` 的使用位置（`commands.js`、`roster.js`、`pages.js`、`roster-pages.js`）。
- **Remaining Risk**：Auth Emulator 彈出視窗、非安全來源下 Firebase Auth 的行為、Safari 對本機 CA 的處理，都只是分析，需要實測；所有方案都需要負責人另行授權。
- **Resolution Status**：負責人決策已確認；作者評估完成；iPad 驗收 BLOCKED；待第 2 輪複驗。

## REV-054｜D-70 相依套件安全

- **Finding**：只有 production audit 的完整 JSON；完整 audit（含 devDependencies）只有數量；production 以外的 high（`tar` 等）沒有分析；處置策略待負責人決定。
- **Owner Decision**：D-70 方案 A（A＋D 分階段）：維持現有 SDK、追蹤上游、不立即 overrides、不 `--force`、RC 前重新分析並決定。**不是剩餘風險接受**。
- **Document Fix**（`W1-A-dependency-security-baseline.md`）：
  - 開頭記錄 D-70 方案 A 與狀態 **OPEN — MONITORING / RC SECURITY DISPOSITION PENDING**。
  - §2.1 完整 audit 重新執行：日期、Node、npm、SHA、相依數；6 個 high 的表格（安裝版本、範圍、直接相依、直接公告、相依鏈）；14 個 moderate 的來源。
  - §5 執行入口清冊：CI 的 `npm ci`／`re2` install script、各 CI job 的命令、動態載入。
  - §7 開發環境 high 的分析。
  - §8 A＋D 分階段契約（M6-01／M6-02～M6-05／M6-06）。
- **Evidence**：`PR17-r1-npm-audit-all.json`、`PR17-r1-npm-audit-prod.json`（2026-12-04T03:30:29Z、Node v22.23.5、npm 10.9.9、`8d3a11b`；數量與第一版相同：all 6 high／14 moderate，prod 4 high）；`npm ls tar --all`；`firebase-tools`、`node-gyp`、`re2` 的 `package.json`；`firebase-tools` 的 `tar` 使用位置。
  - **`tar` 7.5.24**（dev）：19 份公告都是解開或解析不受信任的 tar 檔。
  - `firebase-tools` 只在 App Hosting 部署建立 tar（本專案不部署）；`node-gyp` 只在 `re2` 預先編譯二進位下載失敗時解開 nodejs.org 的標頭檔。
  - 修補需要 tar 8（`firebase-tools` 與 `node-gyp` 都宣告 `^7`），沒有範圍內的修補。
  - 初步分類：低、不需要立即處置。
- **Remaining Risk**：grpc-js 與 tar 都沒有範圍內的上游修補；可達性分析是作者的初步分析；M6-06 須重新核對並由負責人決策。
- **Resolution Status**：負責人策略已確認；作者分析完成；OPEN — MONITORING；待第 2 輪複驗。

## 其他修正

- **M6-04 量測方法**（`M6-01-baseline.md` §5.3）：讀寫次數不預設為固定常數；分開記錄正常基準、異常結果、重複差異與原因、SDK 呼叫與實際文件讀寫、Rules 存取估算。
- **HANDOFF**：交接紀錄。

## 狀態說明

本文件的 Resolution Status 是作者的修正狀態，不代表 ChatGPT 複驗結果；沒有任何項目標為 CLOSED。
