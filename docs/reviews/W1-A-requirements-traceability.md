# W1-A 需求追蹤矩陣（M6-01）

> 基線：`main` `8d3a11b`（CI run 47241655771）。2026-12-04 由 Claude 逐一閱讀測試程式後建立（不是只看檔名）。
> 這份矩陣記錄**既有證據**；「歷史測試通過」不等於「M6 整合驗收已通過」。M6 整合驗收狀態一律從「未執行」開始，由 M6-02／M6-03 產生。

## 0. 證據層級（不得混稱）

| 代號 | 意義 | 能證明 | 不能證明 |
|---|---|---|---|
| E2E-EMU | Playwright（Chromium）＋Auth／Firestore Emulator，以教師帳號操作畫面 | 畫面行為；經 Rules 的實際讀寫（教師身分） | 正式環境、真機、Safari、正式 OAuth |
| RULES-EMU | `@firebase/rules-unit-testing`，以教師／管理者身分直接寫入 Emulator | Rules 的允許與拒絕 | 畫面行為 |
| DATA-EMU | 資料層（Node 版 Firebase SDK）以教師身分經 Emulator Rules | 受控寫入、收據、衝突、查詢 | 畫面行為、瀏覽器 SDK |
| UNIT | Node 單元測試（模擬的 SDK 或純函式） | 邏輯 | 實際 Rules、實際 SDK |
| ADMIN-CHECK | E2E 或資料層測試中以 Admin SDK 讀伺服器核對 | 伺服器上的實際文件 | **不代表**教師帳號通過 Rules 授權 |
| MOCK | 測試注入（回應遺失、額度、離線、讀取暫停）| 對應狀態的處理 | 實際網路或伺服器故障的時序 |
| MANUAL | 只經人工檢視（截圖、程式閱讀） | — | 自動化回歸 |
| DEVICE | 真機（iPad Safari 等） | — | **目前沒有任何真機證據** |
| PROD-REHEARSAL | 正式環境演練（Q-09） | — | **目前沒有** |

結果分類沿用 SPEC：**已通過／未執行／只經人工檢視**；另標「部分覆蓋」。

## 0.1 狀態總表（PR #17 第 1 輪 REV-052：分開「既有測試的結果」與「需求的覆蓋程度」）

「既有結果」只代表**現有測試**的執行結果；「需求覆蓋」代表那些測試涵蓋了需求的多少；局部測試通過**不等於**整項需求驗收通過。M6 整合驗收與 Q-09 正式環境驗收都從 NOT RUN 開始。

