# HANDOFF｜目前狀態、待決事項與開發順序

> 最近更新：2026-12-04　｜　這是最新狀態快照，不是聊天紀錄。每次交付後更新。

## 1. 目前狀態

- 儲存庫 `hsuanyu9503/Classroom-management`：M0（PR #1）、D-33～D-35 文件（PR #3）、M1 Rules（PR #2）、M2 資料存取層（PR #4）、D-43／D-44 文件（PR #5）、變異 M3 回歸測試（PR #7）、allowlist upsert 修正（PR #8）、**M3 登入與帳號（PR #6）**都已合併；M3 合併 commit `8430cf6`（Final Reviewed Head `95b3e62`，ChatGPT 三輪獨立審查 APPROVED，負責人 2026-12-01 授權；`main` push CI run 46650012664 三個 job 通過）。M3 的負責人決策：D-45～D-52（§3.1）。
- 收斂了三個來源（§5）的功能、規格與驗證結果，改為「Google 登入＋Firebase」的單一儲存庫架構（`docs/ARCHITECTURE.md` §1）。
- 已決定採用 Firebase Spark，寫入改為 Rules 驗證（§3.1）。
- 管理工作已決定（D-03～D-09）。
- 部署模式已決定（D-10）。
- W1 範圍已決定（D-11）。W1-A 可開始實作（M0～M6 依 W1-A 範圍）。
- W1-B 作業管理的規則已全部決定（D-12～D-22）。
- W1-C 點名與請假的規則已全部決定（D-23～D-30）。
- M1（PR #2）已依 D-33 改寫：授權只有 `owner(w)`；加入課表、調課、節次設定的受控寫入。
- **allowlist upsert 修正**（PR #8，L3，已合併 `main` `83d3196`）：M3（PR #6）發現的 Emulator 內部錯誤；allowlist update 規則改寫三元運算子，行為不變（§6、§7）。
- **M4 班級、課表與日曆**（PR #12，L3）：**已合併**，merge commit `7c6012f`（2026-12-02；Final Reviewed Head `39d2685`，ChatGPT 四輪 L3 獨立審查 → APPROVED（現行啟用功能）；合併的 Head `b7f58ef`＝`39d2685`＋只改文件的收尾 commit，負責人確認後重新授權；`main` push CI run 46795663006 三個 job 通過）。紀錄：`docs/reviews/PR12-review-1.md`～`PR12-review-4.md`、`PR12-final.md`。負責人決策 D-53～D-56（§3.1）。**延後**：REV-039 與 REV-036-R4-C3 併入 DATA-HOL-115（DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE，未修正、未關閉）；國定假日批次匯入維持停用，老師逐日加入例外日。
- **M5 名冊與匯入**（PR #15，L3，D-57）：**已合併**，merge commit `01aaa44`（2026-12-03 由負責人合併；Final Reviewed Head `fe7652b`，ChatGPT 三輪 L3 獨立審查：`43ceff9` REQUEST CHANGES → `616df21` REQUEST CHANGES → `fe7652b` APPROVED；負責人 2026-12-03 條件式授權；合併內容與審查時的 CI merge `e94d320` tree 相同；`main` push CI run 47043970353 三個 job 通過）。紀錄：`docs/reviews/PR15-review-1.md`、`PR15-review-2.md`、`PR15-final.md`。REV-044～REV-049（含 R2）CLOSED；REV-050、D-65、MEASURE-30 系列 ACCEPTED；**D-62 跨班同時寫入學號＝RESIDUAL RISK — OWNER ACCEPTED**；D-65 Unicode 組合字元的轉換順序＝NON-BLOCKING FOLLOW-UP。負責人決策 D-57～D-65（§3.1）；套件 `read-excel-file` 9.3.17（MIT）。
- **W1-A 進度**：M0～M5 已合併（6/7）；PR #16（M5 收尾、M6 前置計畫）已合併 `8d3a11b`。**M6-01（規格覆蓋與基線盤點，L1）已合併**：PR #17 `5d5660d`（兩輪 L1 審查，第 2 輪 APPROVED；負責人 2026-12-05 授權；`main` CI 47540156152 通過；紀錄 `docs/reviews/PR17-review-1.md`、`PR17-final.md`）。負責人定案 D-66～D-77（D-70、D-71 方案 A；D-76 iPad 方案 B 只規劃；D-77 Gate B 另行授權）。**G-6 PARTIAL／GATE B BLOCKED**（`docs/reviews/G6-governance-checklist.md`）；**M6-02～M6-06 尚未授權**。W1-A 完成後建議先做**正式環境演練**（Q-09：Spark 專案＋虛構資料，驗證模擬環境無法確認的行為，含 D-52 的跨分頁登出），再開始 W1-B（開工 Gate：D-64）。Q-18、Q-21、Q-06 邊做邊討論。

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
| D-04 | 負責人只當**平台管理者**（白名單、停用帳號）；**每位老師一個個人空間**；已開通的老師自己建班（D-39 補充：平台管理者帳號也可以在自己的空間當老師） | ARCHITECTURE §4、§8 |
| D-05 | 兩層權限：**班級擁有者**（建班者）＋**教學角色**（建班時選導師或科任；科任填科目） | ARCHITECTURE §5.1 |
| D-06 | 平台管理者**看不到**班級資料（D-39 補充：指其他老師的班級資料） | 沒有讀寫其他老師空間的路徑 |
| D-07 | 第一次設定、緊急還原、班級移轉用**本機管理程式** | ARCHITECTURE §8 |
| D-08 | 名冊來源：學校系統匯出的 Excel／CSV，以及手動貼上 | ARCHITECTURE §8 第 4 點 |
| D-09 | 讓外校老師放入真實學生資料前，先提供**資料處理說明** | Q-14 改為必要前置 |
| D-11 | **W1 範圍**：地基（登入、白名單、建班、名冊）＋~~邀請成員~~（D-33 取消，改為教師課表）＋作業管理＋點名與請假；分 W1-A／B／C 三段 | SPEC §4 |
| D-12 | 補交：缺交後註記「已補交」＋日期，不新增狀態 | SPEC §4.5 |
| D-13 | ~~科任可登記、修改自己科目的作業；導師的作業科任只能看~~（D-33 取消） | SPEC §4.5、ARCHITECTURE §5.1（待補 capability） |
| D-14 | 請假與作業：不自動改狀態，改為提醒 | SPEC §4.5 |
| D-15 | 缺交判定採做法 C：畫面即時判定＋有修改權者開頁時正式寫入 | SPEC §4.5 |
| D-16 | 上課日曆每位老師設定一次，套用到他所有的班 | SPEC §4.5 |
| D-17 | 批改時間預設下一上課日 12:00，可修改 | SPEC §4.5 |
| D-18 | 自動轉缺交時跳過請假中的學生，只顯示提醒 | SPEC §4.5 |
| D-19 | ~~批改日依班級擁有者的日曆；批改時間用登記者自己的設定~~（D-33 改為：日曆與批改時間都用自己的設定） | SPEC §4.5 |
| D-20 | 作業欄位沿用舊版＋可自訂繳交期限；五種繳交狀態 | SPEC §4.5 |
| D-21 | ~~導師對科任的作業只能看~~（D-33 取消） | SPEC §4.5 |
| D-22 | 保留學生個別紀錄、總覽統計、作業完成率、作業小組與搜尋 | SPEC §4.5 |
| D-23 | 點名狀態：出席／請假／缺席，可附註遲到（第幾節到）、早退（第幾節走） | SPEC §4.6 |
| D-24 | 每天點名一次，只有導師能點名 | SPEC §4.6 |
| D-25 | 請假單獨登記，點名只提示、不自動改寫 | SPEC §4.6 |
| D-26 | 請假時段：全天／上午／下午／指定節次；可事後更正 | SPEC §4.6 |
| D-27 | 節次依星期設定，放在擁有者的上課日曆中 | SPEC §4.6 |
| D-28 | 點名頁預先帶入請假，老師確認後才寫入 | SPEC §4.6 |
| D-29 | 半天或部分節次請假：當日記出席＋自動附註，統計另計 | SPEC §4.6 |
| D-30 | 統計：當日人數、個人累計、紀錄查詢、匯出 Excel | SPEC §4.6 |
| D-31 | 儲存庫：`hsuanyu9503/Classroom-management`，改為**私人**（負責人在 Settings 變更）。**2026-12-04 由 D-71 暫緩：暫時維持公開** | D-71 |
| D-32 | 先開工 W1-A，課堂工具與其他舊功能邊做邊討論 | §4 |
| D-33 | **班級不共用**：每個班只屬於建班者；取消邀請成員、班級成員權限、請假精簡版；D-13、D-21 取消，D-05 修訂為「教學角色只決定顯示的功能」；老師之間以交接包（唯讀快照）交換資料 | ARCHITECTURE §3–§5 |
| D-34 | 科任班只在自己上課的節次點名（依課表與調課） | SPEC §4.6 |
| D-35 | 教師課表每學期一份（星期×節次→班級＋科目），臨時調課依日期記錄、只影響當天；不記教室 | ARCHITECTURE §4.1.3 |
| D-36 | M0 的四個取捨全部同意（佔位 Rules、執行時讀取設定檔、安全檢查與 ESLint 限制、提前加入 E2E） | PR #1 |
| D-37 | **收據讀取**：不存在的收據只對空間主人 `owner(w)` 回「不存在」（交易第 1 步需要）；已存在的收據需要本人＋`owner(w)`；其他情況一律 `permission-denied` | ARCHITECTURE §6 |
| D-39 | **平台管理者能力疊加**（REV-006）：管理者帳號也是一般老師，可在自己的空間建班；D-06 指「看不到別人的班級資料」 | ARCHITECTURE §5.1 |
| D-40 | **名冊每批 4 人＋雙向驗證**（REV-001）：收據逐筆核對在籍、在籍核對學生；批次大小依 Rules 實測（5 人超過運算式上限） | ARCHITECTURE §6.1 |
| D-41 | **課表與調課每格／每筆一份文件**（REV-003）：`timetables/{termId}/slots/{星期-節次}`、`timetableChanges/{date}/periods/{節次}`；Rules 完整檢查，同一節次唯一 | ARCHITECTURE §4.1.3 |
| D-42 | **上課日曆資料格式**（負責人 2026-12-01 確認，D42-Q1～Q7 全部依建議；`docs/decisions/D-42-calendar.md`）：`settings/terms`（學期起訖，一份；每次只變一個 `termId`）＋`calendarDays/{YYYY-MM-DD}`（只存例外日：`holiday`／`no-school`／`makeup`＋`makeupWeekday`／`event`；撤回＝`removed`），不使用 `calendar/{year}`（保留預設拒絕）。國定假日以內建靜態清單預覽確認後逐筆建立；假日當天的調課 `add` 不生效並標示（改用補課日）；W1 不支援半天或指定節次停課；「今天」固定 `Asia/Taipei`；學期由老師確認建議值、不得重疊、≤ 200 天；修改已有紀錄的日期不改寫、只提醒。新命令 `term.set`、`calendarDay.set` 套用受控寫入樣板 | SPEC §4.1 S3、§4.4；ARCHITECTURE §4、§4.1.3 |
| D-38 | **撤銷白名單時不能撤銷其他平台管理者**；平台管理者以 `platformAdmins/{uid}`＋白名單 `platformAdmin: true` 兩者同時成立認定，只能由本機管理程式設定（網頁也不能重新加入已撤銷的平台管理者）。**負責人 2026-12-01 正式確認**（含第一次登入不能先讀收據的例外，D-37） | ARCHITECTURE §4.1、§5.2 |
| D-43 | **登入保留方式**（Q-04）：登入頁提供「這是我的常用裝置」勾選框，**預設不勾**。勾選＝登入保存在瀏覽器（`browserLocalPersistence`）；未勾選＝關閉分頁即登出（`browserSessionPersistence`）。不另做閒置登出 | SPEC §4.2 第 2 點 |
| D-44 | **重複匯入的辨識**（REV-020）：來源有**學號**時以學號比對（同學號＝同一位學生）；沒有學號時，座號或姓名相同的人**逐筆列出，由老師選「同一人／不同人」**，不自動推定。學生需新增選填欄位 `studentNumber`（學號），M5 須同步修改 Rules 與資料層 | ARCHITECTURE §4.1、HANDOFF REV-020 |
| D-45 | **已停用帳號的獨立畫面**（PR #6 C-1）：`principals.status == disabled` 時顯示「這個帳號（email）已停用，請聯絡管理者。」＋登出；只說明目前登入者自己的帳號狀態，不揭露其他帳號資訊。**負責人 2026-12-01 確認** | SPEC §4.1 A3、DESIGN §4 |
| D-46 | **M3 保留唯讀班級清單、班級摘要與切換**（C-2）：作為帳號隔離與授權驗收的實際載體；不因此提前開發 M4 的班級編輯。**2026-12-01 確認** | SPEC §4.1 C1、§5 第 13 項 |
| D-47 | **主動登出時的未確認操作提醒**（C-3）：先等送出結束，有結果尚未確認的操作時顯示提醒與取消（「返回」）；確認登出後這些操作退役、無法再查詢。不得把未知結果描述為已失敗或未寫入。**2026-12-01 確認** | SPEC §4.2 第 5 點 |
| D-48 | **被動結束時保留未確認操作**（C-4）：其他分頁登出、登入失效時，保留隔離的原操作與提交歷史；只有同一個帳號重新登入後恢復。換帳號必須完成清除與退役；執行中不得強制清除嘗試紀錄。**2026-12-01 確認** | SPEC §4.3 第 6 點、ARCHITECTURE §6.3 |
| D-49 | **深色背景焦點框 token `--focus-ring-on-primary`**（C-5）：帳號列等深色底上的焦點框（暫定值 `3px solid #FFFFFF`，正式色票仍依 Q-10）。**2026-12-01 確認** | DESIGN §2 |
| D-50 | **重新整理後的操作復原**（C-6）：重新整理遺失未確認操作時，先說明「先前的送出結果無法自動確認」，**不自動建立**新的個人空間操作，由使用者按「建立個人空間」。不得把完整命令、operationId、收據、帳號或業務資料寫入持久 storage；保留不含業務資料的最小提示標記（`history.state` 布林值）。**2026-12-01 確認** | SPEC §4.3 第 5 點、ARCHITECTURE §6.3 |
| D-51 | **接受 Firebase SDK 的 heartbeat IndexedDB**（審查暫編 C-7）：`@firebase/app` 自行建立的 `firebase-heartbeat-database`，依測試證據只含 SDK agent 與使用統計日期，不含帳號、班級、學生或操作資料。**例外範圍只限 SDK heartbeat**，不代表允許 Firestore 持久化快取、IndexedDB 的 Auth 保存或其他未審查的本地儲存。須寫入資料處理說明（Q-14 待辦）。**2026-12-01 確認** | ARCHITECTURE §3、§6.3；Q-14 |
| D-52 | **接受 Firebase Auth 跨分頁登出的剩餘風險**（審查暫編 R-01）：Firebase Auth 沒有原子性的「只登出某個 uid」API；網頁在呼叫 `signOut` 前已核對登出意圖與 `currentUser`，但 SDK 內部仍可能有無法完全消除的跨分頁競爭，主要影響是新登入的帳號可能需要重新登入。**不得解讀為允許跨帳號資料暴露或放寬帳號隔離**。列入 W1-A 完成後的正式環境演練清單。**2026-12-01 確認** | ARCHITECTURE §6.3、HANDOFF §6 |
| D-53 | **同一頁重建畫面時沿用未送出的表單草稿**（PR #12 設計決策 D-5，經 REV-034 修正）：只在同一個工作階段、同一個空間、同一個完整路由，而且表單的業務目標（班級、學期、日期、月份）與資料版本都相同時沿用；資料讀完之前填的草稿可以沿用，送出時以伺服器現況比對（有既有設定先確認）。不同目標一律不沿用；版本改變時不沿用並告知。送出結束、換帳號後不沿用。草稿只在畫面上，不寫入任何儲存空間。**2026-12-02 確認** | ARCHITECTURE §6.4 |
| D-54 | **0 節仍是上課日**（REV-038）：上課日的判斷依 D-42 的日曆（學期與例外日），節數設定只決定排課節次；0 節只表示當天沒有節次，畫面稱「0 節」；下一個上課日仍算這一天。既有格子標示「超過當天節數」、不可點名，週末有既有格子時課表仍顯示該欄。**2026-12-02 確認** | D-42 決策文件 §5、ARCHITECTURE §4.1.3 |
| D-55 | **國定假日：保留內建清單＋差異預覽**（REV-035／039；**2026-12-02 負責人另確認 REV-039 採方案 A**：官方清單另以獨立資料 PR 核對及啟用，核對前維持 `verified: false`，不阻擋 M4 程式合併；狀態 DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE，見 §4.1 DATA-HOL-115）：每個學年度的清單須依人事行政總處公告逐日核對並記錄來源與核對日期，**未核對的學年度不能批次匯入**；預覽讀取每一天的伺服器資料，標示新增／相同／先前撤回／已有不同設定，不同的預設不勾、覆蓋須確認差異；以預覽時的版本凍結，之後被改＝衝突。只列法定節日、補假與調整放假，學校自訂行事曆逐日加入。仍須老師預覽確認，不自動套用。**2026-12-02 確認** | `web/src/data/holidays.js`、ARCHITECTURE §6.4 |
| D-56 | **D42-Q7（修改已有紀錄的日期時提醒）列為 W1-B／W1-C 的強制 Gate**：M4 沒有可受影響的紀錄，不提前實作；W1-B（作業）與 W1-C（點名）加入紀錄時必須實作並測試（§4.1 REV-043）。**2026-12-02 確認** | §4.1 |
| D-57 | **M5 風險等級 L3**（M5 G-1）：D-44 新增 `studentNumber` 需修改 Rules | HANDOFF §4、M5 前置 §16 |
| D-58 | **Excel 解析套件用 `read-excel-file`**（G-2，MIT）：只支援 `.xlsx`，`.xls` 請老師另存；**不使用** npm 上的 SheetJS `xlsx`（0.18.5 有 CVE-2023-30533、CVE-2024-22363，修正版只在 npm 以外發布）；PR 須列出版本、授權與打包大小 | M5 前置 §3 |
| D-59 | **CSV 支援 UTF-8 與 Big5**（G-3）：先以 UTF-8（`TextDecoder` fatal）解碼，失敗改用 Big5（瀏覽器內建 `TextDecoder('big5')`，不加套件）；預覽時顯示採用的編碼讓老師確認 | M5 前置 §3 |
| D-60 | **一次匯入上限：檔案 2 MB、200 人**（G-4） | M5 前置 §4 |
| D-61 | **「同一人」但座號不同**（G-5）：只列出，不自動調整座號；需要時老師另外用「調整座號」 | M5 前置 §6 |
| D-62 | **學號格式**（G-6）：1–20 字英數字，一律以**文字**讀取（Excel 數字儲存格須保留開頭的 0）；同一份來源中學號長度不一致時在預覽提醒；同一空間內同學號＝同一位學生；唯一性以送出前的伺服器讀取檢查（Rules 無法跨文件比對） | M5 前置 §5、§6 |
| D-63 | **學號只顯示在名冊與匯入畫面**（G-7），不顯示在點名、作業畫面 | M5 前置 §14 |
| D-64 | **停用學生的恢復**（G-8）：W1-A 不提供；**W1-B 開工前必須提供「恢復在籍」**（沿用原 `studentId`，讓作業與點名紀錄不斷開），列入 W1-B 開工 Gate | HANDOFF §4 |
| D-65 | **姓名比對方案 B**（2026-12-02，PR #15 第 2 輪）：統一姓名比對規則，保留原始姓名文字。所有入口只去除前後空白後儲存（不半形化、不寫入比對結果、不改寫既有姓名）；同名比對以 `normalizeNameForMatch`（NFC、全形 ASCII→半形、全形空白→半形空白、去除前後空白；不做 NFKC、簡繁、模糊比對、不移除內部空白或標點）；比對相同只是候選，仍由老師選擇（D-44）；每批送出前讀本班未結束在籍的學生資料在記憶體中比對 | `docs/reviews/PR15-review-2.md`、ARCHITECTURE §6.5 |
| D-66 | **W1-A 鍵盤驗收路徑**（M6 G-1，2026-12-04）：依 W1-A 實際存在的頁面與合法導覽（A1、A4、C1～C3、S1～S3、R1、R2、M1、P4、A3、E1～E3），不強制依頁面編號跳轉；DESIGN §6 原 P1～P3 路徑屬 W1-C，保留到該階段 | DESIGN §6、`docs/plans/M6-01-baseline.md` §2 |
| D-67 | **M6 風險分級**（G-2）：整體 L3 規劃；M6-01 L1、M6-02 L2（與 M6-03 合併送審 L3）、M6-03 L3、M6-04 L2（限量測）、M6-05 L2、M6-06 L1～L2；權限、隔離、Rules、受控寫入、交易、一致性、SDK 安全的修正一律 L3 | M6-01-baseline §2 |
| D-68 | **效能門檻先量測再提出**（G-3）：目前沒有載入時間、延遲、讀取預算、體積、記憶體上限，不得自行設為發布 Gate | M6-01-baseline §5 |
| D-69 | **主程式體積**（G-4）：Vite 500 KB 提示不直接視為失敗；不授權程式碼拆分、SDK 拆分、讀取架構變更或提高警告門檻 | M6-01-baseline §2 |
| D-70 | **相依漏洞**（G-5）：M6-01 初步分析、M6-06 最終驗收；RC 前須處置或負責人正式決定；不得 `npm audit fix --force`、不得擅自變更 Firebase SDK。**方案 A（A＋D 分階段，2026-12-04 確認）**：維持現有 SDK、追蹤上游、不立即 overrides、RC 前重新決定；不是剩餘風險接受（OPEN — MONITORING） | `docs/reviews/W1-A-dependency-security-baseline.md` |
| D-71 | **儲存庫治理**（G-6）：**方案 A，2026-12-04 正式確認**：暫時維持公開（不是永久授權；D-31「私人」暫緩、不刪除），維持 Pages 停用、main ruleset 與三項必要 CI，禁止真實資料、正式憑證與敏感內容；正式部署或使用真實資料前重新核對。Environments、連接器、歷史內容等未驗證項目見 M6-01-baseline §3.2（G-6 PARTIAL） | M6-01-baseline §3 |
| D-72 | **Excel 實機樣本**（G-7）：由負責人以 Microsoft Excel 存出虛構樣本；其他軟體只作補充；未提供前不得標 PASS | `docs/plans/M6-device-compatibility-plan.md` |
| D-73 | **iPad 實機是 W1-A RC 必要條件**（G-8）；Playwright 模擬不能取代；環境未具備時 NOT RUN／BLOCKED，不得自行部署正式 Firebase | 同上 |
| D-74 | **名冊成本只做評估**（G-9）：不授權反正規化、全域索引、跨批次持久快取、新資料模型、強一致鎖或弱化 D-44／D-65 | M6-01-baseline §5 |
| D-75 | **教師操作說明**（G-10）：儲存庫中的獨立文件，M6-06 撰寫；不新增站內說明頁 | M6-01-baseline §8 |
| D-76 | **iPad 實機環境採方案 B（只規劃）**（2026-12-05，PR #17 最終指令）：優先規劃獨立 Firebase 測試專案；**不授權**建立 Firebase／Google Cloud 專案、啟用 Authentication 或 OAuth、開啟 Firestore、部署 Hosting／Pages、修改程式或安全設定、開啟付費方案、使用真實資料。D-73 維持（NOT RUN／BLOCKED） | `docs/plans/M6-test-project-plan.md` |
| D-77 | **PR #17 合併與 Gate B 採方案 A**（2026-12-05）：文件先合併；Gate B 須待 G-6 必要核對完成，或剩餘事項由負責人明確重新定案，再另行取得正式開工授權；沒有預先授權 | `docs/reviews/PR17-final.md` §6 |

