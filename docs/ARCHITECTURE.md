# ARCHITECTURE｜系統架構、資料模型與權限（Spark 版）

> 版本：A1.3（草案）　｜　更新：2026-11-30
> A1.8：PR #4 第 3 輪（REV-013-R3）：SDK 內部重試與提交階段納入判定、版本衝突經 SDK 提交驗證後才結案、嘗試紀錄的退役規則。
> A1.14：D-42 確認：上課日曆改為 `settings/terms`＋`calendarDays/{date}`（不使用 `calendar/{year}`，保留預設拒絕）；某一天實際課表的解析順序見 `docs/decisions/D-42-calendar.md` §5。
> A1.13：M3 合併（PR #6，`8430cf6`）後的文件收尾：D-45～D-52 負責人決策、SDK heartbeat IndexedDB 例外（D-51）、Firebase Auth 跨分頁登出剩餘風險（D-52）。
> A1.12：PR #6 第 2 輪複驗（REV-023-R2、REV-024-R2、REV-030-R2）：舊實例結束失敗時不啟用下一個帳號、保留操作的退役納入收尾鎖、登出意圖綁定原帳號、重試只重試 Auth 登出、收尾中的操作算 pending（§6.3）。
> A1.11：PR #6 第 1 輪審查（REV-022～032）：立即隔離與安全收尾分開、操作綁定工作階段、登出失敗、權限撤銷時清除、A4 失敗復原、重新整理後的說明、測試建置只能用 demo-、登入保存方式順序（§6.3）。
> A1.10：M3 登入與帳號（§6.3）：登入保留方式（D-43）、每個登入工作階段一個 Firestore 實例、登出／重新登入／換帳號的生命週期（REV-013-R3）、測試建置與正式建置分開（REV-021）。
> A1.9：PR #4 第 4 輪（REV-013-R4）：「沒有其他嘗試」改以嘗試代數判定（不只看當下的進行中數量）；記錄已結束的提交是否可能已寫入；收據不存在但版本仍允許時，不再只靠「已結束的 RPC 不會延遲套用」的假設結案。
> A1.7：PR #4 第 2 輪複驗修正（REV-013-R2、015-R2、016-R2、018-R2）：被拒後以「唯一嘗試」判定確定未提交、收據與版本一致讀取、非普通物件契約、序列執行鎖。
> A1.6：PR #4 獨立審查第 1 輪修正（REV-013～019）：被拒後先查收據、確認讀取只用伺服器、真正不可變的計畫與狀態、執行鎖、階段式錯誤。
> A1.5：M2 資料存取層（§6.2）。
> A1.4：PR #2 獨立審查修正（REV-001～008）：名冊每批 4 人＋雙向驗證（D-40）、課表與調課每格／每筆一份文件（D-41）、所有命令的完整 intent 契約、平台管理者能力疊加（D-39）。
> A1.3：M1 實作後補上欄位細節、收據讀取（D-37）、平台管理者標記（D-38）與 §6.1 樣板細節。
> A1.2：負責人決定班級不共用（D-33）、科任班依節次點名（D-34）、教師課表＋臨時調課（D-35）。
> A1.1：負責人決定採用 **Firebase Spark（免費）方案**；寫入改為「網頁寫入＋Security Rules 驗證」（D-01），接受「被拒絕的嘗試不留稽核」（D-02）。見 `docs/HANDOFF.md` §3。
> 標 **【待討論 Q-xx】** 的項目尚未決定；實作採用該項的「預設」。

## 1. 與先前兩個儲存庫的差異

| 項目 | 先前（ver.Next＋class-management-next） | 本儲存庫 |
|---|---|---|
| 登入 | 沒有登入；啟動器以 Auth Emulator 假身分取得 token，存在本機代理記憶體中 | **Firebase Auth＋Google 登入** |
| 後端 | 自行撰寫的 Node 受控 API，以 Admin 權限寫入 Firestore | **沒有伺服器程式**：網頁以 Firebase JS SDK 直接讀寫，**Security Rules 是唯一的後端把關** |
| 連線 | 本機代理擋 Origin／Host 後轉送 | 不需要代理 |
| 上游 | 依賴另一個 repo 固定 commit 的 checkout | **單一儲存庫** |
| 驗證流程 | 錨定 digest、hosted attestation、簽章驗證 | 不沿用；改為一般 CI＋審查（`CLAUDE.md`） |

沿用的是**語意**：資料分離原則、授權規則、操作冪等、送出結果規則，承接 `class-management-next` S2-B1 規格與 B4 驗證結果。**架構決策 C 修訂為**：「正式修改只能經過 Security Rules 驗證的寫入；Rules 拒絕所有不符合樣板的寫入」（D-01）。

## 2. Spark 方案的範圍

| 服務 | 使用 | 備註 |
|---|---|---|
| Firebase Authentication（Google） | ✓ | |
| Cloud Firestore | ✓ | 免費額度：每日讀 50,000、寫 20,000、刪 20,000；儲存 1 GiB；每日約台灣 15–16 時重置。**超過額度時當日其餘操作會失敗** |
| Security Rules | ✓ | 每個請求 `get()`／`exists()`／`getAfter()` 上限：單一文件 10 次；交易與批次寫入 20 次 |
| Firebase Hosting | ✓（部署時） | 或 GitHub Pages；W1 不部署 |
| Cloud Functions | ✗ | 需要 Blaze |
| Cloud Storage | ✗ | 需要 Blaze；不提供附件、照片 |
| 受管備份、PITR、還原 | ✗ | 需要計費；以自製匯出／匯入替代（§8） |
| 排程工作 | ✗ | 需要定時處理的規則（例如到時間轉缺交）改為**讀取時計算**，不寫回資料庫 |

### 2.1 額度設計原則

- 頁面只讀當下需要的文件；避免整個集合的即時監聽，必要的監聽限定在單一班級、單一日期。
- 不在每次畫面重繪時重讀；同一頁面工作階段內快取在記憶體（登出時清空）。
- 錯誤碼 `resource-exhausted` 顯示為「今日免費用量已用完，請於台灣時間下午 4 點後再試」，**不得**顯示為成功或一般錯誤。
- 每一批功能在 PR 中附「每位老師每日讀寫數」估算。

## 3. 架構

```text
瀏覽器（web/）
 ├─ Firebase Auth（Google 登入）
 └─ Firestore SDK ── 讀取：Rules 檢查「這份資料是不是你的」
                  └─ 寫入：交易／批次寫入，Rules 依「受控寫入樣板」（§6）逐份驗證
管理：網頁（白名單、建班、名冊、匯出、交接包）＋本機管理程式（初始設定、還原、移轉），見 §8
部署模式：共用專案或各自架設，見 §10
```

- **每個班只屬於建班者一人，不與其他老師共用**（D-33）。老師之間的資料交換只透過「匯出→匯入」的快照（交接包，§4.1.4，規則討論中 Q-21），不即時連動。
- Firestore 離線快取**關閉**（預設 memory cache），瀏覽器不保存學生資料。
- 瀏覽器本地儲存只允許：Firebase Auth 的登入憑證（D-43：localStorage 或 sessionStorage）、重新整理提示的布林值（`history.state`，D-50），以及 Firebase SDK 自行建立的 heartbeat IndexedDB（只含 SDK agent 與使用統計日期；**D-51 例外只限 heartbeat**，不允許 Firestore 持久化快取、IndexedDB 的 Auth 保存或其他未審查的本地儲存）。
- 所有讀取都經 Rules；永遠不開放 client 讀取：他人的任何資料、`operationReceipts`（他人）、`events`、`auditLog`。

## 4. 資料模型

承接 S2-B1 `S2B1-DATA-MODEL.md` v0.7，依 D-03～D-06、D-33 調整（標 ★）。

```text
platformAdmins/{uid}                                          ★ 平台管理者（負責人）
allowlist/{emailLower}                                        ★ 可使用本網站的 Google 帳號（白名單）
principals/{uid}                                              ★ 人員主體；uid＝Firebase Auth UID
workspaces/{wid}                                              ★ 個人空間：每位老師一個，wid＝`ws_{uid}`
workspaces/{wid}/students/{studentId}                         學生身分
workspaces/{wid}/enrollments/{enrollmentId}                   在籍：班級、座號與有效期間
workspaces/{wid}/classes/{cid}                                班級（建班者的教學角色、科目、狀態）
workspaces/{wid}/settings/schedule                            上課日曆設定：節次（依星期）、批改時間
workspaces/{wid}/settings/terms                               ★ 學期起訖（D-42：termId → startDate、endDateExclusive、label、status）
workspaces/{wid}/calendarDays/{YYYY-MM-DD}                    ★ 上課日曆的例外日（D-42：holiday／no-school／makeup／event；沒有文件＝依預設）
workspaces/{wid}/timetables/{termId}/slots/{星期-節次}          ★ 教師課表（每格一份；D-35、D-41）
workspaces/{wid}/timetableChanges/{date}/periods/{節次}       ★ 臨時調課（每天每節一份；D-35、D-41）
workspaces/{wid}/classes/{cid}/…                              作業、點名、請假（§4.1.1–§4.1.3）
workspaces/{wid}/operationReceipts/{operationId}              操作收據（不可變；冪等鍵）
workspaces/{wid}/events/{operationId}                         領域事件（不可變）
workspaces/{wid}/auditLog/{operationId}                       成功操作的稽核（不可變；不開放讀取）
```