| ID | 既有測試已執行 | 既有結果 | 需求覆蓋 | M6 整合驗收 | Q-09 | 主要證據層級 |
|---|---|---|---|---|---|---|
| F-01 | 是 | PASS | PARTIAL（正式 OAuth 彈窗未測） | NOT RUN | NOT RUN | E2E-EMU、MOCK |
| F-02 | 是 | PASS | PARTIAL（A4 離線只有 MOCK） | NOT RUN | NOT RUN | E2E-EMU、RULES-EMU、ADMIN-CHECK |
| F-03 | 是 | PASS | PARTIAL（停用帳號的畫面流程只有 RULES／DATA） | NOT RUN | NOT RUN | E2E-EMU、RULES-EMU |
| F-04 | 是 | PASS | FULL（W1-A 範圍） | NOT RUN | NOT RUN | E2E-EMU、RULES-EMU |
| F-05 | 是 | PASS | PARTIAL（Microsoft Excel 實機樣本未測，D-72） | NOT RUN | NOT RUN | E2E-EMU、DATA-EMU、UNIT、ADMIN-CHECK |
| F-06 | 是 | PASS | PARTIAL（E2E 只核對畫面；國定假日批次匯入停用） | NOT RUN | NOT RUN | E2E-EMU、DATA-EMU、RULES-EMU |
| F-07 | 是 | PASS | PARTIAL（R1、R2、S1、S2 的作用域斷言不足） | NOT RUN | — | E2E-EMU |
| F-08 | 是 | PASS | PARTIAL（E2E 以 Admin SDK 模擬；真正並行只在 DATA-EMU） | NOT RUN | NOT RUN | DATA-EMU、E2E-EMU、ADMIN-CHECK |
| F-09 | 是 | PASS | PARTIAL（E2E 只有手動新增） | NOT RUN | — | DATA-EMU、RULES-EMU、E2E-EMU |
| F-10 | 是 | PASS | PARTIAL（E2E 只有建立空間、課表、名冊） | NOT RUN | NOT RUN | E2E-EMU、MOCK、DATA-EMU、ADMIN-CHECK |
| F-11 | 是 | PASS | FULL（W1-A 範圍） | NOT RUN | NOT RUN | E2E-EMU、DATA-EMU |
| F-12 | 是 | PASS | PARTIAL（只測班級網址） | NOT RUN | — | E2E-EMU、RULES-EMU |
| F-13 | 是 | PASS | PARTIAL（只在看過班級頁後檢查；snapshot 不是整個 heap） | NOT RUN | NOT RUN | E2E-EMU |
| F-14 | 是 | PASS | FULL（Rules 單元） | 回歸 | NOT RUN | RULES-EMU |
| F-15 | 是 | PASS | PARTIAL（真實網路與真機未測；額度只有注入） | NOT RUN | NOT RUN | E2E-EMU、MOCK |
| UI-01 | 部分 | M3 PASS；M4／M5 只經人工檢視 | PARTIAL | NOT RUN | — | E2E-EMU、MANUAL |
| UI-02 | 部分 | 已測部分 PASS | PARTIAL | NOT RUN | — | E2E-EMU |
| UI-03 | 否（間接） | 只經人工檢視 | PARTIAL | NOT RUN | — | MANUAL |
| UI-04 | 部分 | 部分 PASS（reduced-motion、44×44 沒有測試） | PARTIAL | NOT RUN | — | E2E-EMU、MANUAL |
| iPad 實機（D-73） | 否 | NOT RUN（BLOCKED：沒有合法環境，見裝置計畫 §2） | NONE | NOT RUN | NOT RUN | DEVICE（無） |

FULL 只表示「既有測試涵蓋了 W1-A 範圍內的需求」，不代表 M6 整合驗收已完成。

## 1. 功能（SPEC §5 第 1～15 項）

### F-01｜未登入回 A1；登入取消或失敗有說明且可重試
- 來源：SPEC §5-1、§4.1 A1、D-43。範圍：W1-A。入口：A1。
- 測試：`test/e2e/login.spec.js`「未登入開啟 {/, 班級網址, 不存在的頁面} → 登入頁」（3 項）、「登入取消 → … 之後重試成功」；`viewports.spec.js`「A1 登入（含登入失敗說明）」。
- 核心斷言：三種網址都只顯示登入按鈕、常用裝置預設不勾、沒有帳號列、不含班級名稱、開發環境標示；三種錯誤碼（取消、彈窗被擋、網路）各有說明且按鈕可再按，之後登入成功、錯誤消失。
- 既有結果：已通過（E2E-EMU；錯誤以 MOCK `failNextSignIn` 注入）。
- M6：未執行。Q-09：未執行（Google 彈出視窗、彈窗被擋的實際流程只經人工檢視，HANDOFF §6）。
- RC 必要：是。待補：整合旅程中的登入；正式 OAuth 只能在 Q-09。

### F-02｜白名單外 A3、SDK 讀寫被拒；白名單內首次登入 A4
- 來源：SPEC §5-2、§4.2-1、D-37。入口：A3、A4。
- 測試：`login.spec.js`「不在白名單 → A3…直接以 SDK 讀寫任何資料都被拒絕」「白名單內第一次登入 → 自動建立個人空間（A4）」；Rules `identity.test.js`（25 項）。
- 核心斷言：A3 文字含 email；`__cmTest.probe()` 至少 10 種讀寫全部 `permission-denied`（教師身分，經 Rules）；A4 顯示「已開通」、結果卡片完成（版本 1）；ADMIN-CHECK principal 的 `homeWorkspaceId`、`version 1`；重新整理後不重建。
- 既有結果：已通過（E2E-EMU＋RULES-EMU＋ADMIN-CHECK）。
- 限制：A4 離線時不自動送出只有 MOCK 證據（HANDOFF §6）。M6：未執行。Q-09：未執行。RC 必要：是。

