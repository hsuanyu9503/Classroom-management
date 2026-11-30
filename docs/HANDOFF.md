# HANDOFF｜目前狀態、待決事項與開發順序

> 最近更新：2026-11-30　｜　這是最新狀態快照，不是聊天紀錄。每次交付後更新。

## 1. 目前狀態

- 儲存庫 `hsuanyu9503/Classroom-management`：M0 骨架已合併（`main` `048e9e8`，PR #1）。**M1**（seed＋`firestore.rules`＋Rules 測試，L3）在 `claude/m1-rules`，等待獨立深度審查與負責人確認。
- 收斂了三個來源（§5）的功能、規格與驗證結果，改為「Google 登入＋Firebase」的單一儲存庫架構（`docs/ARCHITECTURE.md` §1）。
- 已決定採用 Firebase Spark，寫入改為 Rules 驗證（§3.1）。
- 管理工作已決定（D-03～D-09）。
- 部署模式已決定（D-10）。
- W1 範圍已決定（D-11）。W1-A 可開始實作（M0～M6 依 W1-A 範圍）。
- W1-B 作業管理的規則已全部決定（D-12～D-22）。
- W1-C 點名與請假的規則已全部決定（D-23～D-30）。
- 下一步：M1 送獨立深度審查（L3）→ 負責人確認合併 → M2 資料存取層。Q-18（課堂工具）、Q-06（其他舊功能）邊做邊討論。

## 2. 文件地圖

| 文件 | 內容 |
|---|---|
| `CLAUDE.md` | 開發守則（每次開工先讀） |
| `docs/SPEC.md` | 功能總表、共用要求、W1 頁面與流程、送出規則、驗收條件 |
| `docs/ARCHITECTURE.md` | 架構、資料模型、權限、請假更正處理順序、技術選擇、測資 |
| `docs/DESIGN.md` | 視覺 tokens、版面、各頁面與送出狀態、無障礙、視覺驗收清單 |
| `docs/LEGACY_FEATURES.md` | 既有網站功能盤點與去留（待負責人填寫） |
| `docs/HANDOFF.md` | 本文件 |

## 3. 決定與待決事項

### 3.1 已決定（2026-11-30）