★ 調整說明：
1. **個人空間**（D-04）：每位老師第一次登入時建立 `ws_{uid}`；自己建的班與學生都放在裡面。
2. **不共用班級**（D-33）：取消班級成員與邀請（原 `members`、`invites`）。權限只看「這個空間是不是你的」：`workspaces/{wid}.ownerUid == request.auth.uid`。
3. **`principals/{uid}` 取代 `principals`＋`authBindings`**：停用以 `principals.status = disabled` 表示，Rules 每次讀取。
4. **平台管理者看不到其他老師的班級資料**（D-06）；在自己的個人空間與一般老師相同（D-39）。注意：Firebase 專案擁有者在 Firebase Console 技術上仍看得到所有資料，必須寫進資料處理說明（Q-14）。
5. **收據不存 requestHash**，改為直接保存命令欄位，因為 Rules 無法可靠地重算 canonical JSON 雜湊。

### 4.1 主要欄位

- **`allowlist/{emailLower}`**：`email`、`status`（`active`／`revoked`）、`platformAdmin`（bool；只能由本機管理程式設為 `true`，網頁新增一律 `false`；D-38）、`addedBy`、`addedAt`、`note`。
- **`principals/{uid}`**：`status`（`active`／`disabled`）、`displayName`、`email`、`homeWorkspaceId`、`createdAt`。
- **`workspaces/{wid}`**：`ownerUid`、`type`（`personal`）、`createdAt`。
- **`classes/{cid}`**：`workspaceId`、`classId`（與路徑一致）、`name`、`termId`（例如 `115-1`）、`teachingRole`（`homeroom_teacher`／`subject_teacher`，建立後不能改）、`subject`（科任班必填）、`status`（`active`／`archived`）、`createdAt`、`version`。
- **`students/{studentId}`**（M1）：`studentId`、`workspaceId`、`displayName`、`studentNumber`（M5，D-44、D-62：選填，null 或 1–20 字英數字，以文字保存）、`status`、`createdAt`、`createdBy`。W1-A 不提供改名。
- **`enrollments/{enrollmentId}`**（M1）：`enrollmentId`、`workspaceId`、`classId`、`studentId`、`seatNo`（1–999 整數）、`status`（`active`／`inactive`＝停用／`ended`＝調整座號後結束）、`validFrom`、`validToExclusive`、`createdBy`。
- **`classes/{cid}/meta/roster`**（M1）：名冊版本，`workspaceId`、`classId`、`version`。所有名冊操作都以它為目標，同一班的名冊修改因此排成一列（兩個分頁同時匯入時，後送出的版本衝突）。
- **共同欄位**（M1）：受控寫入的目標文件都有 `version`、`lastOperationId`、`updatedAt`、`updatedBy`；附帶文件（建立個人空間時的 `workspaces/{wid}`、匯入時的學生與在籍）也帶 `lastOperationId`（及 `updatedAt`、`updatedBy`）。
- **`settings/schedule`**：`periodsByWeekday`（`{1: {count: 7, amLastPeriod: 4}, 3: {count: 4, amLastPeriod: 4}, …}`；D-27。星期 1–7＝ISO 星期一～日；`count` 1–10；`amLastPeriod` 0–`count`）、`reviewTime`（`HH:MM`，預設 `"12:00"`；D-17）、`version`。
- **`revisions/{n}`**（文件 ID＝新版本號字串）：`revisionNo`、`previousVersion`、`newVersion`、`operationId`、`principalId`、`changedFields`、`before`、`after`、`committedAt`。
- **`operationReceipts/{operationId}`**：`operationId`、`principalId`、`workspaceId`、`classId`、`commandType`、`targetType`、`targetId`、`expectedVersion`、`intent`、`status`（`committed`）、`previousVersion`、`currentVersion`、`committedAt`。
- **`events/{operationId}`**：`eventType`、`sourceType`、`sourceId`、`sourceVersion`、`occurredAt`。
- **`auditLog/{operationId}`**：`principalId`、`action`、`resourceRef`、`decision`（固定 `allow`）、`operationId`、`at`。被 Rules 拒絕的嘗試無法記錄（D-02）。

### 4.1.1 作業（W1-B）

```text
workspaces/{wid}/classes/{cid}/assignmentGroups/main          作業小組（單一文件）
workspaces/{wid}/classes/{cid}/assignments/{aid}              作業＋全班繳交狀態（單一文件）
  …/assignments/{aid}/revisions/{n}                           修訂（不可變）
```

- **`assignments/{aid}`**：`date`、`dueDate`（可為 null）、`subject`、`title`、`note`、`version`、`dashboardArchived`、`records`（map：`studentId → {status, note, makeupAt, autoMissing, updatedAt}`）。
- **為什麼把全班狀態放在同一份文件**：Spark 每日只有 5 萬次讀取。若每位學生一份文件，總覽讀 20 項作業×30 人就要 600 次；放在同一份只要 20 次。文件大小遠低於 1 MiB 上限。
- **Rules**：只有空間主人可讀寫；每次修改只能變動一位學生的 `records` 項目，或作業本身的欄位，兩者不可混在同一操作（全班批次設定另設命令，見該批 SPEC）。
- **自動轉缺交**（D-15）：操作 ID＝`auto-missing:{aid}:{批改日}`（固定字串），同一位老師在多個分頁或裝置同時打開也只寫入一次；只把 `status == 未確認`、且不是請假中的學生改為缺交，並標 `autoMissing = true`。批改日依**自己的**上課日曆與批改時間計算。

### 4.1.2 點名與請假（W1-C）

```text
workspaces/{wid}/classes/{cid}/attendanceDays/{date}          當日點名（全班一份文件）
  …/attendanceDays/{date}/revisions/{n}                       修訂（不可變）
workspaces/{wid}/classes/{cid}/leaveRecords/{leaveId}         請假紀錄
  …/leaveRecords/{leaveId}/revisions/{n}                      修訂（不可變）
```

- **`attendanceDays/{date}`**：`date`、`mode`（`daily`＝導師班每天一次／`periods`＝科任班依節次）、`periods[]`（科任班當日點名的節次，依課表與調課決定；D-34）、`confirmed`、`confirmedAt`、`version`、`entries`（導師班：`studentId → {status: present|leave|absent, lateFromPeriod, leaveEarlyAfterPeriod, partialLeave, leaveRef, note}`；科任班：`studentId → {byPeriod: {節次 → status}, note}`）。
- **`leaveRecords/{leaveId}`**：`studentId`、`startDate`、`endDateExclusive`、`segment`（`FULL_DAY`／`AM`／`PM`／`PERIODS`）、`periods[]`、`leaveTypeId`（事假、病假、公假、喪假、生理假、其他）、`note`、`status`（`active`／`cancelled`）、`version`。
- 請假紀錄只在**導師班**登記（D-24）；科任班不登記請假，點名時直接記請假或缺席。
- 取消原設計的 `leaveCoverage`（給科任讀的精簡版）：不共用班級後沒有其他讀者（D-33）。
- 取代技術驗證的 `attendanceSessions`／`entries`（P／R／N／U）：狀態改為出席／請假／缺席（D-23）。

### 4.1.3 教師課表（D-35）

- **`timetables/{termId}/slots/{星期-節次}`**（D-41）：`termId`、`slotKey`（與文件 ID 相同；星期 1–7、節次 1–10）、`classId`、`subject`、`status`（`active`／`removed`）、`version`。每格一份文件，所以一格只能放一個班；「移除」以 `status = removed` 表示（`classId`、`subject` 為 null），不刪除。節數與上午／下午分界取自 `settings/schedule`。
- **`timetableChanges/{date}/periods/{節次}`**（D-41）：`date`（`YYYY-MM-DD`；Rules 檢查各月天數，2 月一律允許 29 日，閏年由網頁端檢查）、`period`（與文件 ID 相同）、`action`（`replace`／`cancel`／`add`）、`classId`、`subject`、`note`（≤100 字）、`status`（`active`／`removed`＝撤回這筆調課）、`version`。每天每節一份文件，所以同一節次只有一筆；**只影響當天**，不改學期課表。`cancel` 與 `removed` 時 `classId`、`subject` 為 null。
- **Rules 完整檢查每一格與每一筆**（D-41）：`classId` 必須是自己空間中**未封存**的班（以寫入後狀態判斷）、科目 1–30 字。讀取成本：整學期課表＝已填格數（約 25–35 次讀取）、某一天的調課 ≤10 次；每格或每筆修改是一次受控寫入（5 份寫入）。
- **某一天的實際課表**（D-42，`docs/decisions/D-42-calendar.md` §5）＝所屬學期（`settings/terms`；不在學期內＝沒有課）→ 日曆例外（`calendarDays/{date}`：假日、停課＝沒有課；補課日＝比照 `makeupWeekday`；週末預設沒有課）→ 該學期該星期的格子 → 節數上限（`settings/schedule`）→ 當天的 `timetableChanges`（假日當天的 `add` 不生效並標示）→ 封存班級標示。
- 用途：首頁「今天的課」、科任班的節次點名（D-34）、作業登記時預設科目。