### F-03｜平台管理者新增／撤銷白名單；不能讀寫他人班級；自己的空間可用教師功能（D-39）
- 來源：SPEC §5-3、D-06、D-39。入口：M1。
- 測試：`m4.spec.js`「新增白名單 → 對方可以登入；撤銷 → 對方下一次讀寫被拒（A3）…（D-39）」「一般老師沒有『使用者名單』，直接開網址是無法存取」；Rules `identity.test.js`。
- 核心斷言：第二個瀏覽器 context 以新帳號登入後看到「已開通」；撤銷後對方讀取未讀過的頁面 → A3；管理者 probe `readOtherWorkspace`、`listOtherClasses`、`readOtherClass`、`writeOtherClass` 全部被拒；管理者在自己空間建班成功；一般老師沒有入口、直接開網址＝E1。
- 既有結果：已通過（E2E-EMU，兩個 context）。
- 限制：停用帳號（`principal.disable`）的畫面流程只有 RULES-EMU／DATA-EMU。M6：未執行。RC 必要：是。

### F-04｜建班：科任必填科目；不能建在別人的空間
- 來源：SPEC §5-4、§4.1 C2、C3。入口：C2、C3。
- 測試：`m4.spec.js`「科任班沒填科目不能送出…不能把班級建在別人的空間」「C3 班級設定…封存後標示已封存」；Rules `classes.test.js`（12 項）。
- 核心斷言：沒填科目＝表單錯誤且沒有結果卡片（沒有送出）；建立後清單顯示「115-1｜科任班｜英語」；probe `writeOtherClass`／`readOtherClass` 被拒；改名後依重新讀取顯示；封存後不能修改。
- 既有結果：已通過（E2E-EMU＋RULES-EMU）。M6：未執行。RC 必要：是。

### F-05｜名冊匯入：Excel、CSV、貼上；預覽與錯誤；與來源一致；重新匯入提示重複
- 來源：SPEC §5-5、§4.1 R2、D-44、D-58～D-62、D-65、REV-020、REV-046、REV-048、REV-050。入口：R2、R1（手動新增）。
- 測試：`m5.spec.js`（15 項）、`review-pr15-r1.spec.js`（10）、`review-pr15-r1b.spec.js`（14）、`review-pr15-r2.spec.js`（11）；Unit `roster-m5`、`review-pr15-r1`、`review-pr15-r2`；Data `roster-m5`、`review-pr15-r2`。
- 核心斷言：貼上 6 人 → 名冊 6 列、開頭的 0 保留、ADMIN-CHECK 學生 6 位；重新匯入＝「新增 0 人｜不新增 6 人」、按鈕停用、學生仍 6 位；Big5 顯示編碼、空白姓名與重複座號擋下；UTF-8 BOM、欄位順序不同、引號中的逗號可匯入，ADMIN-CHECK 姓名與學號；Excel 數字學號須勾選確認；D-44／D-65 同名候選與決定綁定；NUMBER_AMBIGUOUS；保守停止與結束這次匯入。
- 既有結果：已通過（E2E-EMU＋DATA-EMU＋UNIT＋ADMIN-CHECK）。
- 限制：Excel 樣本是程式產生的 OOXML（**真正的 Microsoft Excel 檔：未執行**，G-7）；Big5 0xFF 私用區；D-65 Unicode 組合字元（NON-BLOCKING）；D-62 競態（OWNER ACCEPTED）。
- M6：未執行。RC 必要：是（含 G-7 實機樣本）。

### F-06｜課表與調課、今天的課、假日、補課日
- 來源：SPEC §5-6、§4.1 S1～S3、C1、REV-011、D-42、D-54、D-55。入口：S1、S2、S3、C1。
- 測試：`m4.spec.js`「今天的課與課表一致；調課只影響當天；撤回…；假日…；補課日依指定的星期」「REV-011：封存班級…節數改少後…取消與撤回」「學期不得重疊、超過 200 天」；Unit `calendar.test.js`；Data `calendar.test.js`；Rules `calendar.test.js`、`schedule.test.js`。
- 核心斷言：2026-12-07 兩節顯示對應班級科目；調課只影響當天、下週一不變；撤回回到學期課表；假日沒有課且當天加課標示未套用；補課日比照星期一；週末與寒假各有原因標示。
- 既有結果：已通過（E2E-EMU，只核對畫面；伺服器文件由 DATA-EMU／RULES-EMU 證明）。
- 限制：**國定假日批次匯入在正式建置停用**（DATA-HOL-115）；E2E「國定假日（D42-Q2）」只在測試建置以虛構的核對紀錄（`useVerifiedHolidays`）執行，不代表正式資料可用。M6：未執行。RC 必要：是（不含批次匯入）。