審查暫用編號對照（PR #6）：C-1＝D-45、C-2＝D-46、C-3＝D-47、C-4＝D-48、C-5＝D-49、C-6＝D-50、C-7＝D-51、R-01＝D-52。
| D-10 | **部署模式 A、B 都支援，外校優先 B**：負責人與同校同事共用負責人的專案（A）；外校朋友各自建立 Firebase 專案自架（B） | ARCHITECTURE §10 |

### 3.2 待討論（負責人指定，近期討論）

| # | 事項 | 目前預設 |
|---|---|---|
| Q-21 | **交接包**：學習扶助、代課交接時要包含哪些資料（學習表現、常規等）、傳遞方式、保存期限 | 不實作 |
| Q-18 | 課堂工具哪些值得留下 | 不實作 |
| Q-06 | 既有網站功能的去留與批次（`docs/LEGACY_FEATURES.md`） | 全部不實作 |

### 3.3 其他待決（有預設，可先依預設進行）

| # | 事項 | 預設（決定前） | 建議 | 需要時點 |
|---|---|---|---|---|
| Q-02 | 讀取：client 直接讀（Rules 檢查） | 採用 | Spark 下唯一可行做法 | — |
| Q-03 | 資料模型簡化：`principals/{uid}`、`classes/{cid}/members/{uid}`、收據改存命令欄位 | 採用 | 採用 | W1 前 |
| Q-05 | 前端加入 Vite 建置步驟 | 採用 | 採用 | M0 |
| Q-07 | （併入 Q-20）點名狀態與假別的中文名稱；名冊顯示姓名已決定（D-11） | — | — | — |
| Q-08 | Firestore 區域 | Emulator 不需要 | `asia-east1`（建立後不可改） | 建立正式專案時 |
| Q-09 | 正式專案（Spark）、部署位置（Firebase Hosting 或 GitHub Pages）、網域、App Check | 不建立、不部署 | 另立部署批次 | W1 之後 |
| Q-10 | 正式色票 | 暫定 tokens | 負責人操作後決定 | 任何時候 |
| Q-11 | 分支保護（`main` 需 PR、禁止強制推送）、是否沿用 ChatGPT 獨立審查 | `main` 需 PR；L2／L3 送審 | 負責人在 Settings 設定 Ruleset | M0 前 |
| Q-13 | 舊儲存庫的處理 | 保留不動，唯讀參考 | 加註後封存 | 任何時候 |
| Q-14 | 資料處理說明（**待辦：寫入 D-51 的 SDK heartbeat IndexedDB 例外**；誰保管資料、專案擁有者看得到什麼、各校規定由使用者確認、保存與刪除） | 不使用真實資料 | 部署前撰寫（D-09） | 部署前 |

