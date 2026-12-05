# iPad 實機環境方案 B｜獨立 Firebase 測試專案前置規劃

> 狀態：**PLANNING ONLY — IMPLEMENTATION AND DEPLOYMENT NOT AUTHORIZED**
> 依據：負責人 2026-12-05 選擇方案 B（只授權規劃，D-76）；D-73（iPad 實機是 W1-A RC 必要條件）；`docs/plans/M6-device-compatibility-plan.md` §2。
> 本文件**沒有**建立任何 Firebase 或 Google Cloud 專案、沒有啟用 Authentication 或 OAuth、沒有開啟 Firestore、沒有部署 Hosting 或 Pages、沒有修改程式或安全設定、沒有開啟付費方案、沒有使用真實資料。

## 1. 三層環境

| 層 | 用途 | 專案 | 資料 | 登入 | 現況 |
|---|---|---|---|---|---|
| 1. 本機開發與 Emulator | 開發、Unit／Rules／Data／E2E、CI | `demo-classroom-management`（只在 Emulator） | 虛構 seed | Auth Emulator；E2E 以測試注入的模擬憑證 | 使用中（不變） |
| 2. 雲端測試專案（方案 B） | D-73 iPad 實機、只能在雲端確認的行為 | 新專案，例如 `cm-test-xxxx`（**不得**以 `demo-` 開頭；名稱與正式專案明確區分，例如含 `test`） | **只有虛構資料** | 真正的 Google OAuth（正式安全契約） | 尚未建立（未授權） |
| 3. 未來正式使用專案 | 實際教學使用（Q-09 之後） | 另一個專案 | 真實資料（Q-14 完成之後） | 真正的 Google OAuth | 尚未建立（未授權） |

### 1.1 程式與設定的對應（依現行程式，不修改）

| 需求 | 現行程式能否支援 | 說明 |
|---|---|---|
| 以設定檔指定專案 | **可以** | 網頁在執行時讀取 `firebase-config.json`（`web/src/firebase/config.js` `CONFIG_URL`）；程式碼中沒有專案 ID；正式建置不輸出設定檔，由部署步驟產生（ARCHITECTURE §10-1） |
| 非 `demo-` 專案的驗證 | **可以** | `validateFirebaseConfig`：非 `demo-` 專案不得設定 `emulators`；正式建置（`mustUseDemo` 為 false）接受非 `demo-` 專案 |
| 使用與正式相同的已審查程式 | **可以** | 雲端測試使用**正式建置**（`npm run build`），不是 E2E 測試建置；`check:bundle` 已保證正式建置沒有測試注入點（REV-021）；E2E 的模擬登入不會進入雲端環境 |
| 使用相同的已審查 Rules 與索引 | **可以** | `firestore.rules`、`firestore.indexes.json`（部署哪一個 commit 的版本須在部署授權時指定） |
| 不放寬現有契約 | 維持 | `demo-`、`LOCAL_HOSTS`、正式設定驗證都不修改；`seed/load.mjs` 拒絕非 `demo-` 專案（保留，不能用來初始化雲端專案） |

### 1.2 現行程式**不能**直接支援、需要另外變更的項目

| 項目 | 原因 | 建議 | 風險等級 |
|---|---|---|---|
| 部署工具 | ARCHITECTURE §10-2 規劃的 `npm run deploy -- --project <id>` **尚未實作**（W1 不部署） | 另提「部署工具」變更計畫：部署前檢查設定檔與目標專案一致、Rules 測試通過、只部署指定 commit；不自動部署 `main` | L3（部署與 Rules 發布） |
| 第一位平台管理者的初始化 | ARCHITECTURE §10-3 規劃的本機管理程式 `admin init` **尚未實作**；`platformAdmins/{uid}` 與 `allowlist.platformAdmin = true` 只能由本機管理程式寫入（D-38） | 另提「admin init」變更計畫（Admin SDK、只寫指定的管理者、寫入前確認目標專案） | L3（權限） |
| `firebase-config.json` 的產生 | 部署時產生、不提交（ARCHITECTURE §10-1） | 併入部署工具 | 同上 |

以上變更都需要負責人另行授權；本規劃不實作。

## 2. Spark 與費用

### 2.1 已確認的官方規格（2026-12-05 從 `https://cloud.google.com/firestore/pricing` 取得）

- Firestore 免費額度（Standard edition）：儲存 1 GiB、文件讀取 50,000／日、寫入 20,000／日、刪除 20,000／日、對外傳輸 10 GiB／月。
- 「Quotas are applied daily and reset around midnight Pacific time.」
- 「Firestore allows exactly one free database per project.」
- 「If you need more quota, you must enable billing for your Google Cloud project.」
- TTL 刪除、PITR、備份、還原、複製沒有免費額度（需要開啟計費）。

### 2.2 待驗證（本工作環境無法連到 `firebase.google.com` 與 `docs.cloud.google.com`）

下列項目**不從記憶填寫**，在負責人授權建立專案之前，須由負責人或在可連線的環境核對當時的官方文件：