| # | 決定 | 影響 |
|---|---|---|
| D-00 | 優先使用 **Firebase Spark（免費）方案** | 不使用 Cloud Functions、Cloud Storage、受管備份、排程；見 ARCHITECTURE §2 |
| D-01 | 寫入改為「網頁寫入＋Security Rules 驗證」，取代 Functions；架構決策 C 修訂為「正式修改只能經 Rules 驗證的受控寫入樣板」 | ARCHITECTURE §6 |
| D-02 | 接受「被 Rules 拒絕的嘗試無法留下稽核紀錄」 | 稽核只記錄成功的操作 |
| D-03 | 使用範圍：負責人與少數同事，**也可能給外校朋友使用** | 不以「學校」為單位設計 |
| D-04 | 負責人只當**平台管理者**（白名單、停用帳號）；**每位老師一個個人空間**；已開通的老師自己建班 | ARCHITECTURE §4、§8 |
| D-05 | 兩層權限：**班級擁有者**（建班者）＋**教學角色**（建班時選導師或科任；科任填科目） | ARCHITECTURE §5.1 |
| D-06 | 平台管理者**看不到**班級資料 | 沒有任何管理者讀取路徑 |
| D-07 | 第一次設定、緊急還原、班級移轉用**本機管理程式** | ARCHITECTURE §8 |
| D-08 | 名冊來源：學校系統匯出的 Excel／CSV，以及手動貼上 | ARCHITECTURE §8 第 4 點 |
| D-09 | 讓外校老師放入真實學生資料前，先提供**資料處理說明** | Q-14 改為必要前置 |
| D-11 | **W1 範圍**：地基（登入、白名單、建班、名冊）＋邀請成員＋作業管理＋點名與請假；分 W1-A／B／C 三段 | SPEC §4 |
| D-12 | 補交：缺交後註記「已補交」＋日期，不新增狀態 | SPEC §4.5 |
| D-13 | 科任可登記、修改自己科目的作業；導師的作業科任只能看 | SPEC §4.5、ARCHITECTURE §5.1（待補 capability） |
| D-14 | 請假與作業：不自動改狀態，改為提醒 | SPEC §4.5 |
| D-15 | 缺交判定採做法 C：畫面即時判定＋有修改權者開頁時正式寫入 | SPEC §4.5 |
| D-16 | 上課日曆每位老師設定一次，套用到他所有的班 | SPEC §4.5 |
| D-17 | 批改時間預設下一上課日 12:00，可修改 | SPEC §4.5 |
| D-18 | 自動轉缺交時跳過請假中的學生，只顯示提醒 | SPEC §4.5 |
| D-19 | 批改日依班級擁有者的日曆；批改時間用登記者自己的設定 | SPEC §4.5 |
| D-20 | 作業欄位沿用舊版＋可自訂繳交期限；五種繳交狀態 | SPEC §4.5 |
| D-21 | 導師對科任的作業只能看 | SPEC §4.5 |
| D-22 | 保留學生個別紀錄、總覽統計、作業完成率、作業小組與搜尋 | SPEC §4.5 |
| D-23 | 點名狀態：出席／請假／缺席，可附註遲到（第幾節到）、早退（第幾節走） | SPEC §4.6 |
| D-24 | 每天點名一次，只有導師能點名 | SPEC §4.6 |
| D-25 | 請假單獨登記，點名只提示、不自動改寫 | SPEC §4.6 |
| D-26 | 請假時段：全天／上午／下午／指定節次；可事後更正 | SPEC §4.6 |
| D-27 | 節次依星期設定，放在擁有者的上課日曆中 | SPEC §4.6 |
| D-28 | 點名頁預先帶入請假，老師確認後才寫入 | SPEC §4.6 |
| D-29 | 半天或部分節次請假：當日記出席＋自動附註，統計另計 | SPEC §4.6 |
| D-30 | 統計：當日人數、個人累計、紀錄查詢、匯出 Excel | SPEC §4.6 |
| D-31 | 儲存庫：`hsuanyu9503/Classroom-management`，改為**私人**（負責人在 Settings 變更） | — |
| D-32 | 先開工 W1-A，課堂工具與其他舊功能邊做邊討論 | §4 |
| D-33 | M0 的四個取捨全部同意（佔位 Rules、執行時讀取設定檔、安全檢查與 ESLint 限制、提前加入 E2E） | PR #1 |
| D-34 | **名冊讀取：W1-A 只有擁有者能讀**；`roster.read` 維持不啟用，受邀成員在 W1-A 看不到名冊；SPEC R1「受邀成員依角色唯讀」延到 W1-B／C 再開 | ARCHITECTURE §3、§5.1 |
| D-35 | **收據讀取：不存在的收據對已開通帳號回「不存在」**（交易第 1 步需要）；已存在的收據仍需本人＋仍是成員；畫面把「不存在」與「無權限」顯示為同一狀態 | ARCHITECTURE §6 |
| D-10 | **部署模式 A、B 都支援，外校優先 B**：負責人與同校同事共用負責人的專案（A）；外校朋友各自建立 Firebase 專案自架（B） | ARCHITECTURE §10 |

### 3.2 待討論（負責人指定，近期討論）

| # | 事項 | 目前預設 |
|---|---|---|
| Q-18 | 課堂工具哪些值得留下 | 不實作 |
| Q-06 | 既有網站功能的去留與批次（`docs/LEGACY_FEATURES.md`） | 全部不實作 |

### 3.3 其他待決（有預設，可先依預設進行）