### F-07｜兩班切換沒有殘留
- 來源：SPEC §5-7、REV-034、D-53。入口：A2、C1、C3。
- 測試：`m4.spec.js`「兩個班之間切換：班級頁與班級設定都換成另一班，沒有殘留」；`login.spec.js` 鍵盤測試中的切換；`review-pr15-r1b.spec.js`「預覽與班級隔離」。
- 核心斷言：班級頁、班級設定的名稱與內容換成另一班，`#main` 不含前一班名稱；匯入預覽不跨班。
- 既有結果：**部分覆蓋**（E2E-EMU）：名冊頁（R1）、課表與調課頁在切換後的殘留沒有專門的斷言。
- M6：未執行。RC 必要：是。待補：M6-02 跨 C1／C3／R1／R2／S1／S2 的切換斷言。

### F-08｜兩個分頁同時修改：一個成功，另一個衝突、不覆蓋
- 來源：SPEC §5-8、§3-3、§4.3。入口：R1 等所有修改入口。
- 測試：Data `submit.test.js`「SPEC §5 第 8 項：兩個分頁同時修改」；`m5.spec.js`「兩個分頁同時修改：一個成功，另一個衝突、不覆蓋」；`review-pr12-r1*`、`review-pr15-r1.spec.js` 的版本衝突。
- 核心斷言：資料層以**同一教師帳號的兩個獨立 client**（兩個 `dbAs(env, sc01)`）同時送出改名：一個完成、一個衝突，班級版本 2、名稱是完成那一方的；E2E 中「另一個裝置」是 **Admin SDK 直接寫入**（測試註解說明第二個分頁需要重新登入，改用模擬），之後停用＝衝突、沒有停用。
- 既有結果：**部分覆蓋**：同一教師帳號兩個獨立 client 的真正並行只有 DATA-EMU；E2E 沒有兩個工作階段同時操作同一筆資料。Emulator 交易以鎖處理，正式環境是樂觀並行（HANDOFF §6）。
- M6：未執行。Q-09：未執行。RC 必要：是。待補：M6-03 IT-14（同一教師帳號的兩個獨立 client；以 `holdSubmit` 確保兩個命令的 `expectedVersion` 相同；另有依序完成的對照測試）。

### F-09｜連按兩次送出只修改一次
- 來源：SPEC §5-9、§4.3-1／2。入口：所有送出。
- 測試：Data `submit.test.js`「SPEC §5 第 9 項」；Rules `receipts.test.js`；`m5.spec.js`「連按兩次新增：只建立一位學生」。
- 核心斷言：同一 operationId 第二次＝重送確認、只修改一次；收據只能建立一次（Rules）；E2E 雙擊手動新增後在籍 1。
- 既有結果：**部分覆蓋**：E2E 只有名冊手動新增一個入口；其他表單由 DATA-EMU／RULES-EMU 與「送出中停用」的共用機制證明。
- M6：未執行。RC 必要：是。待補：M6-03 對建班、課表、調課、日曆至少各一次雙擊。

### F-10｜回應遺失 → 結果尚未確認 → 查詢同一收據 → 只修改一次
- 來源：SPEC §5-10、§4.3-3／4。入口：P4。
- 測試：`results.spec.js`「SPEC §5 第 10 項」「回應遺失後『重新送出同一操作』」；`dist-e2e.spec.js`；`m4.spec.js` REV-012；`m5.spec.js` REV-010；Data `submit.test.js`、`calendar.test.js`。
- 核心斷言：卡片「? 尚未確認」、焦點移到結果區；ADMIN-CHECK 伺服器 `lastOperationId` 已是該操作；查詢後完成、收據編號相同、principal 只有一份版本 1；重送同一操作＝完成、版本仍 1。
- 既有結果：已通過（E2E-EMU＋MOCK `loseResponse`＋ADMIN-CHECK＋DATA-EMU）。
- 限制：E2E 涵蓋建立個人空間、課表序列、名冊序列；建班、班級設定、調課、日曆、白名單的回應遺失只有 DATA-EMU。M6：未執行。RC 必要：是。

