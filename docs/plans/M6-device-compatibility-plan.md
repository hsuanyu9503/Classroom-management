# M6 裝置與來源相容性驗收準備（D-72 Excel 樣本、D-73 iPad 實機）

> 狀態：**準備清單**（M6-01 產出）。實際驗收在 M6-05（L2）；**目前沒有任何樣本或實機測試結果，全部是 NOT RUN**。
> 全部使用虛構姓名與學號（不得使用真實學生資料）。

## 1. Microsoft Excel 虛構樣本（D-72：由負責人以 Microsoft Excel 實際存出）

### 1.1 請負責人準備

- 軟體：Microsoft Excel（請記下版本，例如 Microsoft 365 16.x、Windows 或 macOS）。
- 每個樣本存成**一個檔案**，檔名照下表；`.xlsx` 請用「Excel 活頁簿」；CSV 依下表的格式另存。
- 全部用虛構資料，例如「測試學生01」～「測試學生10」，學號自行編，不要用真實學號格式的實際號碼。
- 交付方式：放到儲存庫外的位置後告訴我（不要提交到儲存庫，除非另外決定）。

### 1.2 樣本與預期結果

| 檔名 | 內容（第 1 列標題：座號、姓名、學號） | 預期預覽與結果 |
|---|---|---|
| `E1-text-number.xlsx` | 學號欄先設為「文字」格式再輸入 `0012345`、`0012346` | 學號保留開頭的 0；**不**出現數字儲存格警告；可匯入 |
| `E2-general-number.xlsx` | 學號欄「通用格式」輸入 `12345`、`12346`（同長度） | 出現「數字儲存格」警告並列出列號；勾選確認前不能匯入；寫入 `12345`（不補零） |
| `E3-custom-zero-pad.xlsx` | 學號欄自訂格式 `0000000`，輸入 `12345`（畫面顯示 `0012345`） | 讀成 `12345`；警告並須確認（REV-048 方案 A） |
| `E4-leading-zero-mixed.xlsx` | 一列文字 `0012345`、一列數字 `12346` | 長度不一致提醒＋數字儲存格警告（只列數字那列） |
| `E5-blank-number.xlsx` | 部分學號空白 | 空白＝沒有學號（D-44 以座號或姓名找候選）；可匯入 |
| `E6-long-number.xlsx` | 長數字學號，分兩種輸入各存一列：(a) 學號欄先設「文字」再輸入 `12345678901234567890`；(b) 「通用格式」直接輸入同一個數字 | 〔PR #17 第 1 輪修正〕不一律預期 INVALID_NUMBER：Excel 以數字儲存時可能已改變精度或表示（例如只保留 15 位有效數字或存成科學記號）。依**實際解析值**驗收：**A 文字格式**＝原文完整保留（含開頭的 0），仍須符合 1–20 字英數字；**B 數字格式但解析後仍是合法學號**＝顯示數字學號警告、要求老師核對，不推測原始數字、不宣稱能還原遺失的精度；**C 解析後不合法**（例如含 `.`、`E+`）＝依既有規則擋下，老師的確認不能取代格式驗證。記錄：Excel 中輸入的值、Excel 存的值（解壓後 `sheet1.xml` 的 `<v>`）、解析值、實際結果 |
| `E7-fullwidth-names.xlsx` | 姓名含全形括號與全形英文：`測試學生（甲）`、`Ａ同學` | 儲存原始文字（D-65）；不轉半形 |
| `E8-same-name.xlsx` | 兩列 `測試學生(乙)` 與 `測試學生（乙）`，沒有學號 | 第 2 列需要選「同一人／不同人」（D-65 同名候選） |
| `C1-utf8.csv` | 「CSV UTF-8（逗號分隔）」另存；含中文姓名 | 顯示採用 UTF-8；可匯入 |
| `C2-big5.csv` | 「CSV（逗號分隔）」在繁體中文 Windows 另存（Big5／CP950） | 顯示採用 Big5；中文正確 |
| `M1-bad-mapping.xlsx` | 只有「姓名」一欄，或兩欄標題都是「姓名」 | 欄位對應擋下（缺座號或同一欄對應兩個欄位） |