| 項目 | 需要確認的內容 |
|---|---|
| Spark 方案可用的服務 | Authentication（Google 登入）、Cloud Firestore、Firebase Hosting 是否不需要綁定付款方式 |
| Spark 超過額度的行為 | 是停止服務（當日失敗）還是計費（本專案的 E3 畫面假設是當日失敗） |
| Hosting 額度 | 儲存與傳輸上限；預設網域（`*.web.app`、`*.firebaseapp.com`）與 HTTPS；preview channel 是否可用與到期時間 |
| Authentication 限制 | Spark 的每日登入或使用者數限制；Google 登入是否需要升級 Identity Platform |
| 專案數量 | 每個帳號可以建立的專案數（配額）與決定方式；建立專案是否需要付款方式 |
| Firestore 位置 | 建立後不能更改（HANDOFF Q-08 的既有說法；需要以官方文件確認）；建議 `asia-east1` |

**不得**自行開啟計費或要求綁定付款方式；費用與限制確認後由負責人決定。

### 2.3 用量估算（依既有量測，Emulator 計量，不是正式計費）

MEASURE-30-R2：一次 30 人匯入的用戶端讀取 209～919 次、寫入 100 份。iPad 實機旅程（§7）預估每輪少於 5,000 次讀取、1,000 次寫入（推算，執行時實測）；在 §2.1 的免費額度之內。

## 3. Hosting 候選（尚未定案）

| 候選 | HTTPS | Google OAuth | 發布控制 | 存取限制 | 與正式環境 | 清理 |
|---|---|---|---|---|---|---|
| **Firebase Hosting（測試專案的預設網域）** | 有（待驗證：預設提供） | `authDomain` 與 Hosting 同專案；授權網域自動包含預設網域（待驗證） | 由部署工具手動部署指定 commit；不自動部署 `main` | 網站公開可達，但**只有白名單帳號能登入與讀寫**（Rules）；網址不公開宣傳 | 不同專案，資料與帳號完全分開 | 停用 Hosting 或刪除專案 |
| Firebase Hosting preview channel | 有（待驗證） | 需要把 preview 網域加入授權網域（待驗證） | 可設定到期（待驗證） | 同上；到期後自動失效 | 同上 | 到期或手動刪除 |
| GitHub Pages | 有 | 需要把 `*.github.io` 加入授權網域；跨網域的 OAuth 彈出視窗在 Safari 的行為需實測 | 與儲存庫綁定 | 公開 | — | **不採用**：目前維持停用（D-71），本規劃不重新啟用 |

建議：Firebase Hosting（測試專案預設網域；preview channel 視官方規格決定）。正式選擇由負責人決定。

## 4. Authentication 與白名單

| 項目 | 規劃 |
|---|---|
| 登入方式 | 真正的 Google OAuth（`signInWithPopup`）；**不使用**E2E 的模擬憑證（只存在測試建置） |
| 測試帳號 | 負責人準備的 Google 帳號（建議專用的測試帳號，不用個人主要帳號）；至少：1 位平台管理者、2 位教師（兩個教師空間）、1 位不在白名單的帳號 |
| 平台管理者初始化 | 依 §1.2 的 `admin init`（需另行授權）；網頁上的白名單新增一律 `platformAdmin: false`（D-38） |
| 教師白名單 | 由平台管理者在 M1 頁面新增；撤銷與停用帳號的流程同正式環境 |
| 驗收項目 | 首次開通（A4）、兩個教師空間隔離、撤銷後下一次讀寫被拒、不同裝置登入、跨分頁登出（D-52）、OAuth 彈出視窗（含被擋時的說明） |
| Safari 限制（待驗證） | 跨網站追蹤防護（ITP）與第三方 storage 分割可能影響 `signInWithPopup`（`authDomain` 與 Hosting 網域不同時）；需要實測，必要時另提變更計畫（例如 `authDomain` 的設定方式），不預先修改 |
| 不得 | 取消白名單、放寬 Rules、把測試登入方式放進正式建置 |

## 5. Firestore 與安全（部署前核對）

部署 Rules 本身需要另行授權。授權時核對：

1. 部署的 `firestore.rules`、`firestore.indexes.json` 是指定 commit 的已審查版本（與 `main` CI 通過的版本相同）。
2. 預設拒絕：沒有對應規則的路徑一律拒絕（Rules 370 項測試的基線）。
3. 教師空間隔離（`owner(w)`）、受控寫入樣板、操作收據、交易競爭、登出與資料生命週期、伺服器讀取（REV-014）。
4. 只有虛構資料。
5. **不得**使用放寬版的 Rules 做雲端驗收。
6. 雲端的交易競爭是樂觀並行（與 Emulator 的鎖不同，HANDOFF §6）：結果另外記錄，不覆蓋 Emulator 證據。

## 6. Q-14 部署前資料處理說明（草稿要求）

HANDOFF Q-14 要求在部署前撰寫。即使只用虛構資料，雲端測試專案部署前仍須有適用的版本，至少說明：