### 4.1.4 交接包（Q-21，規則討論中）

老師之間交換資料（學習扶助、代課交接等）的方式。原則已定：**一次性的唯讀快照**，由匯出者選擇內容，匯入者存成獨立的「交接資料」，不會自動同步，也不會改動匯入者自己的班級。內容、傳遞方式與保存期限待定。

### 4.2 不變條件

- 路徑是 scope 的權威來源；文件中的 `workspaceId`／`classId` 必須與路徑一致。
- `studentId` 是唯一身分；座號不作為主鍵；轉班、換座號以「結束舊在籍、建立新在籍」表示。
- 請假不會自動改寫點名（點名頁預先帶入，老師確認後才寫入；D-28）。
- 每次成功提交：current `version` 恰好 +1，同一批寫入恰好 1 筆 revision、receipt、event、audit；任一份不符合，整批被拒。
- revision、receipt、event、audit 建立後不可修改或刪除。
- 每個空間恰好一位主人；班級、學生、課表都屬於該空間主人。
- 不同空間的學生不合併身分；交接包匯入的學生資料是快照，不建立與來源空間的連結。

## 5. 權限

### 5.1 權限模型（D-33）

- **只有一條規則**：登入者是 `workspaces/{wid}` 的主人，就能讀寫該空間內的資料（仍須符合受控寫入樣板與欄位檢查）；不是主人，一律拒絕。
- **建班時的教學角色**（D-05 修訂）：導師或科任，**只決定這個班顯示哪些功能**，不再是權限。

| 功能 | 導師班 | 科任班 |
|---|---|---|
| 名冊、作業、匯出 | ✓ | ✓ |
| 點名 | 每天一次（D-24） | 只在自己上課的節次（依課表；D-34） |
| 請假紀錄 | ✓ | ✗（點名時直接記請假或缺席） |
| 出缺席統計 | ✓ | ✓（依節次） |

- 平台管理者的管理權限只有 `allowlist` 與 `principals.status`，**沒有讀寫其他老師班級資料的權限**（D-06）。
- **能力疊加**（D-39）：平台管理者帳號也是一般老師，可以在**自己的**個人空間建班、使用全部功能；D-06 指的是「看不到別人的班級資料」。
- 班級移轉（老師離開或換人帶班）只能用本機管理程式（D-07）；交接包（Q-21）是給「看資料」用的，不是移轉。

### 5.2 Rules 的授權函式

```text
signedIn()            request.auth != null
allowed()             allowlist/{email}.status == 'active' 且 request.auth.token.email_verified 且 Google 登入（M1）
activePrincipal()     principals/{uid}.status == 'active'
owner(w)              signedIn() && allowed() && activePrincipal() && workspaces/{w}.ownerUid == request.auth.uid
isAdmin()             allowed() && activePrincipal() && platformAdmins/{uid} 存在 && allowlist/{email}.platformAdmin == true（D-38）
```

- 預設全部拒絕；`get` 與 `list` 分開寫；`list` 只允許在自己的空間內。
- 任何文件的 `delete` 一律拒絕（W1）；「刪除」以 `status` 欄位表示（封存、停用、取消）。

## 6. 受控寫入樣板（取代 Functions）

所有「正式修改」都套用同一個樣板。以 W1 的請假更正為例：

**一次操作＝一個 Firestore 交易，寫入五份文件**（`opId`＝operationId，UUID v4）：

| # | 文件 | 動作 | Rules 檢查 |
|---|---|---|---|
| 1 | `leaveRecords/{id}` | update | `owner(w)`、班級是導師班；只變動 `coverageSegments`、`version`、`lastOperationId`、`lastRevisionAt`、`updatedBy`；`version == resource.version + 1`；`dayPart` 只能由 `AM` 變為 `FULL_DAY`，其他段落欄位不變；`lastOperationId == opId`；`updatedBy == uid`；`lastRevisionAt == request.time`；`getAfter(receipt/opId)` 存在且 `targetId`、`expectedVersion == resource.version`、`currentVersion` 一致 |
| 2 | `revisions/{newVersion}` | create | 文件 ID 等於 `getAfter(leave).version`；`operationId == opId`；`principalId == uid`；`before`／`after` 與更新前後一致 |
| 3 | `operationReceipts/{opId}` | create（只能建立一次） | `principalId == uid`；`workspaceId`、`classId` 與目標路徑一致；`getAfter(leave).lastOperationId == opId`；`currentVersion == previousVersion + 1` |
| 4 | `events/{opId}` | create | 與收據一致 |
| 5 | `auditLog/{opId}` | create | 與收據一致；`decision == 'allow'` |

**網頁端流程**（`runTransaction`）：

1. 讀 `operationReceipts/{opId}`：
   - 存在且屬於自己、命令欄位相同 → 回傳「已完成」，不寫入（**重送不重複**）；
   - 存在但命令不同 → `OPERATION_REUSE_MISMATCH`；
   - 不存在 → 繼續。
2. 讀 `leaveRecords/{id}`：`version ≠ expectedVersion` → 中止交易，`VERSION_CONFLICT`。
3. 寫入上表五份文件。交易競爭時 SDK 自動重試，重試會重新執行第 1、2 步。

**錯誤對應**：

| SDK 錯誤 | 送出狀態（SPEC §4.3） |
|---|---|
| 交易成功 | 已完成 |
| 第 1 步讀到同一操作的收據 | 已完成（重送後確認） |
| 第 2 步版本不符 | 衝突 |
| `permission-denied`（第一次送出） | 未獲允許 |
| `permission-denied`（結果不明後重送或查詢） | 結果仍未確認，目前無法存取 |
| `unavailable`、`deadline-exceeded`、`aborted`、網路中斷 | 結果尚未確認 |
| `resource-exhausted` | 結果尚未確認＋「今日免費用量已用完」 |

**查詢結果**：直接讀 `operationReceipts/{opId}`。Rules：已存在的收據需要 `resource.data.principalId == uid` 且 `owner(w)`。**不存在的收據只對 `owner(w)` 回「不存在」**，讓交易第 1 步能確認尚未提交；其他情況（別人的空間、未開通、白名單撤銷、帳號停用）一律 `permission-denied`（D-37）。網頁端把「不存在」與「無權限」顯示為同一狀態。

**例外：第一次登入**（`workspace.bootstrap`）時個人空間還不存在，`owner(w)` 不成立，交易不能先讀收據；網頁端改以 `principals/{uid}` 是否存在判斷是否已建立。

**注意事項**：

- Rules 的 `get()`／`getAfter()` 次數必須控制在 20 次以內（五份文件合計）；Rules 測試要包含「計數接近上限」的案例。M1 在 Emulator 實測（§6.1）：一個請求最多 **20** 次、每份文件最多 **10** 次；同一路徑的 `get` 與 `getAfter` 合計一次，但 **`exists` 與 `get` 分開計算**；另有每份文件 **1000 個運算式**的評估上限。
- 「回應遺失」的 E2E 故障注入：Firestore SDK 走串流連線，不易用 `page.route` 攔截。改在資料存取層提供**只在測試建置啟用**的注入點（例如交易成功後丟出 `unavailable`），正式建置不含此程式。
### 6.1 M1 實作的樣板細節

- **收據是樞紐**：目標文件以 `lastOperationId` 指向收據；收據驗證目標的寫入後狀態（`lastOperationId`、`version`、`updatedAt == request.time`），並要求同一批寫入中有 revision、event、audit；event、audit、revision 各自驗證與收據一致。「在同一批寫入中」以時間欄位等於 `request.time` 證明，舊收據不能被重放。
- **授權只在目標與附帶文件上檢查**（`owner(w)` 或 `isAdmin()`）；收據只做一致性檢查，但要求目標在同一批寫入中被改過。
- **revision 路徑**：`{目標文件路徑}/revisions/{新版本號}`；`before`／`after` 必須等於目標寫入前後的完整內容，`changedFields` 必須等於實際變動的欄位。建立（版本 1）時 `before == null`、`changedFields == []`。
- **收據位置**：空間內的操作放在該空間；平台管理者操作（白名單、停用帳號）放在管理者自己的個人空間（`classId == null`）。
- **命令與 intent 契約**（REV-002）：intent 記錄**完整的業務輸入**，Rules 驗證 intent 與實際寫入一致；M2 重送時比對 intent，同一 `operationId` 但輸入不同即 `OPERATION_REUSE_MISMATCH`。