### 1.3 Claude 的驗收

- 解析每個檔案：記錄 Excel 版本、檔案大小、`read-excel-file` 讀到的值與儲存格型別（數字或文字）、預覽結果、警告、擋下原因、伺服器寫入的值。
- 以 Emulator 的 E2E 執行（上傳實際檔案）；結果分「已通過／未執行／只經人工檢視」。
- 程式產生的 OOXML 測試保留；其他軟體（LibreOffice、Numbers、Google 試算表）的樣本只作補充，**不得**稱為 Excel 樣本。
- 已知限制：Big5 單一位元組 0xFF 轉成私用區字元（不擋下）；D-65 Unicode 組合字元（NON-BLOCKING）。

## 2. iPad 實機（D-73：W1-A RC 必要條件）

〔PR #17 第 1 輪 REV-053〕第一版寫「同網段開發機＋Emulator，iPad 連到開發機位址」即可，**這是錯的**：現行設定不能直接在 iPad 使用。負責人決定先做安全可行性評估、**不授權修改程式或執行任何候選方案**；iPad 驗收維持 **NOT RUN／BLOCKED**，直到有合法的測試環境與正式執行證據。

### 2.1 現行技術限制（2026-12-04 讀程式與 SDK 原始碼）

| 限制 | 來源 | 對 iPad 的影響 |
|---|---|---|
| Vite 開發伺服器 `host: '127.0.0.1'`、`port: 5173` | `vite.config.js` | 只接受本機連線；iPad 連不到 |
| Auth Emulator `127.0.0.1:9099`、Firestore Emulator `127.0.0.1:8080`（Emulator UI、hub、logging 也綁 127.0.0.1） | `firebase.json`、`config/firebase-config.emulator.json` | 同上 |
| `LOCAL_HOSTS = {'127.0.0.1','localhost'}`：Emulator 位址只能是本機 | `web/src/firebase/config.js` `validateEmulator` | 換成區域網路位址會被拒絕啟動 |
| 開發與測試建置必須是 `demo-` 專案（`mustUseDemo`） | 同上 | 維持（這是應保留的安全契約） |
| iPad 的 `localhost` 是 iPad 自己 | — | 不能沿用現行設定 |
| 寫入用的 ID（`operationId`、學生、在籍、班級）來自 `crypto.randomUUID()` | `web/src/data/commands.js`、`roster.js`、`ui/pages.js`、`ui/roster-pages.js` | `randomUUID` 只在**安全來源**（HTTPS 或 localhost）提供；以 `http://區域網路位址` 開啟時不存在，**所有寫入都會失敗** |
| Firestore SDK 13.4.0 `connectFirestoreEmulator`：`ssl` 只有在主機是 Cloud Workstations 網域時才是 true，其他一律 `http://` | `@firebase/firestore` `common-*.esm.js` | 若網頁改用 HTTPS，連到 Emulator 的 `http://` 請求會被 Safari 當成混合內容擋下 |
| Auth Emulator 以 `http://` 連線（`init.js` 固定 `http://${host}:${port}`） | `web/src/firebase/init.js` | 同上 |
| 正式登入是 `signInWithPopup`；測試建置以模擬憑證（`signInWithCredential`）取代 | `init.js`、`testing/e2e-hooks.js` | Auth Emulator 的彈出視窗在 iPad Safari 的行為**未知**（HANDOFF §6：彈出視窗需要連 `apis.google.com`） |

結論：**HTTP** 會缺少安全來源（寫入失敗），**HTTPS** 會遇到混合內容（Emulator 連線被擋）。任何區域網路方案都需要**程式或設定變更**，必須另提獨立變更計畫並取得授權。

### 2.2 候選方案

#### 方案 A1：區域網路＋HTTP＋測試專用建置模式