| # | 事項 | 預設（決定前） | 建議 | 需要時點 |
|---|---|---|---|---|
| Q-02 | 讀取：client 直接讀（Rules 檢查） | 採用 | Spark 下唯一可行做法 | — |
| Q-03 | 資料模型簡化：`principals/{uid}`、`classes/{cid}/members/{uid}`、收據改存命令欄位 | 採用 | 採用 | W1 前 |
| Q-04 | 共用裝置：登入保存在瀏覽器或關閉分頁即登出 | 保存在瀏覽器 | iPad 多人共用時改為關分頁即登出＋閒置登出 | W1 前 |
| Q-05 | 前端加入 Vite 建置步驟 | 採用 | 採用 | M0 |
| Q-07 | （併入 Q-20）點名狀態與假別的中文名稱；名冊顯示姓名已決定（D-11） | — | — | — |
| Q-08 | Firestore 區域 | Emulator 不需要 | `asia-east1`（建立後不可改） | 建立正式專案時 |
| Q-09 | 正式專案（Spark）、部署位置（Firebase Hosting 或 GitHub Pages）、網域、App Check | 不建立、不部署 | 另立部署批次 | W1 之後 |
| Q-10 | 正式色票 | 暫定 tokens | 負責人操作後決定 | 任何時候 |
| Q-11 | 分支保護（`main` 需 PR、禁止強制推送）、是否沿用 ChatGPT 獨立審查 | `main` 需 PR；L2／L3 送審 | 負責人在 Settings 設定 Ruleset | M0 前 |
| Q-13 | 舊儲存庫的處理 | 保留不動，唯讀參考 | 加註後封存 | 任何時候 |
| Q-14 | 資料處理說明（誰保管資料、專案擁有者看得到什麼、各校規定由使用者確認、保存與刪除） | 不使用真實資料 | 部署前撰寫（D-09） | 部署前 |

**沿用的既有決定**：後端 Firebase；架構決策 A（班級精確授權）、B（敏感請假資訊分離）、C（依 D-01 修訂）；既有網站只參考功能（基準 `cdaf91e`）；「沒有權限」與「不存在」相同；請假不自動改寫點名；送出結果規則（SPEC §4.3）。

## 4. 開發順序（W1-A）

| 步驟 | 內容 | 風險 | 完成條件（SPEC §5） |
|---|---|---|---|
| M0 ✅ PR #1 | 專案骨架：`package.json`、Vite、`firebase.json`（`demo-classroom-management`，Auth／Firestore Emulator）、Firebase 設定檔外部化（ARCHITECTURE §10）、ESLint、CI（不部署） | L1 | `npm run dev` 開空白頁；CI 綠燈 |
| M1 🔍 審查中 | seed＋`firestore.rules`：授權函式、白名單、個人空間、建班、邀請、名冊、受控寫入樣板＋Rules 單元測試 | L3 | 第 14 項；每條規則有允許與拒絕案例；`get()` 次數在上限內 |
| M2 | 資料存取層：受控寫入樣板、收據查詢、錯誤對應、測試注入點（回應遺失、額度用完）＋單元測試 | L3 | 第 8–11 項的資料層部分 |
| M3 | 登入與帳號：A1–A4、帳號列、登出與換帳號清除、E1–E3、P4 送出結果元件（移植 ver.Next `web/app.js` 的狀態機） | L3 | 第 1、2、12、13、15 項 |
| M4 | 使用者名單（M1 頁）、我的班級、建班、班級設定、邀請與接受 | L3 | 第 3、4、6、7 項 |
| M5 | 名冊與匯入（Excel／CSV／貼上） | L2 | 第 5 項 |
| M6 | E2E 全部＋四種尺寸截圖＋DESIGN §6 清單 | L2 | 全部；結果分「已通過／未執行／只經人工檢視」 |

W1-B（作業）在 W1-A 完成後接續：M7 Rules＋資料層、M8 日曆與批改時間、M9 作業清單與登記（含自動轉缺交）、M10 學生紀錄與總覽、M11 E2E。W1-C（點名與請假）接續：M12 Rules＋資料層（含 `leaveCoverage` 一致性）、M13 節次設定、M14 請假紀錄、M15 今日點名（導師）與出缺席（科任）、M16 統計與匯出、M17 E2E。

**可移植的參考程式**（只參考邏輯）：

| 來源 | 檔案 | 用途 |
|---|---|---|
| `Classroom-Manager-ver.Next` `7958af3` | `web/app.js` | 凍結操作、送出狀態、衝突後鎖定、收據查詢、完成後重新讀取 |
| 同上 | `web/index.html`、`web/style.css`、`web/tokens.css` | W1 版面與樣式 |
| 同上 | `test/e2e.mjs` | 驗收項目的測試寫法 |
| `class-management-next` `754e3a1` | `poc/stage2/src/api/commit.mjs`、`poc/stage2/src/authz.mjs` | 寫入檢查順序與授權步驟（改寫為 Rules 與資料層） |
| 同上 | `poc/stage1/fixtures/canonical-fixtures-v1.0.json` | 虛構測資 |
| 同上 | `docs/stage2/S2B1-*.md` | 後續批次的資料模型與權限依據 |