### F-11｜結果不明後被撤銷：保留原操作與「目前無法存取」
- 來源：SPEC §5-11、§4.3-3、§4.3-6、REV-013-R3。入口：P4。
- 測試：`results.spec.js`「同帳號重新登入：保留結果尚未確認的操作，可以查詢」；Data `submit.test.js`「SPEC §5 第 11 項」；Rules `receipts.test.js`。
- 核心斷言：`unknown_forbidden`；重新登入提示只顯示遮蔽的 email；同帳號重新登入後同一 operationId、查詢後完成、收據相同；principal 只有一份。
- 既有結果：已通過（E2E-EMU＋DATA-EMU）。M6：未執行。RC 必要：是。

### F-12｜沒有權限＝資料不存在
- 來源：SPEC §5-12、§4.1 E1。入口：E1。
- 測試：`isolation.spec.js`「SPEC §5 第 12 項」；Rules `classes.test.js`。
- 核心斷言：別人的班級、自己空間不存在的班級、不存在的空間、不合法 ID 四種網址的 E1 `innerHTML` 完全相同；不含他人班級名稱；自己的班級可看。
- 既有結果：已通過（E2E-EMU）。限制：只測班級網址；名冊（`/roster`）、課表、調課網址的 E1 一致性沒有專門斷言（部分）。M6：未執行。RC 必要：是。

### F-13｜帳號隔離：B 看不到 A 的資料；storage 沒有學生資料
- 來源：SPEC §5-13、§3-5、§4.2-5、D-43、D-47、D-48、D-51、D-52、REV-013-R3、REV-041。入口：A2。
- 測試：`isolation.spec.js`「SPEC §5 第 13 項」；`results.spec.js`「重新登入時換成其他帳號…」；`review-pr6*.spec.js`；`m5.spec.js` §10 兩項；`review-pr15-r1.spec.js`／`r1b` 換帳號項目；Unit `session*.test.js`。
- 核心斷言：A 看過班級後登出：local／session／cookie 皆空、IndexedDB 只有 SDK heartbeat（D-51）；B 登入後畫面與**工作階段狀態快照**不含 A 的班級名稱、email、uid、空間、班級 ID；A 的班級網址＝E1；storage 只有 `firebase:authUser:*`。
- 既有結果：**部分覆蓋**（E2E-EMU）：主測試只在 A 看過**班級頁**後檢查；看過名冊（含學生姓名、學號）、課表後登出的 storage 與畫面沒有同等斷言（M5 測試檢查換帳號時沒有寫入，但沒有 storage 斷言）。「記憶體」只檢查 `__cmTest.snapshot()` 的工作階段狀態，不是整個 JS heap。
- 限制：D-52 跨分頁登出（OWNER ACCEPTED）。M6：未執行。Q-09：未執行。RC 必要：是。待補：M6-03 在 A 看過 R1、R2 預覽、S1 後登出／換帳號的 storage 與畫面斷言。

### F-14｜不符合受控寫入樣板的寫入全部被 Rules 拒絕
- 來源：SPEC §5-14、§3-4、ARCHITECTURE §6、M1。入口：Rules。
- 測試：Rules `template.test.js`（34 項：少一份文件、版本跳號、修訂內容、白名單外欄位、命令不符、operationId 格式、偽造身分、重送與重放、刪除、直接寫入、寫入他人空間、自稱平台管理者）、`receipts`、`roster`、`schedule`、`calendar`、`student-number`、`limits`、`matrix`、`upsert*`、`review-pr2`（合計 370）。
- 既有結果：已通過（RULES-EMU）。限制：Emulator 的存取計數與三元運算子行為可能與正式環境不同（HANDOFF §6）。M6：只需回歸（不修改 Rules）。Q-09：未執行。RC 必要：是。