**沿用的既有決定**：後端 Firebase；架構決策 A（班級精確授權）、B（敏感請假資訊分離）、C（依 D-01 修訂）；既有網站只參考功能（基準 `cdaf91e`）；「沒有權限」與「不存在」相同；請假不自動改寫點名；送出結果規則（SPEC §4.3）。

## 4. 開發順序（W1-A）

| 步驟 | 內容 | 風險 | 完成條件（SPEC §5） |
|---|---|---|---|
| M0 ✅ PR #1 | 專案骨架：`package.json`、Vite、`firebase.json`（`demo-classroom-management`，Auth／Firestore Emulator）、Firebase 設定檔外部化（ARCHITECTURE §10）、ESLint、CI（不部署） | L1 | `npm run dev` 開空白頁；CI 綠燈 |
| M1 ✅ PR #2 | seed＋`firestore.rules`：授權函式（空間主人）、白名單、個人空間、建班、名冊、課表、受控寫入樣板＋Rules 單元測試 （🔍 PR #2 已依 D-33 改寫，審查中） | L3 | 第 14 項；每條規則有允許與拒絕案例；`get()` 次數在上限內 |
| M2 ✅ PR #4 | 資料存取層：受控寫入樣板、收據查詢、錯誤對應、測試注入點（回應遺失、額度用完）＋單元測試 | L3 | 第 8–11 項的資料層部分；＋**§4.1 Gate：M2 共同、REV-010、REV-012** |
| M3 ✅ PR #6（`8430cf6`） | 登入與帳號：A1–A4、帳號列、登出與換帳號清除、E1–E3、P4 送出結果元件（ver.Next `web/app.js` 只參考邏輯，未取得原始碼；依 SPEC §4.3、DESIGN §4 重寫） | L3 | 第 1、2、12、13、15 項；＋**§4.1 Gate：REV-021、REV-013-R3** |
| M4 ✅ PR #12（`7c6012f`） | 使用者名單、我的班級（含今天的課）、建班、班級設定、節次與日曆設定、課表與調課 | L3 | 第 3、4、6、7 項；＋**§4.1 Gate：REV-011、REV-012** |
| M5 ✅ PR #15（`01aaa44`） | 名冊與匯入（Excel／CSV／貼上） | L3（D-57） | 第 5 項；＋**§4.1 Gate：REV-010** |
| M6 🔍 M6-01 ✅ PR #17（`5d5660d`）；Gate B 未授權 | W1-A 整合與發布準備（Integration & Release Readiness）：規格覆蓋、完整教師操作旅程、安全與異常整合驗收、Spark 成本、介面與相容性、Release Candidate 與 Q-09 演練準備（`docs/plans/M6-pre-implementation.md`）。不新增業務模組；**實作尚未授權** | 原列 L2；**D-67（2026-12-04）定案**：整體 L3，各工作包依 D-67 分級 | 全部；結果分「已通過／未執行／只經人工檢視」 |

W1-B（作業）在 W1-A 完成後接續（**開工 Gate：D-64「恢復在籍」已提供**）：M7 Rules＋資料層、M8 日曆與批改時間、M9 作業清單與登記（含自動轉缺交）、M10 學生紀錄與總覽、M11 E2E。W1-C（點名與請假）接續：M12 Rules＋資料層、M13 請假紀錄（導師班）、M14 今日點名（導師班）、M15 節次點名（科任班）、M16 統計與匯出、M17 E2E。

### 4.1 後續階段強制驗收 Gate（PR #2 審查 REV-010～012）

M1 只建立 Rules；以下是後續步驟**必須**通過的驗收條件。沒有通過，該步驟不得宣稱完成。本階段只建立規格與 Gate，不提前開發。

**M2 共同（保留自 SPEC §5、ARCHITECTURE §6）**　狀態：M2 資料層已實作與測試（`test/unit/data-core.test.js`、`test/data/submit.test.js`），待審查
- **完整命令比對**：收據已存在時，比對凍結命令與收據的 `commandType`、`targetType`、`targetId`、`expectedVersion`、`intent`（契約見 ARCHITECTURE §6.1）。全部相同＝已完成，任何不同＝`OPERATION_REUSE_MISMATCH`。每種命令都要有「同一 `operationId`、不同輸入」的測試。
- **回應遺失**（SPEC §5 第 10 項）：測試注入「交易成功後回應遺失」→ 顯示「結果尚未確認」→ 查詢結果取得同一份收據 → 只有一次修改。
- **版本衝突**（SPEC §5 第 8 項）：`expectedVersion` 不符 → `VERSION_CONFLICT`，不覆蓋；重新讀取後由使用者建立**新**操作。

**REV-010｜M2、M5：名冊分批匯入**　狀態：**PASS**（PR #15 三輪 L3 審查，合併 `01aaa44`）。M2 資料層（`roster.js`、`sequence.js`、`test/data/sequence.test.js`）＋M5 畫面與 E2E（`ui/roster-pages.js`、`test/e2e/m5.spec.js`、`review-pr15-r1*.spec.js`、`review-pr15-r2.spec.js`）；保守停止與結束這次匯入（REV-046 方案 A）；延後凍結的讀取綁定序列所屬的工作階段（REV-044、REV-044-R2）。M6 跨模組回歸須保留
- **分批**：每批最多 4 人（D-40），依序送出，同一班同時只有一批在處理。
- **逐批版本**：每批以最新的 `meta/roster` 版本作為 `expectedVersion`。衝突時重新讀取名冊、重新檢查，才能為剩下的人建立新的批次操作；不得自動覆蓋。
- **座號檢查**：每批送出前，與「最新名冊＋本次已完成的批次」比對座號與學生是否重複（Rules 只檢查同一批之內）。
- **穩定 operationId**：確認匯入時，一次凍結整個匯入計畫：批次切分、每批的 `operationId`、學生 ID、在籍 ID。重送與續傳沿用，不重新產生。
- **部分完成**：畫面逐批顯示「已完成／結果尚未確認／衝突／未獲允許／尚未送出」，不得把整次匯入顯示為成功或失敗。
- **依序停止**（PR #15 REV-046 方案 A，現行契約）：第一個未完成的批次停住後面所有批次；結果不明先以原 operationId 查詢；確定失敗後老師可「結束這次匯入」（只取消從未凍結、從未送出的批次，已完成的批次與收據保留），再以最新名冊重新規劃。〔歷史：M5 第一版讓其他批次繼續，已由方案 A 取代；M6 的驗收以依序停止為準。〕
- **收據查詢**：結果不明的批次以原 `operationId` 查收據，查到即已完成。
- **安全續傳**：只續傳尚未確認完成的批次；有結果不明的批次時，先查詢再續傳。重新整理後凍結計畫消失，改以重新讀取的名冊判斷，已存在的學生提示重複、不重建。
- **驗收**：E2E 以測試注入點分別讓第 N 批「回應遺失」「版本衝突」「無權限」，結果都符合上述規則；完成後名冊與來源一致、沒有重複學生（SPEC §5 第 5 項）。

**REV-011｜M4：課表與調課的解析**　狀態：**PASS**（PR #12 第 2～4 輪複驗，合併 `7c6012f`）。M4 已實作與測試（`web/src/data/calendar.js`、`test/unit/calendar.test.js`、`test/e2e/m4.spec.js`）；PR #12 第 1 輪補 0 節（D-54、REV-038）
- **跨學期課表參照**：某一天使用該日期所屬學期的 `timetables/{termId}`。學期起訖取自 `settings/terms`（D-42）；不得以「目前學期」硬編碼。
- **封存班級**：Rules 只在寫入時檢查班級未封存，所以既有格子可能指向後來封存的班。M4 須定義並測試其顯示（標示已封存、不可進入點名），不得讓它從畫面消失而不說明。
- **有效節次**：格子或調課的節次超過 `settings/schedule` 當天的節數時（例如節數改少），須標示，不得當成正常課程。
- **調課撤回**：`status: removed` 後，當天實際課表回到學期課表；取消（`cancel`）與撤回須能區分。
- **日曆與補課日**：依 D-42（`calendarDays/{date}`；假日當天的調課 `add` 不生效並標示）。假日不顯示課程；補課日依指定的星期顯示（SPEC §5 第 6 項）。
- **驗收**：上述每一項都有單元測試（實際課表解析）與 E2E。

