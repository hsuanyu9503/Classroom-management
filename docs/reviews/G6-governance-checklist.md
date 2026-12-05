# G-6 儲存庫治理核對清單（D-71）

> 狀態：**G-6 PARTIAL — OWNER VERIFICATION PENDING**（2026-12-05）。PR #17 合併**不會**把 G-6 改為 PASS。
> 依據：D-31（私人，暫緩）、D-71 方案 A（暫時公開，負責人 2026-12-04 確認、2026-12-05 維持）、`docs/plans/M6-01-baseline.md` §3。
> 本文件不包含任何秘密值、token、憑證或完整的個人信箱。
> 狀態用語：**VERIFIED**（有可重現的證據）、**UNVERIFIED**（沒有證據）、**PARTIAL**（部分證據）、**BLOCKED**（無法取得證據）、**OWNER ACCEPTED**（只限有明確授權者；本清單目前沒有任何項目屬於此類）。
> 「作者證據」＝Claude 以 `gh api` 等方式取得的唯讀結果；ChatGPT 的獨立核對另行記錄，不混稱。

## 0. 已有證據（作者，2026-12-05 再讀一次）

| 項目 | 讀取結果 | 狀態 |
|---|---|---|
| 可見性 | `visibility: public`、`private: false` | VERIFIED（與 D-71 一致） |
| Pages 目前狀態 | `has_pages: false`；PR #17 合併（`5d5660d`）後沒有新的 `pages build and deployment` 執行 | VERIFIED（目前停用） |
| Ruleset `protect main` | `enforcement: active`；deletion、non_fast_forward、pull_request（`required_approving_review_count: 0`）、required_status_checks（三個 CI job，`strict_required_status_checks_policy: false`）；`bypass_actors: []` | VERIFIED |
| CI | `ci.yml`：`permissions: contents: read`；PR 與 `main` push 執行；沒有部署步驟、沒有使用 secrets | VERIFIED（檔案內容） |

Ruleset 不強制其他帳號核准，所以合併仍須遵守：ChatGPT 獨立審查、負責人正式授權、指定 Head SHA、Base 與有效 CI 核對、不繞過檢查。

## 1. 核對清單

### A. Environments

| 欄位 | 內容 |
|---|---|
| 現有證據 | 無 |
| 核對方式 | `gh api repos/.../environments`（被代理擋下：「Access to this GitHub API path is not permitted through this proxy」） |
| 核對結果 | **BLOCKED** |
| 限制 | Claude 無法讀取 |
| 風險 | 若有 environment 帶有 secrets 或發布規則，公開儲存庫的 workflow 可能誤用 |
| 負責人待辦 | 儲存庫 **Settings → Environments**：確認是否有任何 environment（目前 `ci.yml` 沒有使用）；若有，確認沒有 deployment secrets、沒有未預期的保護或發布規則。只記錄「有／沒有」與名稱，不提供 secret 值 |

### B. Actions secrets 與 variables

| 欄位 | 內容 |
|---|---|
| 現有證據 | `ci.yml` 不引用任何 `secrets.*` 或 `vars.*` |
| 核對方式 | Secrets API 不在本工作環境可用範圍 |
| 核對結果 | **PARTIAL**（只知道 workflow 不使用） |
| 限制 | 無法列出既有的 secrets 名稱 |
| 風險 | 若存在正式 Firebase 憑證或不必要的 secrets，未來的 workflow 修改可能誤用 |
| 負責人待辦 | **Settings → Secrets and variables → Actions**（Repository 與 Environment 兩個分頁）：確認沒有正式 Firebase 憑證或其他不必要的 secrets；只回報名稱與用途，**不得**提供值 |

### C. Actions 權限

| 欄位 | 內容 |
|---|---|
| 現有證據 | `ci.yml` 宣告 `permissions: contents: read`；觸發條件只有 `pull_request` 與 `push`（`main`）；沒有 `pull_request_target`、`workflow_run` 或部署步驟 |
| 核對方式 | `actions/permissions` API 被擋 |
| 核對結果 | **PARTIAL**（workflow 檔案層級 VERIFIED；儲存庫層級設定 UNVERIFIED） |
| 限制 | 無法讀取儲存庫層級的預設權限與 fork PR 設定 |
| 風險 | 公開儲存庫的 fork PR 會執行 CI；若預設權限是 read/write 或允許不經核准執行，不受信任的程式碼可能取得寫入權限（目前 workflow 只宣告 read） |
| 負責人待辦 | **Settings → Actions → General**：(1) Workflow permissions 建議「Read repository contents and packages permissions」；(2) 「Allow GitHub Actions to create and approve pull requests」建議關閉；(3) Fork pull request workflows 建議「Require approval for first-time contributors」或更嚴格；(4) 確認沒有其他會發布或部署的 workflow |