| commandType | intent | Rules 比對 |
|---|---|---|
| `workspace.bootstrap` | `displayName` | principal 的 `displayName` |
| `allowlist.add`／`allowlist.revoke` | `email`、`note`／`email` | 目標路徑、`note` |
| `principal.disable` | `targetUid` | 目標路徑 |
| `class.create` | `name`、`termId`、`subject`、`teachingRole` | 班級四個欄位 |
| `class.update`／`class.archive` | `name`、`termId`、`subject`／（無） | 班級三個欄位／狀態 |
| `roster.add` | `source`、`items[]`（`studentId`、`enrollmentId`、`seatNo`、`displayName`、`studentNumber`）、`studentIds`、`enrollmentIds`、`seatNos` | 每筆學生與在籍（雙向；在籍端以 `{enrollmentId, studentId, seatNo, displayName, studentNumber}` 精確比對 items）、三份清單逐筆對應且不重複 |
| `roster.deactivate` | `enrollmentId` | 在籍狀態 |
| `roster.changeSeat` | `oldEnrollmentId`、`newEnrollmentId`、`studentId`、`newSeatNo` | 舊、新在籍 |
| `schedule.update` | `periodsByWeekday`、`reviewTime` | 兩個欄位 |
| `timetableSlot.set` | `termId`、`slotKey`、`classId`、`subject`、`status` | 格子內容 |
| `timetableChange.set` | `date`、`period`、`action`、`classId`、`subject`、`note`、`status` | 調課內容 |
- **平台管理者的保護**（D-38）：不能停用自己或其他平台管理者；不能撤銷自己或任何 `platformAdmin == true` 的白名單項目；也不能用網頁「重新加入」已撤銷的 `platformAdmin == true` 項目（否則會恢復管理者權限），只能用本機管理程式。
- **名冊批次**（REV-001、D-40）：一個 `roster.add` 最多 **4 人**，並**雙向驗證**：
  - 收據逐筆確認 `items[k]` 的在籍在本次操作中建立，且學生、座號、班級一致；
  - 每筆在籍確認自己的學生也在本次操作中建立、姓名一致；
  - 三份 ID 清單逐筆對應且不重複；學生與在籍只能建立清單中的 ID。
  - 實測：5 人時收據規則超過 1000 個運算式。存取次數：請求 9＋2N ≤ 20、收據 4＋N ≤ 10、在籍 6 ≤ 10。30 人的班分 8 批，約 112 份寫入。
- **運算式上限**：每份文件的規則最多評估 1000 個運算式（Emulator 實測）。每個規則依 `commandType` 或新狀態**分派**到單一分支；需要逐筆檢查的資料拆成每筆一份文件（課表、調課），或限制批次大小（名冊）。
- **同一批寫入中的狀態變更**（REV-004）：「班級未封存」以 `getAfter()` 判斷，同一批寫入中封存班級，名冊與課表的修改也會被拒。
- **修訂唯一性**（REV-005）：修訂文件 ID 必須是新版本號的標準十進位字串（`2`，不是 `02`）；`changedFields` 不得重複。
- **存取次數的寫法**：只用 `get()` 判斷文件（不存在時運算錯誤＝拒絕），不搭配 `exists()`；`exists()` 只用在 `platformAdmins` 這類只需判斷存在的文件。
- **Rules 無法檢查的部分**（由網頁端與審查補足，只影響主人自己的資料）：同一班座號與**既有**名冊不重複（同一批內不重複已由 Rules 檢查）。
- **已知 SDK 行為**（Emulator 實測）：同一個 Firestore 實例讀取某文件被拒後，權限改變再讀同一文件仍被拒；新的實例才得到正確結果。M2／M3 需要處理（例如白名單新增後重新登入），並在正式環境另外確認。

- 之後的功能（點名登記、作業狀態、成績）都套用同一樣板：current＋revision＋receipt＋event＋audit；若某類操作不需要收據，須在該批 SPEC 寫明理由並經負責人同意。

### 6.2 資料存取層（M2，`web/src/data/`）

| 模組 | 內容 | 依賴 Firebase |
|---|---|---|
| `commands.js` | 13 種命令工廠（產生深度凍結的命令）與 `apply`（交易中依讀到的內容產生寫入後的內容） | 否 |
| `template.js` | `buildWrites`（目標＋revision＋receipt＋event＋audit＋附帶文件；版本不符丟出 `VERSION_CONFLICT`）、`compareReceipt`（完整命令比對） | 否 |
| `submit.js` | `submitCommand`（一次交易＝一個操作，回傳送出狀態，不丟出例外）、`queryReceipt` | 是 |
| `errors.js` | 送出狀態與錯誤對應（§6 表格） | 否 |
| `operation.js` | 單一凍結操作：送出中合併、結果不明時查詢或重送同一操作、`createOperationSlot` 同時只有一個未解決的操作 | 否 |
| `sequence.js` | 依序送出多個操作（REV-010、REV-012）：每步只凍結一次、逐步狀態、續傳時先查詢 | 否 |
| `roster.js` | 匯入計畫（一次凍結批次、operationId、學生與在籍 ID；檢查空白姓名、座號、重複）、每批送出前讀最新名冊再檢查座號 | 否 |
| `timetable.js` | 多格課表：每格一個凍結命令 | 否 |
| `reads.js` | 受控寫入需要的讀取（最新名冊） | 是 |
| `testing/faults.js` | 測試注入點（回應遺失、額度用完、查詢失敗）；正式網頁不得匯入，`npm run check:bundle` 檢查 | — |

**實作上的決定**（M2）：
- **時間戳記**：組裝時用佔位符 `TS`，送出前換成 `serverTimestamp()`；修訂的 `changedFields` 把時間戳記欄位一律算成變動。
- **第一次登入**（D-37 例外）：交易改讀自己的 principal；已存在時以收據判斷「本操作已完成」，否則回報衝突（`ALREADY_BOOTSTRAPPED`，確定未寫入）。
- **確定未提交的判定**（REV-013、R2、R3、R4）：
  - **SDK 行為**（firebase 13.4.0／`@firebase/firestore` 4.20.0，已核對原始碼）：`runTransaction` 最多 5 次；提交錯誤為 `aborted`、`failed-precondition`、`already-exists` 或非永久性錯誤（`unavailable`、`deadline-exceeded`、`internal`、`unknown`、`cancelled`、`resource-exhausted`、`unauthenticated`）時，重新執行整個 callback；callback 丟出的錯誤不重試、不提交；callback 正常回傳時，對讀過但沒有寫的文件附上驗證前提（VerifyMutation）一起提交。
  - **提交階段**：callback 產生寫入、交給 SDK 提交時，標記這個 `operationId` 的 `reachedCommit`。之後的提交可能已在伺服器套用、只是回應遺失（SDK 會再執行 callback），所以不再以「這次被拒」推論未提交。
  - **版本衝突與已建立**：callback 不丟出例外，改為回傳結果、**交給 SDK 提交驗證**讀過的收據與目標。驗證成功＝「收據不存在、版本不符」在提交時同時成立；若收據在讀取後出現，驗證失敗，SDK 重新執行 callback 而讀到收據（已完成或 MISMATCH）。驗證成功且同一操作沒有其他嘗試在進行中＝**衝突**（確定未寫入）；有其他嘗試＝**結果尚未確認**。驗證提交本身無法完成＝結果尚未確認。
  - **沒有其他嘗試**（R4）：判定當下 `inFlight === 1`，**而且**本次開始之後沒有新的嘗試（嘗試代數 `started` 沒有改變）。只看當下的 `inFlight` 會漏掉「在本次讀取或驗證之後才開始、而且已經完成」的嘗試。
  - **可能已寫入**（R4，`mayHaveWritten`）：已結束的提交中，有任何一次成功、或結果不明（callback 走到提交之後又被 SDK 重新執行；或呼叫結束時最後一次提交回的不是 `permission-denied`）。只有 Rules 明確拒絕（`permission-denied`）保證那次提交未寫入。進行中的提交由上一點涵蓋。
  - **被拒時**：先做一致讀取（唯讀交易，提交時驗證）。在「沒有其他嘗試」的前提下（否則＝結果尚未確認）：
    - 相同收據＝已完成、不同收據＝MISMATCH；
    - 收據不存在、先前結果不明（`afterUnknown`）＝目前無法存取（SPEC §4.3）；
    - 收據不存在、**目標版本已不允許這個命令**＝衝突：這個命令的每次提交都帶著「目標仍是讀到的版本」的前提，目標改變後任何先前的提交（包括之後才到達的）都不可能成功；收據不存在表示也沒有在改變之前套用；
    - 收據不存在、版本仍允許：沒有可能已寫入的提交＝未獲允許；否則＝目前無法存取（**不只因收據當下不存在而結案**）；
    - 確認讀取失敗（沒有伺服器證據）：從來沒有 callback 走到提交＝未獲允許；否則＝結果尚未確認／目前無法存取。
    - 不以「目前沒有權限」推論先前未寫入。
  - **第 3 輪的假設已不再是結案依據**：「已向 client 回報錯誤而結束的提交 RPC，不會在之後才被套用」。現在結果不明的提交只在版本已不允許時結案（衝突），版本仍允許時一律保留結果不明。仍依賴的事實（已核對 SDK 原始碼，只經人工檢視）：交易內寫入讀過的文件時帶有版本前提；Rules 拒絕的提交不會套用。
  - **前提（不變條件）**：`operationId` 只存在產生它的分頁記憶體中，不傳給其他分頁、實例或 client（SPEC §4.3 第 5 點）；同一分頁的所有嘗試都由 `submit.js` 的嘗試紀錄涵蓋。
  - **測試注入點**：`hooks.duringTransaction`（主交易讀收據與讀目標之間）、`hooks.duringConfirm`（確認交易讀收據與讀目標之間）、`hooks.afterConfirmRead`（確認交易驗證完成之後、判定之前）；只由測試傳入。
  - **嘗試紀錄的生命週期**：`resetAttemptRegistry()` 在有操作執行中時拒絕；清除時已知的 `operationId` 轉為**已退役**，之後送出一律回 `ERROR`（`OPERATION_RETIRED`），不會被誤認為全新的首次操作。M3 的規則見 HANDOFF §4.1 REV-013-R3 Gate。
  - 背景：Emulator 的交易用鎖，兩個分頁同時送出時，後送出的一方可能得到 `permission-denied`（正式環境為 `aborted` 後由 SDK 重試）。
