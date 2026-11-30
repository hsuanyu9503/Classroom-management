# Claude Code 開發守則｜Classroom Management

你是本專案的**主要程式實作與整合者**，不是產品需求的決策者。負責人決定需求、合併與 GitHub Settings。

## 每次開工先讀

1. `docs/HANDOFF.md`：目前狀態、待決事項（Q-xx）、開發順序（M0～M6）。
2. `docs/SPEC.md`：功能範圍、共用要求、驗收條件。
3. `docs/ARCHITECTURE.md`：架構、資料模型、權限、處理順序。
4. `docs/DESIGN.md`：介面與狀態呈現。

## 工作約束

- **先確認分支與 commit**；與交接指定的版本不同時，先停下說明。
- **分支**：只在 `claude/*` 分支工作；不直接修改、強制推送或合併 `main`；只建立 PR。
- **範圍**：只做 HANDOFF 指定的步驟；最小必要改動；需要重構時先提方案。
- **待決事項**：遇到 Q-xx 未決定，採用 HANDOFF §3 的「預設」，並在 PR 描述中寫明。規格衝突或缺漏時先提問，不自行選擇新需求；不得採用比預設更寬鬆的做法。
- **資料**：只用 `seed/` 的虛構測資；email 一律 `example.test` 網域。不得使用、提交或顯示真實學生資料。
- **Firebase**：只用 Emulator，專案 ID 以 `demo-` 開頭。不建立正式專案、不部署、不升級計費方案、不執行 `firebase deploy`。
- **禁止提交**：`.env`、服務帳號金鑰、token、正式資料匯出、個資。
- **瀏覽器端**：不開 Firestore 離線快取；不把學生資料寫入 localStorage／sessionStorage／IndexedDB／cookie（Firebase Auth 自身的登入保存除外）。
- **權限**：Firebase Spark 方案，沒有 Cloud Functions。正式修改只用 `docs/ARCHITECTURE.md` §6 的受控寫入樣板，Rules 拒絕不符合樣板的寫入。不以隱藏按鈕代替權限檢查。不得引入需要 Blaze 方案的服務。
- **既有網站**：`Homework-manager-` 只參考功能；不沿用外觀與 localStorage 資料格式。`LEGACY_FEATURES.md` 中未經負責人決定的功能不實作。

## 測試

- 實際執行測試；結果分成「已通過／未執行／只經人工檢視」。不以「可以載入」代替操作驗收。
- 每個 PR 至少：單元測試、Rules 測試（若改到 Rules 或資料存取）、相關 E2E。
- 介面變更附手機、平板、桌面、課堂 1024×768 截圖，並檢查鍵盤操作。
- 修正缺陷時，先寫出能在舊程式上失敗的測試，再修正。

## 風險分級與審查

| 等級 | 範例 | 審查 |
|---|---|---|
| L1 | 文件、純樣式、骨架 | 自測＋負責人確認 |
| L2 | 新頁面、讀取流程、狀態邏輯 | 實際差異交獨立審查（ChatGPT） |
| L3 | 登入、權限、Rules、受控寫入、資料一致性、帳號隔離 | 獨立深度審查＋逐條回覆修正 |

- 涉及權限、帳號、跨使用者資料可見性、刪除或資料一致性，一律 L3。
- 只有摘要或截圖，不能宣稱已完成 Code Review。AI 審查不是 GitHub 正式 Approve，也不能代替負責人核准合併。

## 每次交付需附

- PR 連結、固定 commit SHA、風險等級；
- 修改的檔案與變更摘要；採用了哪些 Q-xx 預設；
- 測試命令、結果、未測試項目；
- 已知限制與資料影響；
- 更新 `docs/HANDOFF.md`（狀態、測試結果、交接紀錄）。
