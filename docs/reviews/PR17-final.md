# PR #17 M6-01 規格覆蓋與基線盤點：最終核准與合併紀錄

## 1. 版本與狀態（A. Merge Completion Report）

| 項目 | 值 |
|---|---|
| PR | #17（`claude/m6-01-baseline` → `main`） |
| 風險等級 | L1（D-67） |
| Previous Reviewed Head | `070b0978e18423e428f8002327bc1d57e6ac1d11` |
| Final Reviewed Head | `35dcae64be1da4f0ca39c82b31f9a7d9cef77042` |
| Base | `8d3a11ba2ac0790094412661531ae9459ffb0f3f` |
| 審查時的 CI Merge | `65e0fbd231788530212de2e88de08e6412508ffe`（CI run 47260079227） |
| 審查結論 | APPROVED — LIMITED DOCUMENT REVIEW（第 2 輪） |
| 負責人授權 | GRANTED — CONDITIONAL（2026-12-05） |
| 狀態 | **MERGED** |
| Merge commit＝`main` | `5d5660d48f5a1b5bf6d002ed73d115024caa0f1d`（2026-12-05 16:07:28 UTC；Claude 以 REST API 合併，指定 head SHA，一般 merge commit） |
| 內容核對 | parents＝`8d3a11b`、`35dcae6`；tree `d31b0c0` 與審查時的 CI merge `65e0fbd` 的 tree 相同 |
| `main` push CI | run 47540156152：三個 job 通過——145736380654 E2E 166/166；145736380921 Emulator・Rules 370/370・Data 73/73；145736380934 Lint・Unit 361/361・建置・安全檢查（321 個追蹤檔案）、正式建置不含注入點、測試建置含注入模組 |

### 1.1 合併前 Gate

| # | 項目 | 結果 |
|---|---|---|
| 1 | PR 為 OPEN | ✅ |
| 2 | Head＝`35dcae6` | ✅ |
| 3 | Base＝`8d3a11b`（`main` 沒有變動） | ✅ |
| 4 | CI Merge＝`65e0fbd` | ✅ |
| 5 | CI run 47260079227 三項檢查通過 | ✅ |
| 6 | 沒有衝突（`mergeable_state: clean`） | ✅ |
| 7 | 只有 10 份已審查的文件（+961／−8） | ✅ |
| 8～9 | main ruleset active；三項必要 CI | ✅ |
| 10 | 沒有繞過檢查（未使用 admin） | ✅ |
| 11 | DATA-HOL-115 停用（`holidays.js` 未變更） | ✅ |
| 12 | D-64 未實作 | ✅ |
| 13 | 沒有真實資料、正式憑證或未授權設定 | ✅（`check:safety` 通過；只改文件） |
| 14 | 後續 Gate 保留 | ✅ |

### 1.2 合併後驗證

PR MERGED、merge commit 與 `main` 一致、內容與 CI merge 相同、`main` CI 通過、建置隔離通過、安全檢查通過、**GitHub Pages 沒有重新啟用**（`has_pages: false`；這次合併沒有 Pages 執行）、**沒有建立或部署任何 Firebase 專案**、後續 Gate 沒有解除。

## 2. 兩輪獨立審查

| 輪次 | Reviewed Head | 結論 | 紀錄 |
|---|---|---|---|
| 第 1 輪 | `070b097` | REQUEST CHANGES — LIMITED DOCUMENT AND GOVERNANCE REVIEW | `PR17-review-1.md` |
| 第 2 輪 | `35dcae6` | APPROVED — LIMITED DOCUMENT REVIEW | 本文件 |
| 負責人 | `35dcae6` | OWNER AUTHORIZED — CONDITIONAL（2026-12-05） | 本文件 |

## 3. 最終清冊

| 項目 | 結果 |
|---|---|
| REV-051 | DOCUMENT FIX ACCEPTED（D-71 授權已確認；G-6 正確記為 PARTIAL；**不代表 G-6 通過**） |
| REV-052 | CLOSED（IT-01、03、14、22、24、26、28 與矩陣的規格核准；**IT-01～IT-28 尚未執行**） |
| REV-053 | FEASIBILITY ANALYSIS ACCEPTED（負責人選擇方案 B，只規劃；D-73 NOT RUN／BLOCKED） |
| REV-054 | BASELINE ACCEPTED — SECURITY DISPOSITION PENDING（D-70 OPEN — MONITORING） |
| Excel E6 預期修正 | CLOSED |
| M6-04 量測方法 | ACCEPTED |
| D-72 Excel 實機樣本 | NOT RUN |
| M6 整合驗收 | NOT RUN |
| Q-09 | NOT RUN |
| Q-14 | PENDING |