- **確認用的讀取只用伺服器**（REV-014）：查詢結果、被拒後確認、名冊凍結前的最新名冊，一律 `getDocFromServer`／`getDocsFromServer`，並拒絕 `fromCache` 或 `hasPendingWrites` 的快照（`STALE_READ`）；離線或被拒時丟出例外，**不回傳快取**，也不當成「不存在」。交易內的讀取本來就由伺服器提供。
- **查詢結果的第一次登入例外**（REV-019）：`workspace.bootstrap` 先讀自己的 principal；不存在或個人空間不是 `ws_{uid}` 時，伺服器確認本操作尚未提交（`not-found`），**不讀**無權限的收據路徑（避免 SDK 記住被拒）。
- **不可變**（REV-015、REV-015-R2）：命令、匯入計畫、序列步驟、多格課表的 steps、操作與序列的狀態快照，都是與呼叫者隔離（深複製）、深度凍結的副本；`deepFreeze` 即使父物件已凍結也處理子物件。`deepCopy` 的支援型別：基本型別、普通物件（prototype 為 `Object.prototype` 或 `null`）、陣列、`TS` 佔位符、Timestamp（不可變的值型別，保留原物件並凍結）；其他物件（Date、Map、Set、一般類別）一律拒絕。輸入邊界：`batchSize` 1–4 的整數、最新名冊版本 0 以上的整數、`workspaceId`／`classId`／actor 必填。
- **執行鎖**（REV-016）：`send`／`query` 先建立 `inFlight`（涵蓋到狀態更新），再非同步地通知 listener 與執行 I/O；listener 重入、listener 例外、`submit`／`query` 同步丟出或 rejection 都不會造成重複送出或中斷。MISMATCH 不再送出，但原操作保留，需要 `acknowledgeMismatch` 才能清除。
- **序列執行鎖**（REV-016-R2）：`run()` 先建立執行鎖，再於下一個 microtask 執行；freeze／submit／query 同步重入都拿到同一個 promise。
- **階段式結果**（REV-017、018、018-R2）：序列的每一步記錄 `stage`（freeze／submit／query）、狀態、錯誤碼與 quota，`run()` 永遠不丟出例外。凍結前讀取失敗＝`not_sent`（沒有命令、不查詢收據、下次重新凍結）。續傳時只有 query **正常回傳**的伺服器確認不存在（`not-found`）才自動重送；query 丟出例外時一律記為 `query-failed`（原錯誤碼放在 `cause`），不論錯誤碼為何都不自動重送；查詢失敗或被拒保留原狀態，使用者明確要求（`resendUnconfirmed`）才重送同一操作。
- **名冊分批的座號**：凍結每一批前讀最新名冊檢查座號；凍結後到提交前若另一個分頁改了名冊，`meta/roster` 版本改變，該批得到版本衝突，所以不會產生重複座號（前提是所有名冊修改都經過 `meta/roster`）。
- **讀取成本**：每批名冊送出前讀一次在籍清單，30 人分 8 批約多 8 次清單讀取（每次約為班級人數）。

### 6.3 登入與帳號（M3，`web/src/app/`、`web/src/ui/`）

| 模組 | 內容 | 依賴 Firebase |
|---|---|---|
| `firebase/init.js` | `initializeAuth`（登入保留方式）、`createDb`／`terminateDb`（每個工作階段一個 Firestore 實例）、`signInWithGoogle`（彈出視窗） | 是 |
| `data/account.js` | 帳號確認 `checkAccess`（白名單 → principal）、`listClasses`、`readClass`（沒有權限＝不存在）；一律伺服器讀取 | 是 |
| `app/session.js` | 登入工作階段的狀態與生命週期（登入、確認帳號、A4 建立個人空間、登出、重新登入、換帳號） | 否（注入） |
| `ui/result-model.js`、`ui/result-card.js` | P4 送出結果元件（SPEC §4.3、DESIGN §4） | 否 |
| `ui/app.js` | A1–A4、帳號列、E1–E3、路由；M4 起頁面內容由 `ui/pages.js` 提供（§6.4） | 否 |
| `testing/e2e-hooks.js` | **只在測試建置**：注入點、模擬 Google 登入、記憶體快照、SDK 探測 | 是 |

- **登入保留方式**（D-43）：`initializeAuth(app, { persistence: [browserLocalPersistence, browserSessionPersistence] })`（local 在前：SDK 只在啟動時選定的保存方式上監聽其他分頁的 storage 事件，`setPersistence` 不會移動監聽；session 在前時，之後勾選常用裝置登入的分頁收不到其他分頁的登出或換帳號）；每次登入前依勾選呼叫 `setPersistence`。不用 `getAuth`（預設 IndexedDB），ESLint 禁止 `getAuth`、`indexedDBLocalPersistence`。已核對 `@firebase/auth` 原始碼：`browserSessionPersistence` 沒有 `_shouldAllowMigration`，啟動時不會被搬到 localStorage。
- **帳號確認**：Google 登入且 email 已驗證 → 讀自己的 `allowlist/{小寫 email}`（不存在或非 active＝A3）→ 讀自己的 `principals/{uid}`（不存在＝A4、`disabled`＝停用）。權限確定前不讀其他文件（§6.1 已知 SDK 行為）。
- **每個登入工作階段一個 Firestore 實例**：登入時 `createDb()`，登出、重新登入、換帳號、被動結束時 `terminate`；記憶體快取與進行中的請求一起結束，也避開「同一實例讀取被拒後不會恢復」的已知行為。工作階段以 epoch 區分，舊工作階段的非同步結果一律丟棄。
- **兩個階段**（REV-022、REV-023）：
  1. **立即隔離**（同步）：帳號改變、被動結束、確認登出的那一刻，epoch 失效、目前的工作階段與 Firestore 實例不再提供給頁面（`context().db` 為 null）、操作解除綁定、公開狀態清空成「轉換中」（`Phase.TRANSITION`）。不等 terminate、交易、退役或確認視窗；確認視窗在帳號改變時關閉、不再生效。
  2. **安全收尾**（非同步，依序，同一個收尾鎖）：等前一個工作階段所有進行中的送出／查詢自然結束（不以逾時或 terminate 推論未提交）→ terminate 舊實例 → 退役或保留。收尾全部完成後才依 Auth 最新的帳號（`desired`）啟用；期間的 Auth 事件只更新 `desired`。
     - **terminate 失敗**（第 2 輪）：收尾鎖保持持有，畫面維持遮蔽並提供「再試一次」與重新整理頁面，不啟用下一個帳號（沒有 SDK 證據能證明失敗的實例已安全結束）。
     - **換帳號時捨棄保留的操作**（第 2 輪）：退役排入同一個收尾鎖（`queueHeldRetire`），退役與新工作階段不交錯。
     - **收尾中的操作**不放回公開狀態，但仍算 pending（`hasPendingWork`；重新整理後的說明）。超過 10 秒仍未完成時標示 `stuck`，畫面提示重新整理頁面（重新整理會清除記憶體中的全部操作；SPEC §4.3 第 5 點）。
- **生命週期**（HANDOFF §4.1 REV-013-R3 Gate）：