| 項目 | 內容 |
|---|---|
| 技術架構 | 在負責人的 Windows 開發機執行 Emulator 與一個**新的測試專用建置模式**（例如 `--mode device`，只在測試建置存在）；Vite 與 Emulator 只綁開發機的區域網路介面；iPad 以 `http://開發機IP:port` 開啟 |
| 可行性 | **低～中**：要處理「不是安全來源」的問題（`randomUUID` 等 API 不存在），也要確認 Firebase Auth 在非安全來源的行為；Auth Emulator 彈出視窗在 Safari 是否可用未知 |
| 所需變更 | 測試模式允許指定的區域網路位址（不能直接移除 `LOCAL_HOSTS`，只能在測試模式加一個明確的允許清單）；不是安全來源時的 ID 產生方式（例如以 `crypto.getRandomValues` 產生 UUID v4，只在測試模式）；`firebase.json` 的 Emulator host（只在本機的臨時設定，不提交）；Vite `host` |
| 安全風險 | Emulator 對區域網路開放後，同網段任何裝置都能讀寫或清除 Emulator 資料（Emulator 沒有正式的存取控制，`owner` token 可略過 Rules）；HTTP 明文 |
| 對安全契約的影響 | 改到 Firebase 設定驗證（共用安全設定）與 ID 產生（受控寫入的一部分）→ 即使只在測試模式，也屬 **L3** |
| Safari 限制 | 非安全來源：沒有 `crypto.randomUUID`、`crypto.subtle`，部分 Web API 受限；**與正式環境（HTTPS）不同**，測試結果的代表性有限 |
| 執行成本 | 中：一次程式變更（L3 審查）＋每次測試的網路與防火牆設定 |
| 限制可存取裝置 | Windows 防火牆只允許 iPad 的 IP；或使用只有開發機與 iPad 的獨立網路（例如手機熱點）；不設定路由器轉發；不對公網開放 |
| 清理 | 測試後關閉 Emulator 與 Vite；移除防火牆規則；`firebase emulators` 不匯出資料；iPad 清除網站資料；確認正式建置與 CI 不受影響（`check:bundle` 檢查測試模式不進正式建置） |
| 建議風險等級 | L3 |
| 後續授權 | 程式變更計畫（L3 PR）＋負責人安排網路環境 |

#### 方案 A2：區域網路＋HTTPS（本機 CA）＋TLS 反向代理

| 項目 | 內容 |
|---|---|
| 技術架構 | 開發機建立本機憑證機構（例如 mkcert），iPad 安裝並信任該根憑證；Vite 以 HTTPS 提供網頁；在開發機以 TLS 反向代理把 `https://開發機:port` 轉到 Emulator |
| 可行性 | **中**：是安全來源（`randomUUID` 可用），但 Firestore SDK 的 `connectFirestoreEmulator` 對一般主機固定用 `http://`，必須在測試模式改用 `initializeFirestore` 的 `host`／`ssl: true` 設定指向代理（不經 `connectFirestoreEmulator`），且要確認 Emulator 接受經代理的 Auth Emulator token；Auth 改用 `https://` 代理位址 |
| 所需變更 | 測試模式的 Firebase 初始化與設定驗證（允許指定的 HTTPS 代理位址）；本機憑證與代理（不提交）；iPad 安裝描述檔 |
| 安全風險 | 在 iPad 安裝並信任自建根憑證：若根憑證私鑰外洩，iPad 的 HTTPS 可被冒充 → 測試後必須移除描述檔並刪除私鑰；代理與 Emulator 同樣不可對公網開放 |
| 對安全契約的影響 | Firebase 初始化與設定驗證 → **L3** |
| Safari 限制 | 最接近正式環境（HTTPS）；Auth Emulator 彈出視窗仍需實測 |
| 執行成本 | 中～高：憑證、代理、iPad 描述檔、程式變更 |
| 清理 | 移除 iPad 描述檔與信任設定、刪除本機 CA 私鑰、關閉代理與 Emulator、移除防火牆規則 |
| 建議風險等級 | L3 |
| 後續授權 | 程式變更計畫（L3 PR）＋負責人在 iPad 安裝與移除描述檔 |

#### 方案 B：獨立授權的測試專案或 Q-09 正式演練