## 5. 來源與固定版本

| 儲存庫 | Commit | 狀態 | 取用內容 |
|---|---|---|---|
| `hsuanyu9503/Homework-manager-` | `cdaf91ec280ed31a9e307bd665487356dc552539` | 既有網站 v2.103 | 功能盤點（LEGACY_FEATURES） |
| `hsuanyu9503/Classroom-Manager-ver.Next` | `7958af3f0bf1130206a1b9e5250a6de722f1e589` | W1 本機版，PR #5 審查通過（Reviewed Head `93e3837`） | SPEC §4 送出規則、11 項驗收、DESIGN、介面 |
| `hsuanyu9503/class-management-next` | `754e3a1c0ec674e57ff36d4af7b45b959f448e5b` | 技術驗證 PoC；受控寫入 API 固定版本 `1e20989` | 資料模型 v0.7、授權 v0.7、存取矩陣 v0.5、B4 寫入語意、fixtures |

## 6. 從先前專案帶過來的已知限制與風險

- **Emulator 不等於正式環境**：Emulator 的 Firestore 交易用鎖（約 2 秒逾時），正式環境是樂觀並行；衝突與競爭的行為要在正式專案另外驗證（Q-09 之後）。
- **同一個 SDK 實例讀取被拒後不會自動恢復**（M1 Emulator 實測）：權限改變後（例如剛接受邀請）再讀同一文件仍被拒，新實例才正確。M2／M3 要處理，並在正式環境確認。
- **Rules 無法檢查座號重複與學生／在籍一一對應**：由網頁端（M5）檢查；只影響擁有者自己的資料。
- **seed 名冊不是原 fixtures**：M1 無法存取 `class-management-next`，名冊為重新產生的虛構資料（`seed/data.js` 有註記）；取得權限後再替換。
- **節次未處理**（上游 G-4）：請假更正只改 `dayPart`，`periodRefs` 不重算。
- **請假適用提示**（上游 G-1／G-4）、**投影去識別**（G-9）、**敏感備註**（G-10、D-06、D-15）：都還沒有規則，不實作。
- **先前的驗證結果都是 `UNATTESTED`**：B4 的寫入語意在 Emulator 與 hosted 上與契約一致，但不是正式 PASS；本儲存庫的測試要自己重新證明，不能沿用先前的結果。
- **瀏覽器端 Firebase 設定值**（apiKey 等）不是秘密，但正式環境仍需 App Check 與 Rules 保護；不要把服務帳號金鑰放進儲存庫。
- **Spark 額度**：超過每日免費額度時，當日其餘操作會失敗直到重置；每批功能須附讀寫量估算（ARCHITECTURE §2.1）。
- **Rules 是唯一防線**：沒有伺服器程式可以補救，Rules 測試的完整度直接決定安全性。

## 7. 測試結果

### M1（`claude/m1-rules`，2026-11-30，本機 Node 22＋Firestore Emulator）

| 項目 | 命令 | 結果 |
|---|---|---|
| Rules 測試 | `npm run test:rules` | 已通過 121/121（允許與拒絕案例；含第 14 項全部類型、收據讀取、批次上限） |
| 突變檢查（手動） | 逐一弱化 12 條規則重跑 | 7 條被測試抓到；5 條未被抓到，都是重複防線（另一條規則已擋下同樣竄改），見 PR |
| 單元測試 | `npm run test:unit` | 已通過 23/23（含 seed 不變條件） |
| Emulator smoke＋seed 載入 | `npm run test:emulator-smoke` | 已通過（6 個 Auth 帳號、86 份文件） |
| Lint、安全檢查、建置 | `npm run lint`、`check:safety`、`build` | 已通過 |
| E2E | — | 未執行（M1 沒有介面變更；沿用 M0 E2E） |
| 正式環境 Rules 行為 | — | 未執行（Q-09 之後） |

### M0（`claude/m0-scaffold` `9a10a45`，2026-11-30，本機 Node 22）