| 事件 | 結果尚未確認的操作 | `resetAttemptRegistry()` | 畫面與記憶體 |
|---|---|---|---|
| 按「登出」 | 先等送出結束；有未確認者先確認（可返回）；之後捨棄 | 呼叫（退役，等所有送出結束；不強制） | 立即清空；Auth 登出**成功**才顯示「已登出」；失敗＝`SIGN_OUT_FAILED`（資料已清空，「再試一次」只重試 Auth 登出，期間不能登入） |
| 登出意圖（第 2 輪） | — | — | 綁定原帳號（uid）與世代；呼叫 `signOut` 前以 `currentUser()` 確認，Auth 已是其他帳號就不登出、改為切換（不把另一個分頁的新帳號登出） |
| 「重新登入」（目前無法存取）、被動結束（其他分頁登出、登入失效） | 保留，等同一個帳號登入 | 不呼叫（保留提交歷史） | 立即清空；提示同一個帳號（email 遮蔽） |
| 之後以同一個帳號登入 | 重新綁定到新的工作階段，可「查詢結果」或重送同一操作（SPEC §4.3 第 6 點） | 不呼叫 | — |
| 之後以其他帳號登入、或偵測到帳號改變 | 捨棄 | 呼叫（退役） | 立即清空；提示「已切換帳號」 |

  A4 的建立個人空間操作若已存在（任何狀態），沿用，不產生新的 `operationId`。
- **操作綁定工作階段**（REV-027）：每個操作記錄 `uid`、`epoch`、`closed`；I/O 前檢查屬於目前的工作階段，否則回 `SESSION_CLOSED`，不進入資料層。同一個帳號重新登入時明確重新綁定。M2 的退役機制不變。
- **權限變更**（REV-026、SPEC §4.2 第 4 點）：讀取自己空間的資料被拒，或送出被拒（FORBIDDEN、UNKNOWN_FORBIDDEN）時，獨立確認自己的帳號；結果不是 READY 時提示「權限已變更」，並清除 `workspaceId`、`principal` 與畫面快取（操作與提交歷史保留）。E1 的回應與畫面不變（`readClass` 的 `onDenied` 只是另外的訊號）。
- **A4 失敗復原**（REV-029）：確定未寫入（FORBIDDEN、CONFLICT、ERROR）並關閉結果後，顯示「再試一次」，由使用者建立新的操作；結果不明不建立新的操作；離線時等連線恢復才送出。
- **重新整理後**（REV-030）：有進行中或未確認的操作時，`history.state` 記一個布林值（不寫 storage，不含任何資料或 ID）；重新整理後說明「先前的送出結果無法自動確認，請以目前內容判斷。」，並且**不自動建立個人空間**（使用者按「建立個人空間」；負責人確認事項 C-6）。
- **sessionStorage 的限制**：瀏覽器的「還原分頁」、複製分頁或由本站開啟的新分頁可能複製 sessionStorage（沿用登入）；共用電腦仍應登出。
- **測試建置與正式建置**（REV-021、REV-028）：開發伺服器與測試建置（`DEV` 或 `MODE === 'e2e'`，`mustUseDemo`）只接受 demo- Emulator 設定；`installTestHooks(config)` 安裝前再次確認。`main.js` 只在 `import.meta.env.MODE === 'e2e'` 時動態匯入 `testing/e2e-hooks.js`；正式建置中這個條件是常數 false，整段與注入模組都不打包。`check:bundle` 檢查正式建置 `dist/` 不含注入標記、`__cmTest`、注入模組；`check:bundle:e2e` 檢查測試建置 `dist-e2e/` 含注入模組。E2E 另以正式建置（`vite preview`）確認頁面上沒有 `__cmTest`、載入的程式不含標記；並以**實際的測試建置產物** `dist-e2e/`（Playwright 專案 `e2e-dist`）完成回應遺失與額度用完，且虛構的非 demo- 設定被拒、沒有任何連到非本機的請求。
- **E2E 的登入**：Auth Emulator 的 Google 彈出視窗需要載入 `apis.google.com` 的程式，E2E 不依賴外部網站，因此**測試建置**以模擬的 Google 憑證（`signInWithCredential`）取代彈出視窗；登入保留方式仍走同一個 `applyPersistence`。登入失敗（取消、彈窗被擋、網路錯誤）以 Firebase Auth 的錯誤碼注入。**正式的彈出視窗流程沒有自動化測試**。
- **瀏覽器 storage**：只有 Firebase Auth 的登入憑證（`firebase:authUser:*`，sessionStorage 或 localStorage）。另外 Firebase SDK（`@firebase/app`）會自行建立 IndexedDB `firebase-heartbeat-database`，內容只有 SDK agent 與使用統計日期（E2E 讀出全部內容確認沒有帳號或資料）；負責人接受為例外（D-51，只限 heartbeat；資料處理說明 Q-14 待辦）。
- **剩餘風險：跨分頁登出**（D-52，負責人接受）：Firebase Auth 的登出作用於整個瀏覽器，沒有原子性的「只登出某個 uid」API。網頁在呼叫 `signOut` 前核對登出意圖（原 uid 與世代）與 `currentUser`，但 SDK 內部仍可能有無法完全消除的跨分頁競爭；主要影響是另一個分頁新登入的帳號可能需要重新登入。**不允許因此放寬帳號隔離**；列入正式環境演練清單。

### 6.4 班級、課表與日曆（M4，`web/src/data/`、`web/src/ui/pages.js`）

| 模組 | 內容 | 依賴 Firebase |
|---|---|---|
| `data/calendar.js` | 純函式：日期工具（台灣時間的「今天」、ISO 星期、閏年）、學期檢查 `termProblem`（格式、先後、200 天、名稱、重疊）、建議日期 `suggestTerm`、`resolveDay`（某一天的實際課表，§4.1.3 的順序）、`attendable`、`nextSchoolDay` | 否 |
| `data/holidays.js` | 國定假日的內建清單（D-55）：每個學年度記錄核對狀態、來源與核對日期，每一天標示類別（法定節日、補假、調整放假）。**未核對的學年度不提供批次匯入**（115 學年度目前未核對） | 否 |
| `data/workspace.js` | 自己空間的伺服器讀取：班級、學期、節次、例外日（依月份範圍查詢）、某學期的格子、某一天的調課；平台管理者的白名單與 principals | 是 |
| `data/commands.js` | 新增 `term.set`（`settings/terms` 一次只改一個學期）、`calendarDay.set`（撤回＝`status: removed`） | 否 |
| `app/session.js` | `origin()`／`isOrigin()`（來源工作階段）、`startOperation`（一般受控寫入）、`startSequence`（逐筆受控寫入序列） | 否（注入） |
| `ui/pages.js`、`ui/sequence-card.js`、`ui/drafts.js` | M1、C1～C3、S1～S3 頁面；序列的逐步結果元件；草稿沿用的判斷 | 否 |