| 項目 | 內容 |
|---|---|
| 技術架構 | 另建一個 Firebase 測試專案（不是 `demo-`；Spark），以 Firebase Hosting（HTTPS）部署正式建置，使用真正的 Google 登入，只放虛構資料；或直接在 Q-09 的正式演練環境測試 |
| 可行性 | **高**：與正式環境同樣是 HTTPS、真正的 OAuth 彈出視窗、iPad Safari 的行為最有代表性 |
| 所需變更 | 不需要改程式（使用正式建置與正式設定流程）；需要建立專案、Rules 部署、OAuth 用戶端、授權網域、白名單 |
| 安全風險 | 是真正的雲端環境：要防止真實資料進入（Q-14）、限制白名單、設定 App Check（Q-09）、管理費用（Spark） |
| 對安全契約的影響 | 不改程式；但牽涉部署與正式 OAuth → 依 CLAUDE.md 需要負責人書面決定 |
| 與 Q-09、Q-14 的關係 | D-73 依賴這個環境時，Q-09（或一個先行的測試專案授權）必須先完成；Q-14 的資料處理說明在使用真實資料前完成（測試只用虛構資料） |
| 執行成本 | 中：建立與設定一次；之後可重複使用；Spark 免費額度內 |
| 清理 | 測試後刪除測試資料或整個測試專案；撤銷 OAuth 用戶端與白名單 |
| 建議風險等級 | 部署與正式 OAuth：需負責人授權（程式不變） |
| 後續授權 | **目前不授權**建立或部署任何新的 Firebase 專案；需要負責人另行決定 |

### 2.3 禁止方案（不採用）

直接移除 `LOCAL_HOSTS` 限制；把測試服務開放到公網；放寬正式 Firebase 設定驗證；修改共用安全設定（未經 L3 審查）；把測試登入機制放進正式建置；使用真實名冊；未經授權部署測試或正式 Firebase。

### 2.4 建議

1. 若負責人希望最接近正式環境、且願意提前安排雲端環境：**方案 B**（與 Q-09 合併或先行的測試專案），不需要改程式。
2. 若希望先在本機完成：**方案 A2** 比 A1 更接近正式環境（HTTPS），但兩者都需要 L3 的測試模式程式變更計畫。
3. 在負責人選擇並授權前：iPad 驗收維持 **BLOCKED（沒有合法的測試環境）**；Claude 不執行任何候選方案。

### 2.5 測試前準備（環境就緒之後）

- iPad 型號、iPadOS 版本、Safari 版本；關閉內容阻擋器；記錄是否為私密瀏覽。
- 虛構測試帳號（`example.test`）與白名單；準備 §1 的樣本檔放到「檔案」App。
- 每次測試前清除網站資料（設定 → Safari → 進階 → 網站資料）。

### 2.6 旅程（直向、橫向各一次）

| # | 項目 | PASS 條件 |
|---|---|---|
| 1 | 登入（不勾／勾選常用裝置） | 可登入；不勾時關閉分頁後需重新登入 |
| 2 | 建班、班級設定、班級切換 | 觸控可操作；沒有水平溢出；切換無殘留 |
| 3 | 學期、節次、日曆、課表、調課 | 表單可用虛擬鍵盤輸入；焦點與捲動正確（鍵盤不遮住送出按鈕） |
| 4 | 名冊匯入：從「檔案」App 選 `.xlsx`、`.csv`；貼上 | 檔案選取可用；預覽、警告、確認勾選可觸控 |
| 5 | P4 結果卡片（完成、尚未確認、衝突、結束這次匯入） | 文字與按鈕可讀可按（≥44×44） |
| 6 | 登出、換帳號 | 畫面與網站資料沒有前一位的資料 |
| 7 | 直向／橫向切換 | 版面重排、沒有水平溢出、輸入中的內容不消失 |
| 8 | 外接鍵盤（若有） | Tab 順序與焦點外框可見 |

### 2.7 證據與判定

- 每一步截圖（直向、橫向）；有問題時錄影。
- 判定：**PASS**＝條件全部符合；**FAIL**＝不符合（附重現步驟）；**NOT RUN**＝沒有執行（附原因）；**BLOCKED**＝環境不具備。
- 問題回報格式：裝置／iPadOS／Safari 版本、方向、步驟、預期、實際、截圖或錄影、是否每次都發生。
- 不得以 Playwright 的尺寸模擬或其他瀏覽器的結果代替 iPad 實機。