**DATA-HOL-115｜國定假日官方清單的資料啟用（D-55、REV-039、REV-036-R4-C3）**　狀態：DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE（2026-12-02）；M4 已在此狀態下合併（`7c6012f`）。啟用須**同時**通過 A 組（官方資料核對，第 1～8 點）與 B 組（REV-036-R4-C3 程式修正，第 9 點），再以獨立 PR 取得負責人核准，才能把 `verified` 改為 true 並開放批次匯入
- 現況：`web/src/data/holidays.js` 的 115 學年度清單 `verified: false`、`checkedAt: null`、`sources: []`；正式建置不提供批次匯入，老師逐日加入例外日。測試建置的虛構核對紀錄（`useVerifiedHolidays`）只供 E2E，**不得**當成正式資料。
- 獨立資料 PR 的要求：
  1. 逐日核對 115 學年度清單與人事行政總處公告（含紀念日及節日實施條例）。
  2. 區分法定節日、補假及調整放假（`kind`）。
  3. 不把行政機關辦公日曆直接當成學校行事曆（學校自訂的行事曆仍由老師逐日加入）。
  4. 記錄官方來源（標題與網址）、適用期間及**實際**核對日期；不得虛構來源或日期。
  5. 以測試確認清單完整、日期合法、沒有重複。
  6. 只有完成核對與上述測試後才能改為 `verified: true`。
  7. 保留老師的差異預覽與確認，不自動套用。
  8. 以獨立 PR 交付並取得負責人核准。
  9. **修正 REV-036-R4-C3（PR #12 第 4 輪，2026-12-02 負責人決定延後至此 Gate；狀態：未修正、未關閉）**：`web/src/ui/reread-targets.js` 的 `calendarDay.set` 目標以月份為 id，`targetsOfAll` 依 id 去重只保留第一個命令的單日讀取鍵，`rereadStatus` 以「任一鍵讀到」判斷，因此同一個月份有多個日期時，只讀到其中一天就會判定該月份已重新讀取（例：10/10、10/25 只讀到 `day:…:2026-10-10` → ok）。修正為：整月讀取成功，或該月份所有修改日期都已重新讀取，才算該月份完成（或更保守：同月份多日期只接受整月讀取）；不得只把所有單日鍵合併後沿用「任一鍵讀到」。必要測試：同月份兩筆只讀第一天、只讀第二天都不是 ok；整月讀取成功才 ok；若累計單日讀取，須所有修改日期都讀到；反轉命令順序結果一致；跨月份序列與單日情境維持正確；不增加背景 I/O。**官方資料核對與本項修正、回歸測試都通過之前，不得啟用批次匯入（`verified` 維持 false）。**
- 不影響：手動單日設定、多格課表、寫入、收據、版本、權限與帳號隔離（第 4 輪審查結論）。
- **M5 注意**：名冊等多筆資料的確認方式不得直接沿用「依月份（或其他群組）去重後任一鍵讀到即算」的判斷。
- 開發環境目前連不到 `www.dgpa.gov.tw`、`law.moj.gov.tw`；需要負責人核對，或開放這兩個網站的連線。

**REV-043｜W1-B、W1-C：修改已有紀錄的日期時提醒（D42-Q7、D-56）**　狀態：強制 Gate，M4 不實作
- 修改學期、例外日、節數或課表，會改變某些日期是否上課或有哪些課時：若這些日期已有作業或點名紀錄，確認前列出受影響的班級與日期；**不回頭改寫**已有紀錄。
- **驗收**：W1-B 與 W1-C 各自以 E2E 涵蓋「已有紀錄的日期被改成假日」「節數改少」「學期起訖改變」的提醒，以及紀錄不被改寫。

**M5 承接的 Gate（PR #12 最終核准，2026-12-02）**
- 必須承接：REV-010（名冊分批、部分完成與安全續傳）、REV-020（所有名冊寫入入口的重複辨識與座號唯一）、D-44（重複匯入策略）、REV-033（非同步操作的來源工作階段）、REV-034（草稿與業務目標隔離）、REV-036（序列 P4 與命令實際目標的重新讀取）、REV-040（送出控制）、REV-041（序列的帳號生命週期）。
- **不得**直接套用「依月份（或其他群組）去重後任一鍵讀到即算」的判斷（REV-036-R4-C3 的缺陷）來確認多筆名冊目標；須以實際修改的資料目標與必要的讀取範圍判定是否已重新讀取。
- 開工前置：`docs/plans/M5-pre-implementation.md`。

**REV-020｜M5：既有座號檢查與重複匯入辨識**（PR #4 審查第 1 輪）　狀態：**PASS**（PR #15，合併 `01aaa44`）：匯入、貼上、手動新增、調整座號都在送出前以伺服器讀取檢查座號；學號擁有者（多位＝NUMBER_AMBIGUOUS，REV-050）；沒有學號的列以最新名冊重新辨識候選人（REV-045），老師的決定綁定候選人（REV-045-R2）；姓名比對 D-65。M6 跨模組回歸須保留
- 所有名冊新增與座號調整的入口（匯入、貼上、手動新增、調整座號）都必須在送出前，以**伺服器讀取**的最新名冊檢查既有座號，並以 `meta/roster` 版本保證「檢查之後名冊被改就衝突」。
- **重複匯入的辨識策略必須明確定義，並經負責人確認**；不得直接依姓名推定學生身分。**M5 已實作（PR #15）**：D-44（有學號比學號；沒有學號時座號或以 D-65 比對規則同名者逐筆由老師確認，決定綁定候選人）、D-62（學號以文字讀取、空間內唯一以伺服器讀取檢查、多位擁有者＝NUMBER_AMBIGUOUS）、D-65（保留原始姓名、統一比對）。〔歷史：M2 的暫定做法以「同座號＋同姓名」列為 `ALREADY_IN_ROSTER`，已由上述契約取代。〕
- **驗收**：每個入口都有「座號已被占用」「檢查後名冊被改」「重複匯入」的 E2E。

**REV-021｜M3：測試注入模組不進正式建置**（PR #4 審查第 1 輪）　狀態：M3 已實作與測試（`check:bundle`、`check:bundle:e2e`、`test/e2e/production.spec.js`、`test/e2e/results.spec.js`）；PR #6 第 1 輪（REV-028）補上：測試建置也只能用 demo- Emulator、注入安裝前再次確認、以實際的 `dist-e2e` 產物完成回應遺失與額度用完（`test/e2e/dist-e2e.spec.js`）；**PR #6 最終審查 PASS**（2026-12-01，合併 `8430cf6`）
- 接上實際介面與測試建置後：
  - **正式建置**的負向測試：`dist/` 不含 `testing/faults.js` 與注入標記（`check:bundle`），而且正式程式無法開啟注入；
  - **測試建置**的正向測試：注入點可用，E2E 能以注入完成 SPEC §5 第 10、15 項。
- `check:bundle` 目前只能證明「沒有被匯入」（`main.js` 尚未使用資料層）；M3 必須擴充為上述兩種測試。

**REV-013-R3｜M3：嘗試紀錄與登入生命週期**（PR #4 第 3 輪複驗；第 4 輪保留並補充）　狀態：M3 已實作與測試（`web/src/app/session.js`、`test/unit/session.test.js`、`test/e2e/results.spec.js`）；PR #6 第 1 輪（REV-022、023、027）補上：立即隔離與安全收尾分開、操作綁定工作階段（舊操作參照不能 I/O）、退役一律在所有送出結束之後（`test/unit/review-pr6-r1.test.js`、`test/e2e/review-pr6.spec.js`）；第 2 輪補上收尾鎖、登出意圖與重試（`test/unit/review-pr6-r2.test.js`、`test/e2e/review-pr6-r2.spec.js`）。**M3 部分最終審查 PASS**（2026-12-01，合併 `8430cf6`）；**M4 接入部分 PASS**（PR #12 第 4 輪，合併 `7c6012f`）；未完成序列的保留與捨棄：M4 已接上（`test/unit/session-m4.test.js`：同帳號重新登入保留並在新的工作階段續傳、換帳號退役、舊參照不能 I/O）；M5 名冊分批待驗收
- **同帳號重新登入**且仍保留「結果尚未確認」的操作時：**不得**呼叫 `resetAttemptRegistry()`，必須保留提交歷史（`reachedCommit`、`mayHaveWritten`、嘗試代數），重新登入後可查詢與重送同一操作（SPEC §4.3 第 6 點）。
- **不得在操作仍執行中時清除**：`resetAttemptRegistry()` 在有操作執行中時會拒絕；M3 必須先讓執行中的操作結束（或等待），再清除。
- **換帳號**：清除紀錄，已知的 `operationId` 轉為已退役，舊操作不得再被送出（送出回 `OPERATION_RETIRED`）；同時清除凍結操作與畫面（SPEC §4.2 第 5 點）。
- **未完成的序列**（名冊分批、多格課表）：同帳號重新登入時保留序列狀態與已凍結的命令，續傳沿用；換帳號或登出時一併捨棄，不得在新帳號下續傳。
- **清除歷史不得讓已送出過的舊 `operationId` 被誤認為全新的首次操作**（退役規則已實作；M3 不得以其他方式繞過，例如重新載入資料層模組而保留舊操作）。
- **驗收**：E2E 涵蓋同帳號重新登入後查詢、換帳號後舊操作無法送出、登出時操作執行中的處理。

**REV-012｜M2、M4：多格課表的逐筆受控寫入**　狀態：**PASS**（現行多格課表序列；PR #12 第 4 輪、負責人最終核准，合併 `7c6012f`；序列 P4 收尾 REV-036-R2-A／B、R3-C1／C2 CLOSED）。M2 資料層部分已實作與測試（`timetable.js`、`sequence.js`）；M4 畫面與 E2E 已實作（`session.startSequence`、`ui/sequence-card.js`、`test/unit/session-m4.test.js`、`test/e2e/m4.spec.js`）；PR #12 第 1 輪補序列的 P4（REV-036）與生命週期 E2E（REV-041，`test/e2e/review-pr12-r1b.spec.js`）；第 2～3 輪補整體狀態、動作矩陣、重新讀取綁定命令實際目標（`review-pr12-r2`、`review-pr12-r3`）。多筆日曆（國定假日）的同月份多日期重新讀取判斷另見 DATA-HOL-115 第 9 點（REV-036-R4-C3，未修正）
- 一次編輯多格時，每一格是一個獨立的受控寫入，各自凍結 `operationId` 與 `expectedVersion`，依序送出。
- **部分成功**：逐格顯示結果（已完成／衝突／結果尚未確認／未獲允許），不得整體顯示成功。
- **結果未確認**：以原 `operationId` 查收據；「重新送出同一操作」不會重複修改。
- **安全重送**：只重送結果未確認或尚未送出的格子；衝突的格子重新讀取後由使用者重新確認。
- **驗收**：E2E 以測試注入點讓第 N 格「回應遺失」「版本衝突」，結果符合上述規則。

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