| 項目 | 內容（草稿方向） |
|---|---|
| 專案擁有者與管理者 | 負責人（Google 帳號）；誰有 Firebase 主控台權限 |
| 誰看得到哪些資料 | 專案擁有者可在主控台看到全部 Firestore 資料與 Authentication 使用者清單；網站內依 Rules 只有空間主人能讀自己的資料；平台管理者看不到班級資料（D-06） |
| Google 登入涉及的帳號資料 | Authentication 保存 email、顯示名稱、UID、登入時間（以官方說明為準，待驗證） |
| Firestore 資料保管 | 存在測試專案的 Firestore（位置待定）；沒有備份（Spark 不提供） |
| SDK heartbeat（D-51） | 瀏覽器的 `firebase-heartbeat-database` 只含 SDK agent 與使用統計日期 |
| 保存與刪除 | 測試結束後依 §9 刪除 |
| 存取控制 | 白名單、Rules、主控台權限 |
| 不使用真實學生資料 | 只能用虛構姓名與學號（`example.test` 以外的真實帳號只限測試教師本人的登入） |
| 學校規範 | 正式使用前另行確認（Q-14 的正式版） |

**Q-14 草稿不是正式驗收**；正式版在使用真實資料前完成。

## 7. D-73 iPad 實機驗收計畫

沿用 `M6-device-compatibility-plan.md` §2.5～§2.7，補充雲端環境的項目：

| 類別 | 項目 |
|---|---|
| 環境 | iPad 型號、iPadOS 與 Safari 版本；測試專案與部署的 commit |
| 方向 | 直向、橫向（各一輪） |
| 登入 | Google 登入（常用裝置勾選／不勾）、白名單外帳號（A3）、首次開通（A4） |
| 功能 | 建立班級、課表與日曆、學生名冊、Excel／CSV／貼上匯入（從「檔案」App 選取）、P4 結果卡片、班級切換 |
| 輸入與操作 | 虛擬鍵盤、焦點與表單、觸控目標（≥44×44） |
| 安全 | 登出與帳號隔離（換帳號後沒有前一位的資料）、網路中斷與恢復（飛航模式）、安全重新讀取 |
| 版面 | 沒有水平溢出 |
| 證據 | 每一步截圖或錄影；PASS／FAIL／NOT RUN／BLOCKED；問題回報格式同裝置計畫 §2.7 |

Playwright 尺寸模擬不能取代；**目前所有實機驗收：NOT RUN**。

## 8. 與 Gate B、RC、Q-09 的順序（建議，未經負責人批准）

1. 完成 M6-01 與 G-6 治理核對（或負責人重新定案）。
2. 依正式授權完成 Gate B（M6-02＋M6-03）整合驗收（Emulator）。
3. 完成本文件的獨立測試環境規格（§2.2 待驗證項目由負責人核對）。
4. 完成適用的 Q-14 部署前要求（§6）。
5. 取得測試專案建立與部署的獨立授權（含 §1.2 的部署工具與 admin init 變更）。
6. 執行 iPad 與其他必要的雲端測試。
7. 完成 D-73。
8. 完成 W1-A RC 驗收。
9. 依正式授權進行 Q-09 正式環境演練。

### 8.1 若部分證據要承接 Q-09

| 類別 | 內容 |
|---|---|
| 可以共用的證據 | 正式建置在真實 Firebase 上的行為（OAuth 彈出視窗、Safari、樂觀並行的衝突、Rules 存取計數、離線與恢復） |
| 必須在正式專案重新驗證 | 專案設定（位置、授權網域、App Check）、Rules 與索引的部署版本、平台管理者初始化、資料處理說明的正式版（Q-14）、正式網域 |
| 與正式環境的差異 | 專案不同；只有虛構資料；可能沒有 App Check；網域不同 |
| 需要負責人決定 | 哪些證據可以承接；Q-09 的範圍是否因此縮小 |

不得自行合併、解除或重新定義 Q-09、Q-14、D-73。

## 9. 測試結束清理（規劃，不執行）

| 項目 | 方式 |
|---|---|
| 測試帳號 | 撤銷白名單、停用帳號；Authentication 刪除測試使用者 |
| 虛構資料 | 刪除 Firestore 資料（或整個專案） |
| 瀏覽器 | iPad：設定 → Safari → 清除網站資料；登出 Google 測試帳號 |
| Hosting | 停用網站或刪除 preview channel |
| 專案 | 停用或刪除（刪除前確認沒有需要保留的證據；證據另存於儲存庫外） |
| OAuth 與授權網域 | 移除測試網域；刪除不再使用的 OAuth 用戶端 |
| 費用 | 確認用量在免費額度內、沒有綁定付款方式 |

## 10. 所需的額外授權與待負責人決定

1. §2.2 官方規格的核對（費用、限制、專案數量）。
2. Hosting 方式（§3）。
3. 測試用 Google 帳號的準備（§4）。
4. §1.2 的部署工具與 admin init 變更計畫（L3）。
5. Q-14 部署前資料處理說明的適用版本（§6）。
6. 測試專案建立、Rules 部署、OAuth 設定、Hosting 部署的獨立授權。
7. 部分證據是否承接 Q-09（§8.1）。

狀態：**PLANNING ONLY — IMPLEMENTATION AND DEPLOYMENT NOT AUTHORIZED**。