### D. GitHub Apps 與連接器

| 欄位 | 內容 |
|---|---|
| 現有證據 | Claude 的工作階段可以讀寫本儲存庫的 PR、讀取 CI、合併 PR（PR #16、#17 的合併證明有寫入權限） |
| 核對方式 | `installation` API 無法使用（JWT 錯誤） |
| 核對結果 | **UNVERIFIED** |
| 限制 | 無法列出已安裝的 App 與其範圍 |
| 風險 | App 的儲存庫範圍或權限過大 |
| 負責人待辦 | 個人頭像 → **Settings → Applications → Installed GitHub Apps**：逐一 **Configure**，確認 Claude、ChatGPT 與其他 App 的 Repository access 只包含必要的儲存庫、權限符合用途；不再使用的 App 移除 |

### E. Pages 歷史內容

| 欄位 | 內容 |
|---|---|
| 現有證據 | 目前停用（`has_pages: false`）；2026-12-01～12-04 期間每次 `main` push 都發布過（`pages build and deployment` 的執行紀錄） |
| 核對方式 | `pages`、`pages/builds/latest` API 被擋 |
| 核對結果 | 現行狀態 **VERIFIED**（停用）；過去的發布來源、歷史部署產物、外部存檔或複製 **UNVERIFIED** |
| 限制 | 無法讀取 Pages 設定與歷史產物 |
| 風險 | 停用不能收回已發布、已被搜尋引擎快取或第三方存檔的內容；依過去的建置方式，發布內容應只有儲存庫的文件（虛構資料） |
| 負責人待辦 | 確認過去的發布來源（分支與資料夾）；必要時以搜尋引擎或網頁存檔服務查看是否有快取；決定接受或另行處理 |

### F. 電子郵件隱私

| 欄位 | 內容 |
|---|---|
| 現有證據 | 16 個經 GitHub 合併的 merge commit 的作者欄位是負責人的個人 `gmail.com` 信箱（本文件不列出信箱） |
| 核對方式 | `git log --all --format=%ae` 依網域分類（只統計，不輸出信箱） |
| 核對結果 | **VERIFIED（發現）** |
| 限制 | 既有 commit 不會因設定變更而改變；改寫歷史**未授權** |
| 風險 | 公開儲存庫中任何人都看得到該信箱 |
| 負責人待辦 | (1) 個人 **Settings → Emails**：勾選「Keep my email addresses private」，並考慮「Block command line pushes that expose my email」；(2) 之後在網頁上合併 PR 會改用 noreply 信箱（合併後檢查一次）；(3) 決定是否接受既有公開紀錄，或另行處理（改寫 Git 歷史需要另行授權，且無法收回已被複製的內容） |

### G. 歷史安全稽核

| 欄位 | 內容 |
|---|---|
| 現有證據 | 部分樣式掃描（2026-12-04）：19 個遠端分支、**93 個 commit**（掃描當時）、710 個 blob、其中 478 個文字 blob；私鑰、服務帳號 JSON、Google API key、GitHub／Slack／AWS token、硬寫的密碼或 key：**0 件** |
| 93／94 的差異 | 掃描在 `35dcae6` 提交**之前**執行（93 個 commit）；證據包中的計數在提交之後重新計算（94）；PR #17 合併後為 95。`35dcae6` 只有文件，沒有在掃描範圍內 |
| 核對方式 | `git rev-list --all --objects` ＋ 樣式搜尋（只輸出檔名與件數） |
| 核對結果 | **PARTIAL** |
| 限制 | 沒有涵蓋：已刪除的 refs、未合併的 PR refs（`refs/pull/*`）、Actions 紀錄與 artifacts、Pages 歷史產物、非文字檔（圖片、`.xlsx`、`.jar`）、樣式無法涵蓋的敏感內容 |
| 風險 | 漏掉非樣式化或在上述範圍內的敏感內容 |
| 負責人待辦 | (1) **Security → Secret scanning**（公開儲存庫預設可用）：查看是否有警示；(2) 決定是否需要以專用工具做完整歷史稽核；(3) 若發現敏感內容，停止相關發布，另行處置，不在一般證據中重複揭露 |

## 2. 仍需負責人決定

1. A～G 的手動核對結果（只回報狀態與名稱，不提供秘密值）。
2. F：既有公開信箱紀錄是否接受。
3. G：是否需要完整歷史稽核。
4. 依 D-71：正式部署或使用真實資料前重新核對治理與 D-31。

**目前沒有任何治理風險被接受**（沒有 OWNER ACCEPTED 項目）。G-6 完成或由負責人明確重新定案之前，Gate B 不能提出開工申請（`docs/reviews/PR17-final.md` §6）。