- **Emulator 三元運算子缺陷**（M3 PR #6 發現；cloud-firestore-emulator v1.22.0）：三元運算子的分支中，第一次出現「路徑依賴另一次 get 的 get」（例如 `opIn(actorHome())`）時，Emulator 丟出 `IllegalStateException: ternary operator predicate is always boolean`，SDK 無限重試而不回 `permission-denied`。與 `resource == null` 無關（一般 create、update 也會發生，見 `test/rules/emulator-ternary.test.js`）。全集合探測 388 種寫入只有 allowlist 的 update 規則受影響，已改寫為 `(P && A) || (status == 'revoked' && B)`，行為不變。**之後的 Rules 不要在三元運算子分支中第一次使用相依的 get**；`test/rules/upsert-all.test.js` 會抓到。正式環境是否有相同缺陷未知（Q-09 之後驗證）。
- **Emulator 不等於正式環境**：Emulator 的 Firestore 交易用鎖（約 2 秒逾時），正式環境是樂觀並行；衝突與競爭的行為要在正式專案另外驗證（Q-09 之後）。
- **「確定未提交」的判定**（PR #4 第 2、3 輪）：只採用「從未有 callback 走到提交」或「伺服器驗證收據不存在」兩種證據，且同一操作沒有其他嘗試在進行中。依賴兩項：operationId 不離開分頁（若日後讓凍結操作跨分頁或持久化，必須重新設計），以及「已結束的提交 RPC 不會延遲套用」的假設（ARCHITECTURE §6.2）。M3 的生命週期規則見 §4.1 REV-013-R3 Gate。
- **Emulator 交易競爭回 permission-denied**（M2 實測）：兩個分頁同時送出時，後送出的一方在 Emulator 得到 permission-denied（正式環境應為 aborted）。資料層以「再讀一次目標版本」判斷為衝突（ARCHITECTURE §6.2）；正式環境的行為須另外驗證（Q-09）。
- **同一個 SDK 實例讀取被拒後不會自動恢復**（M1 Emulator 實測）：權限改變後再讀同一文件仍被拒，新實例才正確。M3 以「每個登入工作階段一個 Firestore 實例」處理（ARCHITECTURE §6.3）；同一工作階段中權限改變（例如白名單恢復）仍需重新登入，正式環境須另外確認。
- **跨分頁的 Auth 同步**（PR #6 第 1 輪發現，已核對 SDK 原始碼）：SDK 只在啟動時選定的保存方式上監聽其他分頁的 storage 事件；`initializeAuth` 的保存方式順序必須是 local 在前（ARCHITECTURE §6.3）。改順序前，之後才勾選常用裝置登入的分頁收不到其他分頁的登出。
- **前一個帳號的送出一直不結束**（PR #6 第 1 輪）：新帳號要等它結束才啟用；超過 10 秒畫面提示重新整理（重新整理後先前的結果無法自動確認）。
- **舊實例結束失敗**（PR #6 第 2 輪）：不啟用下一個帳號，只能「再試一次」或重新整理頁面。
- **登出是整個瀏覽器的**（PR #6 第 2 輪；**D-52 負責人接受，列入正式環境演練**）：呼叫 `signOut` 前會確認 Auth 仍是原帳號；但在確認與送出之間極短的時間內另一個分頁登入，仍可能被登出（Firebase Auth 沒有只登出某個 uid 的 API）。
- **A4 離線時不自動送出**：只有 mock 證據（E2E 無法在登入流程中精確切換離線）。
- **Google 彈出視窗沒有自動化測試**（M3）：Auth Emulator 的彈出視窗需要 `apis.google.com`；E2E 在測試建置以模擬憑證登入，彈出視窗的實際流程（含彈窗被擋）只經人工檢視程式，須在正式環境演練時手動確認。
- **Firebase SDK 的 IndexedDB `firebase-heartbeat-database`**（M3 實測）：`@firebase/app` 自行建立，只存 SDK agent 與使用統計日期，沒有帳號或資料。**D-51 負責人接受**（例外只限 heartbeat）；須寫入資料處理說明（Q-14）。
- **GitHub Pages 已啟用**（M3 合併後觀察）：儲存庫設定中的 GitHub Pages 會把 `main` 的文件以 Jekyll 建置並發佈（`pages build and deployment`）。合併 `8430cf6` 時因 `docs/reviews/PR6-review-*.md` 含不合法的 UTF-8 而失敗，已於 M3 收尾修正。這是儲存庫設定，與 W1「不部署」的範圍（Q-09）是否一致，請負責人確認；Claude 不修改 Settings。
- **Emulator 評估 allowlist 的 update 規則時內部錯誤**（M3 發現）：不帶前提的 `setDoc`（upsert）寫 `allowlist/{e}` 時，Emulator 同時評估 update 規則，在三元運算子處丟出 `IllegalStateException: ternary operator predicate is always boolean`，SDK 把錯誤當成可重試而一直重送，沒有回 `permission-denied`。網頁端不會發出這種寫入；正式環境的行為未知。**已由 PR #8 處理**：allowlist update 規則改寫三元運算子（行為不變）並新增 upsert Rules 測試；原因與範圍見上一條「Emulator 三元運算子缺陷」。
- **D-62 學號重複的跨班競態**（PR #15 REV-050）：RESIDUAL RISK — OWNER ACCEPTED；既有的重複由預覽、手動新增與每批送出前擋下（NUMBER_AMBIGUOUS），不是 FIXED。
- **D-65 Unicode 組合字元的轉換順序**（PR #15 第 3 輪，NON-BLOCKING FOLLOW-UP）：`normalizeNameForMatch` 先 NFC、再全形 ASCII→半形，「全形拉丁字母＋組合重音」可能與預先組合的字不相等；已核准版本不修改。日後修改須驗證冪等、原始姓名保存與 D-44、D-65 行為。
- **名冊的讀取成本**（MEASURE-30-R2）：沒有學號的匯入每批讀本班學生（30 人空班 312、已有 30 人 910 次讀取）；M6 整合效能評估時再看，未經負責人定案不做反正規化、全域索引或跨批次快取。
- **儲存庫公開**（D-71）：負責人 2026-12-04 決定暫時維持公開（D-31 暫緩）；GitHub Pages 已停用（`has_pages:false`）；main ruleset 要求三個 CI 檢查。儲存庫只能放虛構資料（Q-14 前）；`check:safety` 不是完整的歷史稽核。
- **Rules 無法檢查的部分**：同一班座號與**既有**名冊不重複（同一批內已檢查），由 M5 網頁端檢查；只影響主人自己的資料。
- **名冊每批 4 人**（D-40）：30 人的班要分 8 次受控寫入；M5 須逐批處理「結果尚未確認」。
- **Emulator 的存取計數可能與正式環境不同**：`exists`＋`get` 分開計算、批次中每份文件 10 次上限等，都是 Emulator 實測；正式環境須另外驗證（Q-09）。
- **第一次登入不能先讀收據**（D-37）：個人空間建立前 `owner(w)` 不成立；網頁端以 `principals/{uid}` 是否存在判斷。
- **seed 名冊不是原 fixtures**：M1 無法存取 `class-management-next`，名冊為重新產生的虛構資料；取得權限後再替換。
- **節次未處理**（上游 G-4）：請假更正只改 `dayPart`，`periodRefs` 不重算。
- **請假適用提示**（上游 G-1／G-4）、**投影去識別**（G-9）、**敏感備註**（G-10、D-06、D-15）：都還沒有規則，不實作。
- **先前的驗證結果都是 `UNATTESTED`**：B4 的寫入語意在 Emulator 與 hosted 上與契約一致，但不是正式 PASS；本儲存庫的測試要自己重新證明，不能沿用先前的結果。
- **瀏覽器端 Firebase 設定值**（apiKey 等）不是秘密，但正式環境仍需 App Check 與 Rules 保護；不要把服務帳號金鑰放進儲存庫。
- **Spark 額度**：超過每日免費額度時，當日其餘操作會失敗直到重置；每批功能須附讀寫量估算（ARCHITECTURE §2.1）。
- **Rules 是唯一防線**：沒有伺服器程式可以補救，Rules 測試的完整度直接決定安全性。

## 7. 測試結果

### M5 合併（PR #15，2026-12-03）

| 項目 | 結果 |
|---|---|
| Final Reviewed Head | `fe7652bc60e22d64a19e2c327697f382344cb4d6`（Base `4aba290`，審查時 CI merge `e94d320`，CI run 46841625422：Unit 361、Rules 370、Data 73、E2E 166，三個 job 通過） |
| 合併 | `01aaa449111336538a538279a6cf9b62a1039ca5`（負責人 2026-12-03 05:37 UTC；parents＝`4aba290`、`fe7652b`；tree＝`e94d320` 的 tree `f911382`） |
| `main` push CI | run 47043970353 三個 job 通過：Unit 361/361、Rules 370/370、Data 73/73、E2E 166/166、安全檢查、正式建置不含注入點、測試建置含注入模組 |
| 合併後核對（Claude，2026-12-04） | 國定假日清單 115 學年度 `verified:false`、`checkedAt:null`、`sources:[]`；沒有恢復在籍（D-64）的程式；`firestore.rules` 的變更只有審查過的 studentNumber |

### M5 第 2 輪複驗修正（PR #15，REV-044-R2、REV-045-R2、D-65，2026-12-02，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 361/361（新增 `review-pr15-r2.test.js` 19 項；6 項改以 `bindDecision` 綁定決定、1 項姓名改為原始文字） |
| Rules | `npm run test:rules` | 已通過 370/370（Rules 未修改） |
| 資料層 | `npm run test:data` | 已通過 73/73（新增 `review-pr15-r2.test.js` 5 項、`measure-30-r2.test.js` 6 項） |
| E2E | `npm run test:e2e` | 已通過 166/166（CI run 46840995839；新增 `review-pr15-r2.spec.js` 11 項。本機完整執行 165/165 在加入「null」測試之前，該測試另外執行通過） |
| E2E 重複 | review-pr15-r1／r1b／r2、m5、m4、review-pr12-r2／r3、isolation，`--repeat-each 5` | 已通過 375/375 |
| 反例（修正前） | 最終版測試檔在 `8270677`（＝`616df21`＋測試） | 單元 17 失敗／2 通過、資料層 3 失敗／2 通過、E2E 6 失敗／4 通過 |
| MEASURE-30-R2 | `measure-30-r2.test.js` | 寫入 100 不變；用戶端讀取：有學號 209、沒有學號空班 312（R1 208）、已有 30 人 910（R1 566）、混合 919、停用 10 人 910、來源中同名 312；只算匯入每日約 4,380／3,360／1,410 人 |
| 截圖 | `docs/screenshots/m5-r2/`、`m5-r1/`（重新產生） | 決定失效四種尺寸；預覽的「null」字樣修正 |
| lint、建置、安全檢查 | 同上 | 已通過 |

### M5 第 1 輪審查修正（PR #15，REV-044～REV-050，2026-12-02，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 342/342（新增 `review-pr15-r1.test.js` 26 項；預期變更見 `docs/reviews/PR15-review-1.md`） |
| Rules | `npm run test:rules` | 已通過 370/370（Rules 未修改） |
| 資料層 | `npm run test:data` | 已通過 62/62（新增 `measure-30-r1.test.js` 3 項；M2 的 freeze 讀取改用 `readRosterForBatch`） |
| E2E | `npm run test:e2e` | 已通過 155/155（新增 `review-pr15-r1.spec.js` 10 項、`review-pr15-r1b.spec.js` 14 項；`m5.spec.js` 4 項依 REV-045～048 更新預期） |
| E2E 重複 | review-pr15-r1／r1b、m5、m4、review-pr12-r2／r3，`--repeat-each 5` | 已通過 310/310（M4 P4 沒有退步） |
| 反例（修正前） | 最終版測試檔在 `d9b4a54`（＝`43ceff9`＋測試支援） | 單元 22 失敗／4 通過、E2E 15 失敗／9 通過（通過的都是回歸覆蓋） |
| MEASURE-30-R1 | `measure-30-r1.test.js` | 寫入 100 份不變；用戶端讀取：有學號 209→209、沒有學號 200→208、班上已有 30 人且沒有學號 558→566（每批多一次同名查詢）；Rules 上限 132；只算匯入每日約 4,380／4,410／2,130 人 |
| 四種尺寸截圖 | `docs/screenshots/m5-r1/` | 24 張（數字學號警告、學號屬於多位學生、依序停止、結束確認、已結束、名冊已變更）；無水平溢出 |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |
| 真正的 Excel 檔 | — | **只經人工檢視**（樣本為程式產生的 OOXML） |