### F-15｜離線 E2、額度用完 E3
- 來源：SPEC §5-15、§4.1 E2、E3。入口：E2、E3。
- 測試：`results.spec.js`「E3：送出時額度用完」「E3：讀取時額度用完」「E2：離線 → 持續提示、送出停用；恢復後提示重新讀取」「E2：登入頁離線時登入按鈕停用」；`dist-e2e.spec.js`；`viewports.spec.js`。
- 核心斷言：額度說明文字、卡片尚未確認、不顯示完成、ADMIN-CHECK 沒有寫入；讀取額度用完可重新讀取；離線橫幅持續、送出與查詢停用；恢復後提示並可查詢。
- 既有結果：已通過（E2E-EMU＋MOCK；離線以 Playwright `setOffline`）。限制：真實網路中斷、真機休眠恢復未執行；額度只有注入。M6：未執行。Q-09：未執行。RC 必要：是。

## 2. 介面（SPEC §5「介面」、DESIGN §6、D-66）

### UI-01｜四種尺寸截圖、沒有水平溢出
- 測試：`viewports.spec.js`（4 尺寸 × 6 項，含 `noHorizontalOverflow`）——**只涵蓋 M3 畫面**（A1、A3、A4、E1～E3、C1、班級切換、登出）。M4、M5 的截圖（`docs/screenshots/m4`、`m5`、`m5-r1`、`m5-r2`）由**未提交的一次性腳本**產生（當時有檢查溢出），CI 無法重現。
- 既有結果：M3 已通過（E2E-EMU）；M4／M5 只經人工檢視。RC 必要：是。待補：M6-05 把 M4、M5 畫面納入可重現的尺寸測試。

### UI-02｜全程鍵盤操作（D-66 W1-A 路徑）
- 測試：`login.spec.js`「只用鍵盤：勾選常用裝置 → 登入 → 切換班級 → 登出；焦點看得見」（焦點外框不是 none）；`review-pr15-r1b.spec.js`「鍵盤操作：Tab 到確認勾選框…Enter 匯入」；`m4.spec.js`、`results.spec.js` 各一處焦點斷言。
- 核心斷言：Tab 順序（跳到主要內容 → 常用裝置 → 登入）、空白鍵勾選、Enter 送出；班級切換以 `selectOption`（**不是逐鍵操作**）。
- 既有結果：**部分覆蓋**：C2、C3、S1～S3、R1、M1、確認對話框的鍵盤路徑沒有自動化測試（截圖腳本曾以 Tab 走過名冊頁＝只經人工檢視）。RC 必要：是。待補：M6-05 依 D-66 的路徑。

### UI-03｜狀態不只用顏色
- 證據：結果卡片與步驟都有文字標籤（「✓ 完成」「? 尚未確認」「! 衝突」）——由各 E2E 的 `toContainText` 間接斷言；整站沒有專門檢查。
- 既有結果：只經人工檢視（部分由 E2E 間接覆蓋）。RC 必要：是。

### UI-04｜DESIGN §6 清單
- 證據：帳號列與開發環境標示（`isolation.spec.js`「帳號列…永遠可見」）；登入、沒有班級、無法存取、離線畫面（`viewports.spec.js`）；`prefers-reduced-motion`：`web/styles/base.css` 有對應規則，**沒有測試**；沒有真實學生資料（`check:safety`、虛構 seed）；觸控目標 44×44：CSS 有 `min-height: 44px`，**沒有測試**。
- 既有結果：部分覆蓋。RC 必要：是。

## 3. 共同要求（SPEC §3）

| ID | 要求 | 既有證據 | 結果 | 待補 |
|---|---|---|---|---|
| NF-01 | 介面一致；手機 360–599、平板 600–1023、桌面 ≥1024；任何寬度沒有水平捲動 | UI-01 | 部分（M3 自動化；M4／M5 人工） | M6-05；360px 最窄寬度目前測的是 390 |
| NF-02 | 每個區塊區分載入中／沒有資料／沒有權限／成功／失敗／尚未確認 | 各 E2E（`roster-empty`、`no-classes`、E1、結果卡片） | 部分 | M6-05 逐頁清單 |
| NF-03 | 修改前確認；避免重複提交；衝突時重新讀取、不覆蓋 | F-08、F-09；停用、封存、撤銷的確認對話框 E2E | 部分（同 F-08、F-09） | M6-03 |
| NF-04 | 權限由後端；不只靠隱藏按鈕；不能自行提升角色 | F-02、F-03、F-14（probe 直接以 SDK 讀寫） | 已通過（RULES-EMU＋E2E-EMU） | 回歸 |
| NF-05 | 帳號隔離；瀏覽器不保存學生資料 | F-13 | 部分 | M6-03 |
| NF-06 | 鍵盤、焦點、不只顏色、reduced-motion、44×44、不提供假按鈕 | UI-02～UI-04 | 部分 | M6-05 |
| NF-07 | 測試與正式分開：只用虛構資料與 Emulator | `production.spec.js`、`dist-e2e.spec.js`、`check:bundle`、`check:safety`、`demo-` 專案 | 已通過 | 回歸；Q-09、Q-14 另行 |