| 項目 | 命令 | 結果 |
|---|---|---|
| 安全檢查 | `npm run check:safety` | 已通過 |
| Lint | `npm run lint` | 已通過 |
| 單元測試 | `npm run test:unit` | 已通過 18/18（設定驗證、安全檢查） |
| 建置 | `npm run build` | 已通過（bundle 大小警告，來自 Firebase SDK） |
| Emulator smoke | `npm run test:emulator-smoke` | 已通過（Auth／Firestore 啟動，未登入讀取被拒） |
| E2E | `npm run test:e2e` | 已通過 6/6（四種尺寸、無水平溢出、storage 為空、沒有假按鈕） |
| CI | GitHub Actions | 見 PR #1 |
| 截圖 | `docs/screenshots/m0/` | 只經人工檢視 |
| Rules 單元測試 | — | 未執行（M1） |

**M0 的取捨（待負責人確認，詳見 PR #1）**：`firestore.rules` 暫為全部拒絕；Firebase 設定在執行時讀取 `firebase-config.json`（開發時 Vite 固定提供 Emulator 設定，build 不輸出）；加入儲存庫安全檢查與禁止瀏覽器 storage 的 ESLint 規則；`@playwright/test` 固定 `1.63.0`。

## 8. 交接紀錄

| 日期 | 從 → 到 | 內容 |
|---|---|---|
| 2026-11-30 | 負責人 → Claude | 以三個儲存庫為參考，重新建立儲存庫；Claude 負責收斂交接文件，實作透過 Claude Code |
| 2026-11-30 | Claude → 負責人 | 建立 `CLAUDE.md`、`README.md`、`docs/` 六份文件；待決 Q-01～Q-14 |
| 2026-11-30 | 負責人 → Claude | D-00 採用 Spark；D-01 同意 Rules 驗證寫入；D-02 接受拒絕不留稽核；Q-15、Q-16、Q-06 稍後討論 |
| 2026-11-30 | Claude | ARCHITECTURE 改為 Spark 版（A1.1）；SPEC、CLAUDE.md、HANDOFF 同步 |
| 2026-11-30 | 負責人 → Claude | Q-15 管理工作：D-03～D-09；部署模式另議（Q-17） |
| 2026-11-30 | Claude | ARCHITECTURE §4、§5、§8、§9 改為個人空間＋兩層權限＋白名單 |
| 2026-11-30 | 負責人 → Claude | D-10 部署模式 A、B 都支援，外校優先 B |
| 2026-11-30 | 負責人 → Claude | D-11 W1＝地基＋邀請＋作業＋點名請假；課堂工具另議 |
| 2026-11-30 | Claude | SPEC §2、§4、§5 改寫為 W1-A／B／C |
| 2026-11-30 | 負責人 → Claude | D-12 補交註記；D-13 科任作業權限；D-14 請假改提醒 |
| 2026-11-30 | 負責人 → Claude | D-15 缺交判定做法 C；D-16 日曆每位老師一份；D-17 批改時間 12:00；D-18 請假跳過 |
| 2026-11-30 | 負責人 → Claude | D-19～D-22 作業規則收尾 |
| 2026-11-30 | Claude | SPEC §4.5 完成；ARCHITECTURE §4.1.1 作業資料模型 |
| 2026-11-30 | 負責人 → Claude | D-23～D-30 點名與請假 |
| 2026-11-30 | Claude | SPEC §4.6 完成；ARCHITECTURE §4.1.2 點名與請假資料模型 |
| 2026-11-30 | 負責人 → Claude | D-31 使用 `Classroom-management`（改私人）；D-32 先開工 |
| 2026-11-30 | Claude | 文件推上 `main` 作為初始 commit；下一步 M0（`claude/*` 分支、PR） |
| 2026-11-30 | Claude Code | M0 骨架完成（`claude/m0-scaffold`，PR #1，L1）；採用 Q-05、Q-04、Q-09 預設；本機測試全部通過，等待 CI 與負責人確認 |
| 2026-11-30 | 負責人 → Claude Code | PR #1 合併；M0 取捨全部同意（D-33）；開始 M1 |
| 2026-11-30 | 負責人 → Claude Code | M1 開工時提出兩個規格衝突：名冊讀取 → D-34；收據讀取 → D-35 |
| 2026-11-30 | Claude Code | M1 完成（`claude/m1-rules`，L3）：`firestore.rules`、seed、Rules 測試 121 項；ARCHITECTURE A1.2；等待獨立深度審查 |