### M5（`claude/m5-roster`，2026-12-02，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 316/316（新增 `roster-m5.test.js` 16 項、`session-m5.test.js` 4 項；`data-flow.test.js` 兩項依 D-44 更新暫定規則） |
| Rules | `npm run test:rules` | 已通過 370/370（新增 `student-number.test.js` 7 項、limits 4 人 20 字學號 1 項；upsert 探測加入學號） |
| 資料層 | `npm run test:data` | 已通過 59/59（新增 `roster-m5.test.js` 6 項） |
| E2E | `npm run test:e2e` | 已通過 131/131（新增 `m5.spec.js` 15 項）；`m5.spec.js` 另重複 4 次 52/52（加入 §10 兩項之前） |
| SPEC §5 第 5、8、9 項 | `m5.spec.js` | 已通過（貼上、CSV UTF-8／Big5、Excel；重新匯入不重複；版本衝突不覆蓋；連按兩次只新增一次） |
| REV-010 Gate | `m5.spec.js`、`roster-m5.test.js`（資料層） | 已通過：第 2 批回應遺失 → 只查詢第 2 批；第 2 批座號被占用＝衝突、其他批完成（**M5 第一版的行為，已由 REV-046 方案 A 取代為依序停止；不是 M6 的驗收要求**）；版本衝突；無權限；名冊與來源一致、沒有重複 |
| REV-020 Gate | `m5.spec.js` | 已通過：每個入口的座號已被占用、檢查後名冊被改、重複匯入 |
| 前置文件 §12 | `roster-m5.test.js`（單元）、`m5.spec.js` | 已通過：多批同一目標、順序反轉、部分讀取與其他班不算 |
| **30 人匯入讀寫實測**（§13） | `test/data/roster-m5.test.js`（`MEASURE-30`） | 空班 30 人、8 批：**寫入 100 份**（學生 30、在籍 30、收據 8、事件 8、稽核 8、修訂 8、名冊版本 8）；**用戶端讀取 209 次**（預覽 3、每批送出前檢查 129、交易內 16、完成後重新讀取 61）；Rules 文件存取上限 132 次（每批 9＋每人 2）。每人約讀 11.4 次（含 Rules 上限）、寫 3.3 份；以 Spark 每日讀 5 萬、寫 2 萬計，單純匯入約 4,400 人／日會先用完讀取額度（不含平常瀏覽，僅供估算） |
| 套件 | — | `read-excel-file` 9.3.17（MIT；相依 fflate、saxen、unzipper-esm、worker-f 皆 MIT）；打包成獨立的 chunk 66,616 bytes（gzip 18,673 bytes），只有匯入 Excel 時載入；`npm audit --omit=dev` 沒有新增問題 |
| 四種尺寸截圖、無水平溢出 | `docs/screenshots/m5/` | 20 張（R1 名冊、R2 來源、欄位對應、預覽與逐筆選擇、逐批結果） |
| 鍵盤操作 | 截圖腳本以 Tab 走過名冊頁 | 已通過（帳號列 → 導覽 → 匯入、回到班級 → 每列的新座號、調整座號、停用；焦點外框可見） |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |
| 真正的 Excel 檔（Microsoft Excel 存出的 .xlsx） | — | **只經人工檢視**：測試用 .xlsx 由 `test/support/xlsx.js` 產生（最小結構）；Big5 CSV 以位元組測試 |

### M4 第 4 輪複驗（PR #12，Reviewed Head `39d2685`，2026-12-02）

- 結論：CONDITIONAL APPROVAL；REV-036-R3-C1／C2 CLOSED；REV-036-R4-C3 由負責人延後至 DATA-HOL-115（未修正、未關閉）。
- 測試證據同第 3 輪修正（下表；CI run 46792595541 三個 job success）；收尾 commit 只更新文件，沒有程式或測試變更。

### M4 第 3 輪審查修正（PR #12，REV-036-R3-C1／C2，2026-12-02，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 反例（修正前，Reviewed Head `4a632ad`） | E2E `test/e2e/review-pr12-r3.spec.js` | 3/3 失敗（見 `docs/reviews/PR12-review-3.md`） |
| 單元測試 | `npm run test:unit` | 已通過 296/296（新增 `review-pr12-r3.test.js` 8 項） |
| Rules、資料層 | `npm run test:rules`、`test:data` | 已通過 362/362、53/53（Rules 未修改） |
| E2E | `npm run test:e2e` | 已通過 116/116（新增 `review-pr12-r3.spec.js` 3 項） |
| M4＋審查規格重複 5 次 | `--repeat-each 5` | 已通過 210/210 |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |

### M4 第 2 輪審查修正（PR #12，REV-036-R2-A／B／C、REV-040-R2，2026-12-02，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 反例（修正前，Reviewed Head `521aae4`） | 單元 `test/unit/review-pr12-r2.test.js`；E2E `test/e2e/review-pr12-r2.spec.js` | 見 `docs/reviews/PR12-review-2.md` |
| 單元測試 | `npm run test:unit` | 已通過 288/288（新增 `review-pr12-r2.test.js` 15 項） |
| Rules、資料層 | `npm run test:rules`、`test:data` | 已通過 362/362、53/53（Rules 未修改） |
| E2E | `npm run test:e2e` | 已通過 113/113（新增 `review-pr12-r2.spec.js` 9 項；`review-pr12-r1b.spec.js` 一項修正錯誤的斷言，見 PR12-review-2.md） |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |

### M4 第 1 輪審查修正（PR #12，REV-033～042，2026-12-02，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 反例（修正前） | 單元 `test/unit/review-pr12-r1.test.js`；E2E `review-pr12-r1.spec.js`、`review-pr12-r1b.spec.js`、`review-pr12-r1c.spec.js` | 單元 8 項在修正前失敗；E2E：r1 7/7、r1b 3/6（另 3 項是 REV-041 的生命週期覆蓋，修正前已通過）、r1c 3/3 在修正前失敗（見 `docs/reviews/PR12-review-1.md`） |
| 單元測試 | `npm run test:unit` | 已通過 273/273（新增 `review-pr12-r1.test.js` 20 項、`calendar.test.js` 0 節 3 項） |
| Rules、資料層 | `npm run test:rules`、`test:data` | 已通過 362/362、53/53（Rules 未修改） |
| E2E | `npm run test:e2e` | 已通過 104/104（新增 r1 10 項、r1b 6 項、r1c 3 項） |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |
| 四種尺寸截圖 | `docs/screenshots/m4/` | 40 張（新增國定假日未核對、差異預覽、序列無法存取時的重新登入）；無水平溢出 |
| 115 學年度國定假日清單 | — | **未核對**（開發環境連不到人事行政總處與全國法規資料庫）；核對前不提供批次匯入 |

### M4（`claude/m4-classes`，2026-12-01，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 250/250（新增 `calendar.test.js` 19 項、`session-m4.test.js` 6 項） |
| Rules | `npm run test:rules` | 已通過 362/362（新增 `calendar.test.js` 14 項；upsert 探測加入 D-42 路徑） |
| 資料層 | `npm run test:data` | 已通過 53/53（新增 `calendar.test.js` 6 項） |
| E2E | `npm run test:e2e` | 已通過 85/85（新增 `m4.spec.js` 11 項）；`m4.spec.js` 另重複 6 次 66/66（PR #12 第 1 輪審查時重新執行；原記錄的 60/60 是加入第 11 項之前的數字） |
| SPEC §5 第 3、4、6、7 項 | `m4.spec.js` | 已通過 |
| REV-011 Gate | `test/unit/calendar.test.js`、`m4.spec.js` | 已通過：跨學期 termId、封存班級標示、節數超過、取消與撤回、假日／補課日（D-42） |
| REV-012 Gate | `session-m4.test.js`、`m4.spec.js` | 已通過：第 2 格回應遺失、第 3 格衝突逐格顯示；續傳只查詢第 2 格、不重送；只修改一次 |
| 讀取完成時重建不清掉表單 | `m4.spec.js`「讀取完成時重建畫面」 | 已通過；拿掉修正時失敗（已確認） |
| 四種尺寸截圖、無水平溢出 | `docs/screenshots/m4/`（32 張：C1、C2、C3、S1、S2、S3、M1、REV-012 結果） | 已通過（截圖用的暫時腳本未提交）；手機的課表在表格框內左右捲動 |
| 鍵盤操作 | 截圖腳本以 Tab 走過帳號列、導覽、結果元件與班級清單 | 已通過（順序正確、焦點外框可見） |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |
| 國定假日清單 | — | **只經人工檢視**；未與官方公告核對 |
| 螢幕報讀 | — | 只經人工檢視 |
| 正式環境 | — | 未執行 |