## 4. 安全 Gate（HANDOFF §4.1）

| Gate | 狀態 | 主要證據 | M6 |
|---|---|---|---|
| M1 Rules、M2 共同（完整命令比對、回應遺失、版本衝突） | PASS | Rules 370；Data `submit.test.js`（13 種命令）＋`calendar.test.js`（`term.set`、`calendarDay.set`）；Unit `data-core` | 回歸 |
| REV-010 名冊分批 | PASS | `m5.spec.js`、`review-pr15-r1*.spec.js`、Data `sequence.test.js`、`roster-m5` | 回歸；與 M4 序列對照（M6-03） |
| REV-011 課表解析 | PASS | `m4.spec.js`、Unit `calendar.test.js` | 回歸 |
| REV-012 多格課表序列 | PASS | `m4.spec.js` REV-012、`review-pr12-r2` | 回歸 |
| REV-013-R3、REV-041 生命週期 | PASS | `results.spec.js` Gate 4 項、`review-pr6*`、Unit `session*` | M6-03 跨模組 |
| REV-014 伺服器讀取 | PASS | Unit `server-reads.test.js` | 回歸 |
| REV-020 名冊辨識 | PASS | `m5.spec.js` REV-020、`review-pr15-*` | 回歸 |
| REV-021 建置隔離 | PASS | `production.spec.js`、`dist-e2e.spec.js`、`check:bundle*` | 回歸 |
| REV-033 非同步來源 | PASS | `review-pr12-r1.spec.js`、Unit `review-pr12-r1` | M6-03 |
| REV-034 業務目標與草稿 | PASS | `review-pr12-r1.spec.js`、Unit | M6-03 |
| REV-036 P4 與重新讀取 | PASS（R4-C3 併入 DATA-HOL-115） | `review-pr12-r2/r3`、`m5.spec.js` §12 | 回歸 |
| REV-040 送出控制 | PASS | `review-pr12-r1c.spec.js` | 回歸 |
| DATA-HOL-115 | DEFERRED（停用中） | `holidays.js` `verified:false` | 只確認仍停用 |
| D-64、REV-043 | W1-B／W1-C Gate | — | 不實作 |

## 5. 決策適用分類（D-01～D-75）

| 類別 | 決策 |
|---|---|
| 已實作（W1-A 網站功能或架構） | D-00、D-01、D-03～D-06、D-08、D-10、D-11（W1-A 部分）、D-33、D-35～D-50、D-53～D-55、D-57～D-63、D-65 |
| 營運程序（不是網站功能） | D-07（第一次設定、緊急還原、班級移轉以管理工具處理） |
| 已定案、W1-A 不實作（後續批次） | D-12～D-30（W1-B 作業、W1-C 點名與請假）、D-34（科任班點名，W1-C）、D-56（REV-043）、D-64（恢復在籍，W1-B Gate） |
| 已接受的剩餘風險 | D-02（拒絕不留稽核）、D-51（heartbeat）、D-52（跨分頁登出）、D-62 的跨班競態（REV-050） |
| 延後或使用前 Gate | D-09（真實資料前的資料處理說明＝Q-14）、DATA-HOL-115（D-55 的資料啟用）、Q-09 |
| 治理 | D-31（儲存庫私人；**2026-12-04 由 D-71 修訂為暫時維持公開**）、D-32（先開工 W1-A） |
| M6 決策（本次記錄） | D-66～D-75（G-1～G-10，見 `docs/plans/M6-01-baseline.md` §2） |

各決策的完整文字以 HANDOFF §3.1 為準；本表只做分類，M6-02／M6-03 依此確認沒有提前實作 W1-B／W1-C。