- **來源工作階段**（PR #12 REV-033）：每個送出入口在使用者按下的那一刻取得 `session.origin()`（uid、email、epoch、workspaceId），命令一律以來源的帳號與空間組成，內容在按下時固定。之後的伺服器讀取（其他月份的日曆、國定假日預覽）或確認視窗返回時先以 `isOrigin` 核對；來源失效＝什麼都不做（不建立操作、不做 I/O、不觸發新帳號的權限確認或額度提示）。`startOperation(kind, label, cmd, { origin })`／`startSequence(kind, label, steps, { origin, ... })` 必須帶來源，另外核對每個命令的 `principalId`、`workspaceId` 與來源相同。
- **送出的限制**（SPEC §4.3 第 2 點；REV-040）：擋下的原因依序是 `no-origin`／`not-ready`（帳號確認中、登出中）／`stale`（來源失效，畫面不顯示）／`offline`／`invalid`（命令不屬於來源）／`pending`（有送出中或需要處理的操作）。頁面另有「準備中」（讀取或確認視窗期間不能開始另一個送出）。所有入口（表單與列表內的按鈕）都在按下的地方顯示同樣的說明。已完成的結果在開始新的送出時移除。
- **序列**（REV-012）：每一步是獨立的受控寫入（各自凍結 `operationId` 與 `expectedVersion`）。序列與一般操作使用相同的工作階段綁定（`uid`、`epoch`、`closed`）與 REV-013-R3 生命週期：同帳號重新登入保留並重新綁定、換帳號捨棄並退役、舊參照不能 I/O。整體狀態依序為：不一致 ＞ 尚未確認且目前無法存取 ＞ 結果尚未確認（含尚未送出）＞ 未獲允許 ＞ 錯誤 ＞ 衝突 ＞ 已完成（REV-036-R2-A；只有全部步驟完成才是已完成；整體狀態不取代逐步顯示的真實結果）。「查詢並續傳」只查詢結果未確認的步驟、只送出尚未送出的步驟；已完成、衝突、未獲允許、不一致、錯誤的步驟不重送，衝突重新讀取後由老師重新確認。
- **序列的 P4**（REV-036、REV-036-R2-B）：動作矩陣見 `ui/sequence-card.js`。尚未以同一個帳號恢復的「尚未確認且目前無法存取」不論混合哪種狀態都只有「重新登入」（保留原操作、凍結命令與提交歷史；恢復後以原 `operationId` 查詢並續傳）；有其他未解決的步驟（含混合不一致、錯誤、衝突）時提供查詢並續傳與重新送出未確認的項目；沒有未解決的步驟時可關閉（有不一致時不能關閉，請重新整理頁面）；有衝突或未獲允許時另可重新讀取。實際 I/O 由 M2 `sequence.js` 決定，已完成、衝突、未獲允許、不一致、錯誤的步驟一律不重送。完成的步驟顯示版本與收據。
- **重新讀取的狀態綁定命令實際修改的目標**（REV-036-R2-C、REV-036-R3-C1／C2，`ui/reread-targets.js`）：來源工作階段（能不能送出）、來源頁面（在哪裡按下）與實際命令目標三者分開。目標由**凍結的命令**推導（例如 `calendarDay.set` 的日期 → 那個月份的日曆或那一天；`timetableSlot.set` → 該學期的課表），與送出時、準備完成時或之後的目前頁面無關。結果元件的「畫面資料」只在每一個目標的資料都確實讀到後才顯示「已重新讀取」；還沒讀到時說明寫入已確認、請到修改的頁面查看（序列附連結，跨多個月份時說明還有幾處）。不在背景自動讀取其他頁面（Spark 讀取成本）。**已知限制（REV-036-R4-C3，延後至 DATA-HOL-115，未修正）**：同一個月份有多個修改日期時（只會發生在尚未啟用的國定假日批次匯入），目前只要讀到其中一天就會把該月份算成已重新讀取；啟用批次匯入前必須改成整月讀取或所有修改日期都讀到才算。寫入結果（收據、版本）另外顯示，讀取失敗不改變寫入已完成的結果。讀取中與讀取失敗的頁面也顯示送出結果元件。
- **新送出入口的停用**（REV-040-R2）：離線、不在 READY、登出中、準備中或有操作正在送出／查詢時，所有新送出入口（標示 `data-submit`）停用，每次畫面更新即時同步，不等頁面重建；結果尚未確認時入口仍可按並說明原因。一般表單編輯、導覽與結果元件的查詢、重新登入不受影響；底層 `admit()`、`prepareSlot()` 保留。
- **課表與調課**：多格課表以 `planSlotEdits`（M2）比對伺服器最新內容後產生序列；調課每一節一筆，撤回＝`status: removed`。今天的課以 `resolveDay` 解析：只讀所屬學期的格子與當天的調課；封存或找不到的班級、超過當天節數、取消的課都保留顯示並標示，不可點名。
- **頁面快取與重建**：頁面資料只在記憶體（`ui.cache`，鍵含空間 ID），送出結束、換帳號或權限變更時清空並重新讀取。頁面建立時記錄用到的讀取，**只有這些讀取完成時才重建畫面**。
- **草稿沿用**（D-53、REV-034，`ui/drafts.js`）：頁面身分（工作階段 epoch＋空間＋完整路由）與重建版本分開。每個表單標示業務目標（`data-target`）與資料版本（`data-version`）；只有同一頁、同一目標、同一版本（或資料讀完之前填的 `pending` 草稿）才沿用老師未送出的內容與焦點；版本改變時不沿用並在表單上告知。送出結束或工作階段改變後的重建一律不沿用。日曆單日送出時，若那一天已有不同設定，先確認差異。
- **國定假日**（D-55、REV-035）：預覽先以來源工作階段讀取清單中每一天的伺服器資料，標示新增／相同（略過）／先前撤回（重新加入）／已有不同設定（預設不勾，勾選後確認差異才覆蓋）；命令以預覽時讀到的版本凍結，確認時**不重新讀取**，之後被其他裝置修改＝該天衝突。
- **重新整理的提示標記**（D-50、REV-037）：`history.state` 只有一個布林值，每次畫面更新都依目前的歷史項目同步（換頁、上一頁、下一頁）。
- **0 節**（D-54、REV-038）：平日 0 節仍是上課日；畫面稱「0 節」；週末有既有格子時課表仍顯示該欄並標示超過。
- **平台管理者**（D-38）：`checkAccess` 在白名單項目 `platformAdmin == true` 且 `platformAdmins/{uid}` 存在時回 `isAdmin`，只用來顯示「使用者名單」；權限由 Rules 決定，一般老師直接開網址＝無法存取，管理者讀寫其他老師的空間一律被拒。

### 6.5 名冊與匯入（M5，`web/src/data/roster*.js`、`web/src/ui/roster-pages.js`）

| 模組 | 內容 | 依賴 Firebase |
|---|---|---|
| `data/roster-parse.js` | 貼上、CSV（UTF-8 fatal 優先、失敗改 Big5，D-59；`readCsv` 擋下替代字元與未關閉的引號）、欄位對應（標題或位置；`checkMapping`：必選、存在、不重複）、全形轉半形、學號以文字處理、上限 2 MB／200 人（D-60）、學號長度不一致與數字儲存格警告（D-62、PR #15 REV-048） | 否 |
| `data/roster-excel.js` | `.xlsx` 的第一個工作表 → `{ table, numericCells }`（`parseNumber` 保留原始文字並標記數字儲存格，D-62）；讀取函式由呼叫者注入 | 否 |
| `data/roster.js` | `planRosterImport`（D-44：有學號比空間內的學號，多位擁有者＝`NUMBER_AMBIGUOUS`；沒有學號時座號或姓名相同者（含同一份來源前面的列）逐筆由老師選「同一人／不同人」，並記錄確認時的候選人 `identity`；同一人不重建、座號不同只列出，D-61；姓名 50 字）、`rosterBatchFreezer`（每批送出前檢查座號、學號擁有者與候選人） | 否 |
| `data/workspace.js` | `readRosterFull`（名冊版本＋本班全部在籍＋學生）、`findStudentsByNumber`、`readRosterForBatch`（先讀版本、再讀在籍、學號擁有者與同名的在籍 `named`） | 是 |
| `ui/roster-pages.js` | R1 名冊（新增、停用、調整座號）、R2 匯入（來源 → 欄位對應 → 預覽與確認） | 否 |

- **套件**（D-58）：`read-excel-file` 9.3.17（MIT），以動態 import 另外打包，只有匯入 Excel 時才載入；不使用 SheetJS `xlsx`。檔案只在瀏覽器記憶體中解析，不上傳、不寫入任何儲存空間。
- **送出**：新增與匯入都是「每一步送出前才凍結」的序列（REV-010）：確認時一次凍結批次切分、每批 `operationId`、學生與在籍 ID；每批送出前以伺服器讀取最新名冊版本（作為 `expectedVersion`）、本班座號與這批學號的擁有者；座號被占用或學號已屬於其他學生＝這批衝突、不送出（REV-020、D-62）。`session.startSequence` 對這類序列核對宣告的範圍（`scope`），並在每一步凍結後再核對命令屬於來源（REV-033）。調整座號：送出前以伺服器讀取最新名冊檢查座號，並以讀到的版本送出。停用：以名冊版本送出。
- **PR #15 第 1 輪**（`docs/reviews/PR15-review-1.md`）：
  - 凍結前的讀取以 `ctx.read` 進行，綁定**序列目前所屬**的工作階段（`bound(entry)`，讀取前後都檢查；同帳號恢復後用新的 Firestore 實例；換帳號後不讀、晚到的丟棄）。命令的空間、班級、操作者仍來自原來源（REV-044）。
  - 沒有學號的列：每批送出前以最新名冊重新找候選人（`studentId|status|seatNo`），與確認時不同＝衝突 `IDENTITY_CHANGED`（REV-045）。
  - 名冊依序送出（`stopOnFailure: true`，負責人方案 A）：第一個未完成的批次停住後面所有批次；老師可「結束這次匯入」（`sequence.abandon()`：只把從未凍結的步驟標為 `cancelled`，有結果不明的步驟時不允許；整體狀態 `cancelled` 不是完成、不阻擋新的操作）。M4 的序列不受影響（REV-046）。
  - 尚未送出的步驟以 `permission-denied`／`unauthenticated` 失敗＝重新確認帳號（REV-047）。
- **PR #15 第 2 輪**（`docs/reviews/PR15-review-2.md`）：
  - **讀取邊界**（REV-044-R2）：`ctx.read` 在 fn 開始前再檢查來源；fn 取得 `alive()`；`readRosterForBatch` 在每一段查詢開始前檢查，失效＝`SESSION_CLOSED`，不發出後面的查詢。
  - **姓名**（D-65）：儲存與顯示＝原始文字（只去除前後空白）；比對＝`data/names.js normalizeNameForMatch`（NFC、全形 ASCII→半形、全形空白→半形空白、去除前後空白；不做 NFKC、簡繁、模糊比對，不移除內部空白或標點）。每批送出前，有沒有學號的列時讀本班未結束在籍（含停用）的學生資料（依 studentId），在記憶體中比對；在籍缺學生資料＝fail closed。只限本班，不新增欄位或索引。
  - **決定**（REV-045-R2）：老師的「同一人／不同人」以 `bindDecision` 綁定預覽時的候選人簽章（既有學生 `student:studentId|status|seatNo`、同一份來源中的列 `row:來源列索引`）；候選人改變＝決定失效、須重新確認。送出時的 `identity` 以實際 studentId（來源列對應到計畫中的 studentId）在每批送出前重新檢查。