### M3（`claude/m3-auth`，PR #6 第 2 輪複驗修正後，2026-12-01，本機 Node 22＋Auth／Firestore Emulator；Playwright 1.63.0 Chromium）

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 225/225（第 1 輪新增 22 項；第 2 輪新增 `review-pr6-r2.test.js` 12 項） |
| E2E | `npm run test:e2e`（emulators:exec＋seed） | 已通過 74/74：測試建置 69（含第 2 輪 `review-pr6-r2.spec.js` 6 項）、正式建置 2、實際 `dist-e2e` 產物 3 |
| 第 1 輪反例（修正前，Reviewed Head `9344ab8`） | 見 `docs/reviews/PR6-review-1.md` | 單元 17/22 失敗（另 5 項是回歸防護）；E2E 15/19 失敗 |
| 第 2 輪反例（修正前，Reviewed Head `e4a9b42`） | 見 `docs/reviews/PR6-review-2.md` | mock 9/12 失敗（另 3 項是回歸防護）；E2E 5/6 失敗（另 1 項是回歸防護）；A→B→C 只有 mock |
| SPEC §5 第 1、2、10～13、15 項 | `login.spec.js`、`results.spec.js`、`isolation.spec.js` | 已通過（同上一版，另加 REV-022～030 的反例） |
| REV-013-R3 Gate | `session.test.js`、`review-pr6-r1.test.js`、`results.spec.js`、`review-pr6.spec.js` | 已通過：同帳號重新登入重新綁定；換帳號捨棄並退役（所有送出結束之後）；送出中登出等結果；舊操作參照不能 I/O |
| REV-021 負向／正向 | `check:bundle`、`production.spec.js`；`check:bundle:e2e`、`dist-e2e.spec.js` | 已通過：正式建置不含注入點；**實際測試建置產物**可注入；非 demo- 設定被拒 |
| D-43 | `login.spec.js`、`review-pr6.spec.js` | 已通過：預設不勾（登出後也重設）；未勾選＝sessionStorage、實際關閉分頁後需要登入；勾選＝localStorage |
| 四種尺寸截圖、無水平溢出 | `viewports.spec.js` | 已通過：14 種畫面×4 尺寸，56 張（新增轉換中、登出沒有完成、重新整理後） |
| 鍵盤操作 | `login.spec.js`、`results.spec.js` | 已通過 |
| Rules、資料層 | `npm run test:rules`、`test:data` | 已通過 348/348、47/47（未修改） |
| lint、建置、安全檢查 | `lint`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e`、`check:safety` | 已通過 |
| A4 離線時不自動送出 | — | 只有 mock 證據 |
| Google 彈出視窗的實際流程 | — | **未執行**（需要 `apis.google.com`；只經人工檢視程式） |
| 螢幕報讀、`prefers-reduced-motion` | — | 只經人工檢視 |
| 正式環境 | — | 未執行（Q-09 之後） |

### allowlist upsert 修正（`claude/allowlist-upsert-rules`，2026-12-01，本機 Node 22＋Firestore Emulator v1.22.0／firebase-tools 15.37.0）

| 項目 | 命令 | 結果 |
|---|---|---|
| Rules 測試（修正後） | `npm run test:rules` | 已通過 348/348（既有 308＋新增 40：`upsert.test.js` 36、`emulator-ternary.test.js` 3、`upsert-all.test.js` 1） |
| 新測試在修正前的 Rules（`main` `86009e4`） | 同上，只跑 `upsert.test.js`、`upsert-all.test.js` | 37/37 失敗（全部逾時；探測 30/388 逾時，全在 allowlist）——證明測試能抓到缺陷 |
| 全集合 upsert 探測 | `upsert-all.test.js`（4 個身分 × 28 個路徑 × 3 種內容＋13 種收據命令） | 修正前兩次執行 31／30 筆逾時（共 388 筆，全部在 allowlist；逾時判定 2.5 秒，邊界案例有 1 筆差異）；修正後 0/388 |
| 最小規則重現 | `emulator-ternary.test.js` | 三元寫法逾時、改寫後正確拒絕與允許 |
| 單元測試、lint、安全檢查 | `npm run test:unit`、`npm run lint`、`npm run check:safety` | 已通過（合併 `main` `04d4a22` 後重跑：Rules 348/348、單元 159/159〔含 PR #7 新增 1 項〕、lint、安全檢查） |
| 正式環境是否有相同缺陷 | — | 未執行（Q-09 之後） |

### M2 合併後測試維護：變異 M3 回歸測試（`claude/eager-maxwell-clgyky`，2026-12-01，本機 Node 22＋Firestore Emulator）

PR #4 最終審查要求補上 `runCommandTransaction` catch 區塊防護（`docs/reviews/PR4-review-4.md` 變異 M3 存活）的回歸測試。只新增測試，沒有改正式程式。

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 159/159（新增 `test/unit/review-pr4-r3.test.js`「REV-013-R4 M3」1 項） |
| 資料層整合測試 | `npm run test:data` | 已通過 47/47 |
| 變異 M3（移除防護） | 手動移除 `web/src/data/submit.js` 該行後執行該檔 | 新測試失敗 1 項（回 `forbidden`），其餘 24 項通過；還原後 25/25 通過 |
| Emulator 重現 | — | 未執行（無法注入「提交回 unavailable、伺服器未套用」；只有 mock 證據） |

### M2（`claude/m2-data-layer`，第 4 輪 REV-013-R4 修正後，2026-12-01，本機 Node 22＋Firestore Emulator；firebase 13.4.0／@firebase/firestore 4.20.0）

| 項目 | 命令 | 結果 |
|---|---|---|
| 單元測試 | `npm run test:unit` | 已通過 158/158（含 REV-013-R3 mock 層 17 項、R4 7 項，模擬 SDK 4.20.0 TransactionRunner） |
| 資料層整合測試 | `npm run test:data` | 已通過 47/47（含 R3-B 時序 2 項、R4 反例一 1 項）；連跑 3 次穩定 |
| 第 4 輪反例（修正前） | Reviewed Head `60b5e24` | mock 5／7 重現（另 2 項是回歸防護）；Emulator 反例一 3／3 重現（回 forbidden，但操作已完成） |
| R4 反例二（延遲套用） | — | 只有 mock 證據；**未執行** Emulator（無法注入延遲套用） |
| 第 3 輪反例（修正前） | Reviewed Head `f35b2d6` | mock 8／17 成功重現；Emulator R3-B 3／3 重現（回 conflict，但操作已提交） |
| A 情境（SDK 提交已套用但回應遺失） | — | 只有 mock 證據；**未執行** Emulator（無法注入網路層時序） |
| 突變測試（手動腳本） | 第 1～4 輪 15、8、8、7 條 | 15/15、7/8、7/8、4/7（存活者的理由見各輪審查回覆）；只經人工檢視 |
| Rules 測試 | `npm run test:rules` | 已通過 308/308（Rules 未修改） |
| E2E | `npm run test:e2e` | 已通過 6/6（沒有介面變更） |
| 建置、`check:bundle`、lint、安全檢查 | — | 已通過 |
| 原始輸出 | `docs/reviews/PR4-test-output.txt` | 單元、資料層、Rules |
| P4 畫面、E2E 注入（REV-021）、嘗試紀錄生命週期（REV-013-R3 Gate） | — | 未執行（M3） |
| 正式環境的交易競爭行為 | — | 未執行（Q-09 之後） |

### M1（`claude/m1-rules`，獨立審查第 1 輪修正後，2026-11-30，本機 Node 22＋Firestore Emulator）

| 項目 | 命令 | 結果 |
|---|---|---|
| Rules 測試 | `npm run test:rules` | 已通過 308/308（原始輸出 `docs/reviews/PR2-rules-output.txt`；含權限矩陣 144 格、審查反例 28 項） |
| 審查反例（修正前） | `review-pr2.test.js` 於 Reviewed Head `45e2cac` 的 Rules | 21 項反例成功重現（見 `docs/reviews/PR2-review-1.md`） |
| 突變測試（手動腳本） | 逐一移除 15 條防線 | 15/15 被抓到（第一次 3 條漏網，皆為測試不精準，已補測試）；只經人工檢視，未納入 CI |
| Rules 存取上限 | Emulator 實測 | 請求 20／單一文件 10／運算式 1000；`exists`＋`get` 分開計算；`roster.add` 4 人可、5 人拒 |
| 單元測試 | `npm run test:unit` | 已通過 24/24 |
| Emulator smoke＋seed 載入 | `npm run test:emulator-smoke` | 已通過（6 個帳號、131 份文件） |
| E2E | `npm run test:e2e` | 已通過 6/6（沒有介面變更） |
| Lint、安全檢查、建置 | `npm run lint`、`check:safety`、`build` | 已通過 |
| 正式環境 Rules 行為與上限 | — | 未執行（Q-09 之後） |
| `OPERATION_REUSE_MISMATCH` 判定 | — | 未執行（M2） |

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
| 2026-11-30 | 負責人 → Claude | D-33 班級不共用；D-34 科任節次點名；D-35 課表＋臨時調課；交接包另議（Q-21） |
| 2026-11-30 | Claude | ARCHITECTURE A1.2；SPEC W1-A 移除邀請、加入課表；HANDOFF 同步 |
| 2026-11-30 | Claude | 發現 M1（PR #2）在 D-33 之前撰寫，Rules 仍含班級成員與邀請；需依 ARCHITECTURE A1.2 §5 改寫後再審查 |
| 2026-11-30 | 負責人 → Claude Code | M1 依 D-33 改寫：移除成員與邀請、授權改為 `owner(w)`、新增課表／調課／節次設定、收據讀取限主人（D-37）、不能撤銷其他平台管理者（D-38）；原 PR 的 D-33～D-35 改編為 D-36 起 |
| 2026-11-30 | Claude Code | M1 改寫完成（PR #2，L3）：Rules 測試 130 項；ARCHITECTURE A1.3；等待 PR #3 合併與獨立深度審查 |
| 2026-11-30 | Claude Code | PR #2 作者自我審查：修正 D-38 漏洞（網頁重新加入已撤銷的平台管理者）與調課日期檢查；Rules 測試 133 項；仍需獨立深度審查 |
| 2026-11-30 | ChatGPT → 負責人 → Claude Code | PR #2 獨立審查第 1 輪（Reviewed Head `45e2cac`）：REQUEST CHANGES，REV-001～008 |
| 2026-11-30 | 負責人 → Claude Code | D-39 能力疊加、D-40 名冊 4 人批次、D-41 課表每格／每筆一份文件、D-42 日曆延後 |
| 2026-11-30 | Claude Code | REV-001～008 逐條修正（`docs/reviews/PR2-review-1.md`）；Rules 測試 308 項；ARCHITECTURE A1.4；等待複驗 |
| 2026-12-01 | 負責人 → Claude Code | 正式確認 D-38（白名單 `platformAdmin` 雙重標記）與第一次登入的收據例外；PR #2 送 ChatGPT 複驗 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #2 最終增量複驗（Reviewed Head `d5b70d4`）：CONDITIONAL APPROVAL；REV-001～008 CLOSED（REV-002 限 M1 Rules 範圍）；要求 REV-009 文件一致性、REV-010～012 後續驗收 Gate |
| 2026-12-01 | Claude Code | REV-009：SPEC §4.1、§5 第 3 項、ARCHITECTURE §4、§5.1、§9、`firestore.rules` 開頭註解、HANDOFF D-04／D-06 依 D-39 修正；REV-010～012：HANDOFF §4.1 後續驗收 Gate；只改文件與註解 |
| 2026-12-01 | ChatGPT → 負責人 | PR #2 最終增量核對通過；負責人合併（`main` `40ff0bb`） |
| 2026-12-01 | 負責人 → Claude Code | 開始 M2 |
| 2026-12-01 | Claude Code | M2 資料存取層（`claude/m2-data-layer`，L3）：受控寫入、收據查詢、錯誤對應、測試注入點、凍結操作、名冊分批與多格課表的資料層；ARCHITECTURE A1.5 §6.2；等待獨立深度審查 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #4 獨立審查第 1 輪（Reviewed Head `84a5f9c`）：REQUEST CHANGES，REV-013～019＋後續 Gate REV-020、021 |
| 2026-12-01 | Claude Code | REV-013～019 逐條修正（被拒後先查收據、確認讀取只用伺服器、不可變的計畫與狀態、執行鎖、階段式結果、bootstrap 查詢）；REV-020、021 列入 §4.1 Gate；ARCHITECTURE A1.6；等待複驗 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #4 第 2 輪複驗（Reviewed Head `66ddc9e`）：REV-014、017、019 CLOSED；REV-013-R2、015-R2、016-R2、018-R2 待修正 |
| 2026-12-01 | Claude Code | 第 2 輪修正：被拒後以「唯一嘗試」判定確定未提交並一致讀取收據與版本、planSlotEdits 不可變與非普通物件契約、序列執行鎖、query 例外不視為不存在；ARCHITECTURE A1.7；等待複驗 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #4 第 3 輪針對性複驗（Reviewed Head `f35b2d6`）：只剩 REV-013-R3（SDK 內部重試、版本衝突提前結案、嘗試紀錄生命週期） |
| 2026-12-01 | Claude Code | REV-013-R3 修正：核對 SDK 4.20.0 重試行為；callback 走到提交階段即不再以被拒推論未提交；版本衝突與已建立改由 SDK 提交驗證；退役規則；§4.1 新增 M3 Gate；ARCHITECTURE A1.8；等待最終複驗 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #4 第 4 輪（Reviewed Head `60b5e24`）：REV-013-R3 A／B／C PASS；只剩 REV-013-R4（驗證後其他嘗試完成、先前提交延遲套用） |
| 2026-12-01 | Claude Code | REV-013-R4 修正：嘗試代數＋`mayHaveWritten`；收據不存在且版本仍允許時，有結果不明的提交就不結案；ARCHITECTURE A1.9；M3 Gate 補充未完成序列；等待最終複驗 |
| 2026-12-01 | 負責人 → Claude | PR #4 合併；D-43 登入保留方式（常用裝置勾選）；D-44 重複匯入以學號比對、無學號逐筆確認；建議 W1-A 後先做正式環境演練 |
| 2026-12-01 | 負責人 → Claude Code | PR #5 合併（`main` `86009e4`）；開始 M3（`claude/m3-auth`） |
| 2026-12-01 | Claude Code | M3 登入與帳號完成：A1–A4、帳號列、E1–E3、P4；D-43 登入保留方式；REV-021、REV-013-R3 Gate；SPEC §5 第 1、2、12、13、15 項（另含第 10、11 項）；ARCHITECTURE A1.10（§6.3）；PR #6（L3），CI run 46590117283 三個 job 通過，等待獨立審查 |
| 2026-12-01 | Claude Code | M2 合併後測試維護：新增變異 M3 回歸測試（前 4 次 callback 唯讀驗證失敗、第 5 次提交結果不明、SDK 不再重試，之後未傳 `afterUnknown` 重送被拒＝`UNKNOWN_FORBIDDEN`）；移除防護時回 `FORBIDDEN`；不改正式程式；L1 |
| 2026-12-01 | 負責人 → Claude Code | 調查 M3 發現的 allowlist upsert 在 Emulator 無限重試 |
| 2026-12-01 | Claude Code | 確認為 Emulator 缺陷（三元分支內的相依 get），與 `resource == null` 無關；allowlist update 改寫為 `&&`／`||`，行為不變；新增 upsert Rules 測試 40 項（`claude/allowlist-upsert-rules`，L3）；等待獨立深度審查 |
| 2026-12-01 | Claude Code | PR #7 合併後，`claude/allowlist-upsert-rules`（PR #8）合併最新 `main` `04d4a22`；解決 HANDOFF 衝突（兩邊的測試結果與交接紀錄都保留）；`firestore.rules` 修正內容不變；重跑 Rules 348/348、單元 159/159、lint、安全檢查通過 |
| 2026-12-01 | Claude Code | PR #7、#8 合併後，`claude/m3-auth`（PR #6）合併最新 `main` `83d3196`；解決 HANDOFF 衝突（各 PR 的狀態、測試結果與交接紀錄都保留；M3 發現的 allowlist 風險標示已由 PR #8 處理）；ARCHITECTURE 無衝突；在 PR #8 修正後的 Rules 上重跑：單元 191、Rules 348、資料層 47、E2E 45、兩種建置檢查、lint、安全檢查全部通過 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #6 第 1 輪獨立深度審查（Reviewed Head `9344ab8`）：REQUEST CHANGES，REV-022～031（阻擋 022～026）、REV-032 建議 |
| 2026-12-01 | Claude Code | REV-022～032 修正：立即隔離與安全收尾分開、操作綁定工作階段、登出失敗不回報成功、常用裝置重設、權限撤銷清除、A4 失敗復原、重新整理後說明、測試建置只用 demo-；另發現並修正跨分頁 Auth 同步（保存方式順序）；新增負責人確認事項 C-6；ARCHITECTURE A1.11；等待複驗 |
| 2026-12-01 | ChatGPT → 負責人 → Claude Code | PR #6 第 2 輪複驗（Reviewed Head `e4a9b42`）：REV-022、025～029 CLOSED、REV-032 接受；剩 REV-023-R2-A／B、REV-024-R2-A／B、REV-030-R2、REV-031-R2 |
| 2026-12-01 | Claude Code | 第 2 輪修正：terminate 失敗時不啟用下一個帳號、保留操作的退役納入收尾鎖、登出意圖綁定原帳號、重試只重試 Auth 登出、收尾中的操作算 pending；mock 12 項、E2E 6 項；ARCHITECTURE A1.12；等待複驗 |
| 2026-12-01 | ChatGPT → 負責人 | PR #6 第 3 輪最終審查（Final Reviewed Head `95b3e62`）：APPROVED，Code Review Merge Gate OPEN；REV-022～031、REV-023-R2、REV-024-R2、REV-030-R2、REV-031-R2 CLOSED，REV-032 ACCEPTED，REV-021 與 REV-013-R3（M3）PASS |
| 2026-12-01 | 負責人 → Claude Code | 確認 C-1～C-7、R-01（正式編號 D-45～D-52）；授權合併 PR #6 |
| 2026-12-01 | Claude Code | 合併前 Gate 全部通過（Head `95b3e62`、Base `83d3196`、CI run 46645848815、無新增 commit、無衝突、ruleset 符合、Rules 與 M2 核心未變）；以 merge commit 合併 PR #6＝`8430cf6`；`main` push CI run 46650012664 三個 job 通過（單元 225、Rules 348、資料層 47、E2E 74）；文件收尾（`claude/m3-closeout`）；提出 D-42 日曆資料格式（另一個 PR） |
| 2026-12-01 | 負責人 → Claude Code | PR #9（M3 收尾）、PR #10（D-42 提案）合併（`main` `e27071d`）；D-42 確認：D42-Q1～Q7 全部依建議 |
| 2026-12-01 | Claude Code | 記錄 D-42 決定（HANDOFF §3.1、決策文件 §11、ARCHITECTURE §4）；下一步 M4 |
| 2026-12-01 | Claude Code | M4 實作（`claude/m4-classes`）：D-42 Rules（`term.set`、`calendarDay.set`）、`resolveDay`、`startOperation`／`startSequence`、M1／C1～C3／S1～S3 頁面、測試與截圖；ARCHITECTURE §6.4；建立 PR，等待獨立深度審查 |
| 2026-12-02 | ChatGPT → 負責人 → Claude Code | PR #12 第 1 輪 L3 審查（Reviewed Head `fd3774f`）：REQUEST CHANGES；REV-033～035 阻擋，REV-036～041 需修正，REV-042 建議 |
| 2026-12-02 | 負責人 → Claude Code | 確認 D-53（同一頁草稿）、D-54（0 節仍是上課日）、D-55（國定假日內建清單＋差異預覽）、D-56（D42-Q7 列為 W1-B／W1-C Gate） |
| 2026-12-02 | Claude Code | 第 1 輪修正：先提交反例（修正前失敗），再修正 REV-033～042；國定假日清單無法連到官方來源核對，維持未核對、不提供批次匯入；等待第 2 輪複驗 |
| 2026-12-02 | ChatGPT → 負責人 → Claude Code | PR #12 第 2 輪複驗（Reviewed Head `521aae4`）：REQUEST CHANGES；REV-033～035、037、038、041 CLOSED，REV-042 ACCEPTED；剩 REV-036-R2-A／B／C、REV-040-R2 |
| 2026-12-02 | 負責人 → Claude Code | REV-039 採方案 A：官方清單另以獨立資料 PR 核對及啟用，核對前維持 `verified: false`，不阻擋 M4 程式合併（§4.1 DATA-HOL-115）；D-54 文字改為明文行為，移除選項字母 |
| 2026-12-02 | Claude Code | 第 2 輪修正：先提交反例（`61ced24`），再修正 REV-036-R2-A／B／C、REV-040-R2；等待第 3 輪複驗 |
| 2026-12-02 | ChatGPT → 負責人 → Claude Code | PR #12 第 3 輪複驗（Reviewed Head `4a632ad`）：REQUEST CHANGES；REV-036-R2-A／B、REV-040-R2 CLOSED；剩 REV-036-R3-C1／C2（重新讀取綁定命令實際修改的目標） |
| 2026-12-02 | Claude Code | 第 3 輪修正：先提交反例（`181a294`），再以命令推導重新讀取目標；等待第 4 輪複驗 |
| 2026-12-02 | ChatGPT → 負責人 → Claude Code | PR #12 第 4 輪複驗（Reviewed Head `39d2685`）：CONDITIONAL APPROVAL；REV-036-R3-C1／C2 CLOSED；新發現 REV-036-R4-C3（同月份多日期的重新讀取，只影響尚未啟用的國定假日批次匯入） |
| 2026-12-02 | 負責人 → Claude Code | REV-036-R4-C3 延後併入 DATA-HOL-115（第 9 點，未修正、未關閉）；先文件收尾，合併另行授權 |
| 2026-12-02 | Claude Code | 文件收尾（只改文件）：HANDOFF 的 M4 狀態、REV-011／REV-012 PASS、DATA-HOL-115 第 9 點、M5 注意事項；`docs/reviews/PR12-review-4.md`；等待負責人合併授權 |
| 2026-12-02 | ChatGPT → 負責人 → Claude Code | PR #12 最終核准：Final Reviewed Head `39d2685` APPROVED（現行啟用功能）；負責人授權條件式合併；REV-039、REV-036-R4-C3 DEFERRED（DATA-HOL-115） |
| 2026-12-02 | Claude Code → 負責人 | 合併前 Gate：遠端 Head 已是 `b7f58ef`（`39d2685`＋只改文件的收尾 commit），依指令停止並回報；負責人確認後重新授權 `b7f58ef` |
| 2026-12-02 | Claude Code | 以 merge commit 合併 PR #12＝`7c6012f`（`sha` 鎖定 `b7f58ef`，未繞過 ruleset）；`main` push CI run 46795663006 三個 job 通過；正式建置不含注入、國定假日 `verified: false`；文件收尾（`claude/m4-closeout`）與 M5 開工前置 |
| 2026-12-02 | 負責人 → Claude | M5 前置 §16 G-1～G-8 全部依 Claude 意見：D-57～D-64（L3、read-excel-file、UTF-8＋Big5、2 MB／200 人、學號以文字讀取、停用恢復列入 W1-B Gate） |
| 2026-12-02 | Claude Code | M5 實作（`claude/m5-roster`）：學號（Rules、命令、測試）、來源解析、D-44 比對、每批伺服器檢查、名冊頁與匯入、E2E、30 人讀寫實測、截圖；ARCHITECTURE §6.5；建立 PR，等待 L3 獨立審查 |
| 2026-12-02 | ChatGPT → 負責人 → Claude | PR #15 第 1 輪 L3 審查 REQUEST CHANGES（REV-044～REV-050）；負責人決策 REV-046／048／050 皆方案 A（REV-050 競態 OWNER ACCEPTED） |
| 2026-12-02 | Claude | PR #15 第 1 輪修正：先提交反例（`d9b4a54`），分四組修正；`docs/reviews/PR15-review-1.md` 逐項回覆；待第 2 輪複驗 |
| 2026-12-02 | ChatGPT → 負責人 → Claude | PR #15 第 2 輪複驗 REQUEST CHANGES（REV-044-R2、REV-045-R2）；REV-046／047／048 CLOSED、REV-050 ACCEPTED；負責人決定姓名比對方案 B（D-65） |
| 2026-12-02 | Claude | PR #15 第 2 輪修正：反例 `8270677`；REV-044-R2、D-65、REV-045-R2；預覽的「null」字樣；`docs/reviews/PR15-review-2.md`；待第 3 輪複驗 |
| 2026-12-03 | ChatGPT → 負責人 | PR #15 第 3 輪複驗 APPROVED（`fe7652b`）；負責人接受審查結果、D-62 風險與 D-65 改善建議，條件式授權合併並合併（`01aaa44`） |
| 2026-12-04 | Claude | M5 合併後核對（main CI 47043970353 通過、內容與審查版本相同）；`PR15-final.md`、HANDOFF 收尾；M6 前置計畫（只改文件，PR） |
| 2026-12-04 | 負責人 → Claude | PR #16 L1 審查 APPROVED、條件式授權合併；G-1～G-10 採審查建議（D-66～D-75）；M6-01 條件式開工；G-6 決定暫時維持公開、停用 Pages、加上 CI 必要檢查 |
| 2026-12-04 | Claude | PR #16 合併（`8d3a11b`，main CI 47241655771 通過）；G-6 唯讀核對；M6-01 文件（需求追蹤矩陣、相依安全基線、整合測試規格、裝置相容性準備、歷史規格修正） |
| 2026-12-04 | ChatGPT → 負責人 → Claude | PR #17 第 1 輪 L1 審查 REQUEST CHANGES（REV-051～REV-054）；負責人確認 D-71 方案 A、D-70 方案 A（A＋D 分階段）、iPad 只做安全可行性評估 |
| 2026-12-04 | Claude | PR #17 第 1 輪修正（只改文件）：G-6 改記 PARTIAL 與負責人手動清單；IT 規格與矩陣狀態分欄；iPad 可行性評估（A1、A2、B）；完整 audit 與 tar 分析；`docs/reviews/PR17-review-1.md` |
| 2026-12-05 | ChatGPT → 負責人 → Claude | PR #17 第 2 輪 L1 複驗 APPROVED；負責人條件式授權合併；D-76（iPad 方案 B 只規劃）、D-77（Gate B 待 G-6 後另行授權） |
| 2026-12-05 | Claude | PR #17 合併（`5d5660d`，main CI 47540156152 通過）；收尾文件：`PR17-final.md`、`G6-governance-checklist.md`、`M6-test-project-plan.md`（只改文件，PR） |