## 4. 負責人決策

- **D-71**（維持 2026-12-04 方案 A）：暫時公開（不是永久）；D-31 暫緩；Pages 停用；main ruleset 與三項 CI；禁止真實資料、正式憑證與敏感內容；正式部署或使用真實資料前重新核對。G-6 未核對項目不因合併而豁免。
- **D-70**（維持方案 A）：A＋D 分階段；不授權接受漏洞剩餘風險。
- **D-76**（2026-12-05）：iPad 實機環境採**方案 B**（獨立 Firebase 測試專案），**只授權規劃**；不授權建立專案、啟用 Authentication 或 OAuth、開啟 Firestore、部署任何網站、修改程式或安全設定、開啟付費方案、使用真實資料。
- **D-77**（2026-12-05）：合併與 Gate B 採方案 A：PR #17 先完成文件合併；**Gate B 須待 G-6 必要核對完成，或剩餘事項經負責人明確重新定案後，另行取得正式開工授權**。本次沒有預先授權 Gate B。

## 5. 證據來源（不混稱）

| 來源 | 內容 |
|---|---|
| GitHub CI | run 47260079227（PR）、47540156152（`main` push） |
| Claude（作者） | 合併前後的 `gh api` 核對、tree 比對、`main` CI 摘要 |
| ChatGPT 第 2 輪 | 遠端 PR metadata、Head／Base／CI Merge、增量差異清冊、八份附件、相關 Rules、`e2e-hooks.js`、HANDOFF／SPEC；audit JSON 計數、high 分類、tar 公告嚴重度計數、diff 行數。**沒有**重新安裝套件、重跑 CI、重跑 audit、完整可達性分析、Git 歷史稽核或 iPad 實機 |

## 6. Gate B 準備摘要（D. Gate B Readiness Summary）

| 條件（指令 §16） | 狀態 |
|---|---|
| 1. PR #17 正式合併 | ✅ `5d5660d` |
| 2. `main` CI 通過 | ✅ run 47540156152 |
| 3. M6-01 最終文件紀錄 | 本文件（在收尾文件 PR 中，待審查與合併） |
| 4. G-6 必要治理核對完成 | ❌ **PARTIAL**（`docs/reviews/G6-governance-checklist.md`：A Environments BLOCKED、B secrets PARTIAL、C Actions 權限 PARTIAL、D Apps UNVERIFIED、E Pages 歷史 UNVERIFIED、F 信箱 待決定、G 歷史稽核 PARTIAL） |
| 5. 或剩餘治理事項經負責人重新定案 | ❌ 尚未 |
| 6. 既有安全 Gate 維持 | ✅ |
| 7. M6-02＋M6-03 規格與範圍明確 | ✅（`M6-integration-test-plan.md` IT-01～IT-28，規格已核准、未執行） |
| 8. 負責人另行授權 Gate B | ❌ 未授權 |

**判定：G-6 PARTIAL／GATE B BLOCKED**——目前**不具備**提出 Gate B 開工申請的條件（第 4 或第 5 項未完成）。

Gate B 實作時應注意（規格已核准）：教師 Rules 授權與 ADMIN-CHECK 分開；依頁面與業務作用域驗收班級隔離；IT-14 證明兩個命令基於相同 `expectedVersion`；區分合法依序成功與錯誤競爭覆蓋；舊工作階段的讀取、收據查詢與提交分開計數；以伺服器資料驗證、不以成功訊息代替；不因測試缺口修改正確的安全行為；新增測試同步工具時維持正式與測試建置隔離。發現既有缺陷時另列（問題／反例／影響範圍／風險分級／最小修正方案／回歸驗收），取得授權後才實作。

## 7. 後續 Gate（全部保留）

DATA-HOL-115（停用）；REV-039、REV-036-R4-C3；D-64；REV-043；D-51；D-52；D-62；D-65 Unicode；D-70（OPEN — MONITORING）；D-71／G-6（PARTIAL）；D-72（NOT RUN）；D-73（NOT RUN／BLOCKED）；Q-09；Q-14。

## 8. 收尾文件（本 PR）

`docs/reviews/PR17-final.md`（本文件）、`docs/reviews/G6-governance-checklist.md`（B. G-6 治理清單）、`docs/plans/M6-test-project-plan.md`（C. 方案 B 前置規劃，PLANNING ONLY）、HANDOFF（D-76、D-77、狀態、交接紀錄、M6 風險分級文字依 D-67 更新）、M6 前置計畫（「已授權並開工」改為條件式授權的措辭）、相依安全基線（tar 的初步分類不是完整不可達證明）。

本文件的狀態是作者的紀錄，不代表 ChatGPT 對本收尾 PR 的審查結果。