- **學號唯一**（D-62）：Rules 無法跨文件比對；以預覽時與每批送出前的伺服器讀取檢查。同學號＝同一位學生，不重複建立；已在其他班或已停用＝列出、不新增（恢復在籍屬 W1-B，D-64）。
- **重新讀取的目標**（前置文件 §12）：名冊命令的目標是該班的**完整名冊**讀取（`roster:{w}:{c}`）；一個匯入序列的所有批次都在同一班＝一個目標；只讀到單一學生、單一在籍、其他班或其他空間都不算（`ui/reread-targets.js`）。
- **學號的顯示**（D-63）：只在名冊與匯入畫面。
- **讀寫成本**（前置文件 §13）：Emulator 實測空班匯入 30 人（8 批）：寫入 100 份；用戶端讀取 209 次（預覽 3、每批送出前檢查 129、交易內讀取 16、完成後重新讀取 61）；另 Rules 的文件存取上限 132 次（每批 9＋每人 2）。PR #15 第 1 輪後：沒有學號時每批多一次同名查詢（30 人多 8 次），並讀本班全部在籍（含停用）；班上已有 30 人、沒有學號的 30 人匯入讀取 566 次（MEASURE-30-R1）。
- **學號重複的競態**（D-62）：跨班同時寫入同一學號＝RESIDUAL RISK — OWNER ACCEPTED（PR #15 REV-050）；既有的重複由預覽、手動新增與每批送出前的檢查擋下（`NUMBER_AMBIGUOUS`）。

## 7. 技術選擇

| 項目 | 選擇 | 備註 |
|---|---|---|
| 前端 | 原生 HTML／CSS／JS（ES modules）＋ **Vite** | D-05（待確認）：Firebase 模組化 SDK 需要打包；不使用 UI 框架、不使用 CDN |
| 後端 | 無伺服器程式；`firestore.rules` | |
| 資料庫 | Cloud Firestore（Standard edition），區域【Q-08，建議 `asia-east1`】 | |
| 本機開發 | Firebase Emulator Suite：Auth、Firestore（Hosting 選用） | 專案 ID 以 `demo-` 開頭（`demo-classroom-management`），保證不連正式專案 |
| 測試 | Playwright（E2E）、`@firebase/rules-unit-testing`（Rules）、`node:test`（資料層單元） | |
| CI | GitHub Actions：lint、單元、Rules 測試、Emulator 上的 E2E | 不使用 secrets；不部署 |

### 7.1 目錄結構（建議）

```text
web/              前端（index.html、src/、styles/tokens.css）
web/src/data/     資料存取層：讀取、受控寫入樣板、錯誤對應
firestore.rules
firestore.indexes.json
firebase.json
seed/             虛構測資 JSON 與 Emulator 載入程式
admin/            管理工具（【Q-15】決定後才建立）
test/             e2e/、rules/、unit/
docs/
```

## 8. 管理工作與備份（D-04～D-07）

| 誰 | 工作 | 在哪裡 |
|---|---|---|
| 平台管理者（負責人） | 白名單：新增、撤銷可使用的 Google 帳號；停用帳號 | 網頁「使用者名單」頁 |
| 已開通的老師 | 建立班級（選導師或科任；科任填科目）；匯入名冊；設定課表與調課；匯出本班資料；交接包（Q-21） | 網頁 |
| 本機管理程式 | 第一次設定（建立第一位平台管理者）；緊急還原；班級移轉（老師離開或換人帶班）；帳號遺失時的處理 | 負責人電腦，Claude Code 代為操作 |

**流程**：

1. **開通**：平台管理者在白名單登記 email → 對方第一次登入時，Rules 確認白名單有這個 email 且 `email_verified`，允許同一批寫入建立 `principals/{uid}` 與個人空間 `workspaces/ws_{uid}`。不在白名單的帳號只看到「尚未開通」。
2. **建班**：同一批寫入建立 `classes/{cid}`（含教學角色與科目）與稽核；只能建在自己的個人空間中。
3. **名冊匯入**：
   - Excel／CSV：上傳 → 預覽 → 對應欄位（座號、姓名、學號）→ 檢查重複座號與空白姓名 → 確認後分批寫入 `students` 與 `enrollments`。Excel 解析套件打包進網站，不從外部載入；檔案只在瀏覽器中處理，不上傳。
   - 貼上：每行「座號 姓名」，沿用舊網站格式。
4. **備份**：擁有者匯出本班 JSON（可還原格式）與 Excel（可讀格式）。**還原只能用本機管理程式**，並先自動匯出還原前的資料。
5. **本機管理程式**：Node＋Admin SDK，在 `admin/` 目錄。新增平台管理者時同時寫入 `platformAdmins/{uid}` 與白名單的 `platformAdmin: true`（D-38）。服務帳號金鑰只放在負責人電腦，**不得**進 Git（`.gitignore` 加上規則，CI 檢查）；每個指令先列出將要變動的內容，確認後才執行；預設 dry-run。

開發階段只用 `seed/` 載入程式（Emulator），不需要任何金鑰。

## 9. 開發測資與測試帳號

- 測資取自 `class-management-next` `poc/stage1/fixtures/canonical-fixtures-v1.0.json`（全部虛構；SHA-256 `a2af65e8…381f`），**複製**需要的部分到 `seed/`，保留來源註記、不修改原值。
- fixtures 的點名狀態（P／R／N／U）已不適用（D-23）；seed 只沿用其中的虛構座號、姓名與請假案例（`LV-007` 上午病假，用來測試「上午更正為全天」），其餘點名資料重新產生並註明。
- 資料集：`A17-20261117`（WS-A17／CLASS-606-A17，15 人點名）、`SC01-20261116`（WS-SC01／CLASS-606-SC01，請假 `LV-007` v5 上午）。`SC01` 名冊其餘人數依 `rosterCounts`（P9／R1／N2／U3）產生虛構座號與狀態，並註明「為補足名冊而產生」。
- Auth Emulator 的模擬 Google 帳號（email 一律 `example.test`）：

| 帳號 | 對應 fixture | 白名單 | 空間與班級 |
|---|---|---|---|
| `admin@example.test` | （新增） | ✓ | 平台管理者；seed 中沒有班級（可在自己的空間建班，D-39） |
| `teacher.sc01@example.test` | `ACTOR-SC01-TEACHER` | ✓ | WS-SC01 的主人；CLASS-606-SC01 導師班 |
| `teacher.a17@example.test` | `ACTOR-TEACHER` | ✓ | WS-A17 的主人；CLASS-606-A17 導師班 |
| `teacher.multi@example.test` | （新增） | ✓ | 自己的空間中有兩個班：一個導師班、一個科任班（含課表） |
| `nobody@example.test` | `ACTOR-OTHER` | ✓ | 已開通、尚未建立任何班級；讀取他人空間一律被拒 |
| `stranger@example.test` | （新增） | ✗ | 不在白名單 |

- seed 沿用 fixtures 的工作空間 ID（`WS-SC01`、`WS-A17`），以 `ownerUid` 標示主人；網頁新建的空間才使用 `ws_{uid}`。
- **M1 現況**：無法存取 `class-management-next`，seed 的名冊（座號、姓名）是重新產生的虛構資料（`seed/data.js` 有註記），取得 fixtures 後再替換。

- 每次 E2E 前清空 Emulator 並重新 seed。

## 10. 部署模式（D-10）

| 模式 | 對象 | 說明 |
|---|---|---|
| A. 共用專案 | 負責人與同校同事 | 共用負責人的 Firebase 專案；各自的班級互相隔離；負責人部署一次，所有人同時更新 |
| B. 自架 | 外校朋友（優先） | 各自建立 Firebase 專案（Spark）並部署同一份程式；學生資料留在自己的專案，負責人看不到；交接包以檔案傳遞 |

**為了讓 B 可行，程式必須做到**：

1. **Firebase 設定不寫死**：網頁從單一設定檔（例如 `web/firebase-config.json`，部署時產生）讀取 `apiKey`、`authDomain`、`projectId` 等；程式碼中不得出現任何專案 ID。開發時固定使用 Emulator 的 `demo-classroom-management`。
2. **一鍵部署**：`npm run deploy -- --project <id>` 一次部署 Hosting、Firestore Rules、索引；部署前檢查設定檔與目標專案一致、Rules 測試通過。（W1 不執行部署。）
3. **第一次設定**：本機管理程式 `admin init --project <id> --admin-email <email>`，建立第一位平台管理者與其白名單項目。
4. **自架說明**：`docs/SELF_HOSTING.md`（部署批次撰寫），給非工程背景老師的逐步說明：建立專案、選區域、開啟 Google 登入、加入授權網域、部署、第一次設定、更新版本。
5. **版本標示**：頁尾顯示版本號；資料結構變更時提供遷移指令，並在說明中提醒自架者更新。
6. 資料處理說明（Q-14）依模式分兩版：A 版說明「資料存在負責人的專案」；B 版說明「資料存在你自己的專案」。
