# ARCHITECTURE｜系統架構、資料模型與權限（Spark 版）

> 版本：A1.2（草案）　｜　更新：2026-11-30
> A1.2：M1 實作後補上名冊讀取（負責人決定：W1-A 只有擁有者能讀）、收據讀取（負責人決定：不存在的收據回「不存在」）與 §6.1 樣板細節。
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
 └─ Firestore SDK ── 讀取：Rules 檢查成員權限
                  └─ 寫入：交易／批次寫入，Rules 依「受控寫入樣板」（§6）逐份驗證
管理：網頁（白名單、建班、名冊、邀請、匯出）＋本機管理程式（初始設定、還原、移轉），見 §8
部署模式：共用專案或各自架設，見 §10
```

- Firestore 離線快取**關閉**（預設 memory cache），瀏覽器不保存學生資料。
- 所有讀取都經 Rules；永遠不開放 client 讀取：他人的 `principals`、他人的 `operationReceipts`、`events`、`auditLog`、`revisions`。
- `students`、`enrollments`、`meta/roster` 在 W1-A **只有擁有者**（個人空間的主人）能讀；受邀成員讀不到名冊（負責人 2026-11-30 決定；`roster.read` 不啟用）。

## 4. 資料模型

承接 S2-B1 `S2B1-DATA-MODEL.md` v0.7，依 D-03～D-06 調整（標 ★）。

```text
platformAdmins/{uid}                                          ★ 平台管理者（負責人）
allowlist/{emailLower}                                        ★ 可使用本網站的 Google 帳號（白名單）
principals/{uid}                                              ★ 人員主體；uid＝Firebase Auth UID
workspaces/{wid}                                              ★ 個人空間：每位老師一個，wid＝`ws_{uid}`
workspaces/{wid}/students/{studentId}                         學生身分（屬於擁有者的個人空間）
workspaces/{wid}/enrollments/{enrollmentId}                   在籍：班級、座號與有效期間
workspaces/{wid}/classes/{cid}                                班級（含擁有者、科目、狀態）
workspaces/{wid}/classes/{cid}/members/{uid}                  ★ 班級成員（擁有者與受邀者）
workspaces/{wid}/classes/{cid}/invites/{emailLower}           ★ 班級邀請
workspaces/{wid}/classes/{cid}/attendanceSessions/{sessionId} 點名場次＋名單快照（不含姓名）
  …/entries/{attendanceEntryId}                               正式點名
workspaces/{wid}/classes/{cid}/leaveRecords/{leaveRecordId}   請假摘要（不含敏感資訊）
  …/leaveRecords/{id}/revisions/{revisionNo}                  請假修訂（不可變）
workspaces/{wid}/operationReceipts/{operationId}              操作收據（不可變；冪等鍵）
workspaces/{wid}/events/{operationId}                         領域事件（不可變）
workspaces/{wid}/auditLog/{operationId}                       成功操作的稽核（不可變；不開放讀取）
```

★ 調整說明：
1. **個人空間取代「學校」**（D-04）：使用者可能來自不同學校，所以每位老師第一次登入時建立自己的空間 `ws_{uid}`；自己建的班與學生都放在裡面，不同老師的資料互相隔離。之後若需要「同校共用學生名單」，可再加上學校空間這一層。代價：同校兩位老師各自建班時，學生資料是分開的兩份。
2. **跨空間邀請**：成員是以班級為單位，受邀者不需要同校或同空間；受邀者的班級清單以 `collectionGroup('members').where('uid','==',uid)` 取得。
3. **`principals/{uid}` 取代 `principals`＋`authBindings`**：停用以 `principals.status = disabled` 表示，Rules 每次讀取。
4. **平台管理者看不到班級資料**（D-06）：`platformAdmins` 只能管理白名單與停用帳號；沒有任何讀取班級資料的路徑。注意：Firebase 專案擁有者在 Firebase Console 技術上仍看得到所有資料，這一點必須寫進資料處理說明（Q-14）。
5. **收據不再存 requestHash**，改為直接保存命令欄位，因為 Rules 無法可靠地重算 canonical JSON 雜湊。

### 4.1 主要欄位

- **`allowlist/{emailLower}`**：`email`、`status`（`active`／`revoked`）、`addedBy`、`addedAt`、`note`。
- **`principals/{uid}`**：`status`（`active`／`disabled`）、`displayName`、`email`、`homeWorkspaceId`、`createdAt`。
- **`workspaces/{wid}`**：`ownerUid`、`type`（`personal`）、`createdAt`。
- **`classes/{cid}`**：`ownerUid`、`name`、`termId`（例如 `115-1`）、`subject`（科任班必填，導師班可空）、`ownerTeachingRole`（`homeroom_teacher`／`subject_teacher`）、`status`（`active`／`archived`）、`createdAt`。
- **`members/{uid}`**：`uid`、`email`、`workspaceId`、`classId`（與路徑一致）、`isOwner`（bool）、`rolePreset`、`rolePresetVersion`（`s2b1-v2`）、`capabilities[]`、`status`（`active`／`suspended`／`revoked`）、`validFrom`、`validToExclusive`（可為 null）、`version`、`createdBy`；冗餘欄位 `className`、`termId`、`subject`、`ownerDisplayName` 供班級選擇頁顯示。
- **`invites/{emailLower}`**：`email`、`rolePreset`、`status`（`pending`／`accepted`／`revoked`）、`invitedBy`、`invitedAt`、`acceptedUid`；冗餘欄位 `workspaceId`、`classId`、`className`、`termId`、`subject`、`ownerDisplayName` 供受邀者在接受前顯示。
- **`students/{studentId}`**（M1）：`studentId`、`workspaceId`、`displayName`、`status`、`createdAt`、`createdBy`。W1-A 不提供改名。
- **`enrollments/{enrollmentId}`**（M1）：`enrollmentId`、`workspaceId`、`classId`、`studentId`、`seatNo`（1–999 整數）、`status`（`active`／`inactive`＝停用／`ended`＝調整座號後結束）、`validFrom`、`validToExclusive`、`createdBy`。
- **`classes/{cid}/meta/roster`**（M1）：名冊版本，`workspaceId`、`classId`、`version`。所有名冊操作都以它為目標，同一班的名冊修改因此排成一列（兩個分頁同時匯入時，後送出的版本衝突）。
- **共同欄位**（M1）：受控寫入的目標文件都有 `version`、`lastOperationId`、`updatedAt`、`updatedBy`；附帶文件（例如建班時的擁有者 membership、匯入時的學生與在籍）也帶 `lastOperationId`、`updatedAt`、`updatedBy`。
- **`attendanceSessions/{sessionId}`**：`date`、`kind`、`rosterSnapshot[]`（`{enrollmentId, studentId, seatNo}`）。
- **`entries/{id}`**：`enrollmentId`、`studentId`、`status`（`P`／`R`／`N`／`U`）、`scope`、`version`。
- **`leaveRecords/{id}`**：`studentId`、`enrollmentId`、`leaveTypeId`、`coverageSegments[]`（`{segmentId, startLocalDate, endLocalDateExclusive, dayPart, periodRefs[], timeZone}`）、`recordEffect`、`teacherConfirmation`、`administrativeApproval`、`version`、`lastOperationId`、`lastRevisionAt`、`updatedBy`。
- **`revisions/{n}`**（文件 ID＝新版本號字串）：`revisionNo`、`previousVersion`、`newVersion`、`operationId`、`principalId`、`changedFields`、`before`、`after`、`committedAt`。
- **`operationReceipts/{operationId}`**：`operationId`、`principalId`、`workspaceId`、`classId`、`commandType`、`targetType`、`targetId`、`expectedVersion`、`intent`、`status`（`committed`）、`previousVersion`、`currentVersion`、`committedAt`。
- **`events/{operationId}`**：`eventType`、`sourceType`、`sourceId`、`sourceVersion`、`occurredAt`。
- **`auditLog/{operationId}`**：`principalId`、`action`、`resourceRef`、`decision`（固定 `allow`）、`operationId`、`at`。被 Rules 拒絕的嘗試無法記錄（D-02）。

### 4.1.1 作業（W1-B）

```text
workspaces/{wid}/calendar/{year}                              上課日曆（擁有者每年一份；D-16）
principals/{uid}.settings.reviewTime                          批改時間（預設 "12:00"；D-17）
workspaces/{wid}/classes/{cid}/assignmentGroups/main          作業小組（單一文件）
workspaces/{wid}/classes/{cid}/assignments/{aid}              作業＋全班繳交狀態（單一文件）
  …/assignments/{aid}/revisions/{n}                           修訂（不可變）
```

- **`assignments/{aid}`**：`date`、`dueDate`（可為 null）、`subject`、`title`、`note`、`createdBy`、`createdByRole`、`version`、`dashboardArchived`、`records`（map：`studentId → {status, note, makeupAt, autoMissing, updatedBy, updatedAt}`）。
- **為什麼把全班狀態放在同一份文件**：Spark 每日只有 5 萬次讀取。若每位學生一份文件，總覽讀 20 項作業×30 人就要 600 次；放在同一份只要 20 次。代價是同一份作業的同時修改會互相衝突，由受控寫入樣板的版本檢查處理（衝突時重新讀取，只需重做自己那一格）。文件大小遠低於 1 MiB 上限。
- **Rules**：建立作業需要該班的 `assignment.create`；修改作業本身與學生狀態只有 `createdBy == uid`（D-13、D-21）；每次修改只能變動一位學生的 `records` 項目，或作業本身的欄位，兩者不可混在同一操作。
- **自動轉缺交**（D-15）：操作 ID＝`auto-missing:{aid}:{批改日}`（固定字串，不是 UUID），所以多位老師同時打開只會寫入一次；只把 `status == 未確認`、且不是請假中的學生改為缺交，並標 `autoMissing = true`。
- 新增 capability（D-13，啟用）：`assignment.read`（導師、科任）、`assignment.create`（導師、科任）；修改權依 `createdBy` 判斷，不另設 capability。

### 4.1.2 點名與請假（W1-C）

```text
workspaces/{wid}/calendar/{year}                              ＋ `periodsByWeekday`（D-27）
workspaces/{wid}/classes/{cid}/attendanceDays/{date}          當日點名（全班一份文件）
  …/attendanceDays/{date}/revisions/{n}                       修訂（不可變）
workspaces/{wid}/classes/{cid}/leaveRecords/{leaveId}         請假紀錄（假別、備註；只有導師可讀）
  …/leaveRecords/{leaveId}/revisions/{n}                      修訂（不可變）
workspaces/{wid}/classes/{cid}/leaveCoverage/{leaveId}        請假涵蓋（只有學生、日期、時段；科任可讀）
```

- **`attendanceDays/{date}`**：`date`、`confirmed`（完成當日點名）、`confirmedBy`、`confirmedAt`、`version`、`entries`（map：`studentId → {status: present|leave|absent, lateFromPeriod, leaveEarlyAfterPeriod, partialLeave, leaveRef, note}`）。同作業，全班放一份文件以節省讀取。
- **`leaveRecords/{leaveId}`**：`studentId`、`startDate`、`endDateExclusive`、`segment`（`FULL_DAY`／`AM`／`PM`／`PERIODS`）、`periods[]`、`leaveTypeId`（事假、病假、公假、喪假、生理假、其他）、`note`、`status`（`active`／`cancelled`）、`version`。
- **`leaveCoverage/{leaveId}`**：`studentId`、`startDate`、`endDateExclusive`、`segment`、`periods[]`、`status`；**不含**假別與備註。與 `leaveRecords` 在同一個受控寫入中建立與更新，Rules 檢查兩者一致。原因：Firestore Rules 以文件為單位授權，無法讓科任只讀一份文件中的部分欄位（承接決策 B、S2-B1 的 `leave-applicability` View）。
- 作業的請假提醒（D-14、D-18）與點名預先帶入（D-28）都讀 `leaveCoverage`。
- 權限：點名與請假的寫入只有導師（`attendance.write`、`attendance.revise`、`leave.revise`）；`leaveRecords` 讀取需要 `leave.read`（導師）；`attendanceDays` 與 `leaveCoverage` 讀取需要 `attendance.read`／`leave.applicability.read`（導師、科任）。
- 取代技術驗證的 `attendanceSessions`／`entries`（P／R／N／U）：狀態改為出席／請假／缺席（D-23）。

### 4.2 不變條件

- 路徑是 scope 的權威來源；文件中的 `workspaceId`／`classId` 必須與路徑一致。
- `studentId` 是唯一身分；座號不作為主鍵；轉班、換座號以「結束舊在籍、建立新在籍」表示。
- 計數：合計＝P+R+N+U；已登記＝P+R+N；已到＝P+R。
- 請假不會自動改寫點名。
- 每次成功提交：current `version` 恰好 +1，同一批寫入恰好 1 筆 revision、receipt、event、audit；任一份不符合，整批被拒。
- revision、receipt、event、audit 建立後不可修改或刪除。
- 每個班級恰好一位擁有者，且擁有者是該班所在個人空間的主人（`classes.ownerUid == workspaces.ownerUid`）。
- 不同空間的學生不合併身分。

## 5. 權限

### 5.1 兩層權限：班級擁有者＋教學角色（D-05）

**第一層：班級擁有者**（建班的人；每班恰好一位）

| Capability | 允許的操作 | 狀態 |
|---|---|---|
| `class.manage` | 修改班級名稱、學期、科目；封存班級 | 啟用（D-05） |
| `class.members.manage` | 邀請、撤銷邀請、移除成員；只能指定 `subject_teacher` 或 `homeroom_teacher` 角色，不能指定擁有者 | 啟用（D-05） |
| `roster.manage` | 匯入名冊（Excel／CSV／貼上）、新增、停用學生、調整座號（以新在籍表示） | 啟用（D-05） |
| `export.class` | 匯出本班資料（JSON＋Excel） | 啟用（D-05）；欄位清單在該批 SPEC 定義 |

**第二層：教學角色**（建班時由擁有者選；受邀者由擁有者指定）

| Preset（版本 `s2b1-v2`） | 預設 capability | 說明 |
|---|---|---|
| 導師 `homeroom_teacher` | `attendance.read`、`attendance.write`、`attendance.revise`、`leave.read`、`leave.revise`、`leave.applicability.read`、`issue.read`、`roster.read`* | 之後的批次會加入聯絡簿、作業、成績相關 capability |
| 科任 `subject_teacher` | `attendance.read`、`leave.applicability.read`、`roster.read`* | 之後的批次會加入作業、成績相關 capability；`attendance.write` 仍預設拒絕（上游 D-05） |

\* 尚未啟用，等同未授予。W1-A 不啟用 `roster.read`：名冊只有擁有者能讀（負責人 2026-11-30 決定）。

- 有效 capability＝（擁有者 capability，若 `isOwner`）∪（membership 的 `capabilities` ∩ preset 預設值 ∩ 已啟用）。Rules 以常數表定義 preset，不信任文件中超出 preset 的部分。
- **自我授權的例外只有兩種**，其他一律禁止：
  1. 建立**新的空班級**時，建立者成為該班擁有者，並選擇自己的教學角色；
  2. 接受**擁有者發出的邀請**時，受邀者以邀請指定的角色加入。
- 擁有者不能改自己的 `isOwner`；不能移除自己；班級移轉（交接）只能用本機管理程式（D-07）。
- 平台管理者只管理 `allowlist` 與 `principals.status`，**沒有任何班級資料的讀取權**（D-06）。

### 5.2 Rules 的授權函式（所有讀寫共用）

```text
signedIn()            request.auth != null
activePrincipal()     principals/{uid}.status == 'active'
allowed()             allowlist/{email}.status == 'active' 且 request.auth.token.email_verified
activeMember(w, c)    members/{uid} 存在、status == 'active'、validFrom <= request.time < validToExclusive（null 為無終點）、
                      workspaceId == w、classId == c、必要欄位齊全
can(w, c, cap)        activeMember 且 cap ∈ capabilities ∩ PRESET[rolePreset] ∩ ENABLED
```

- 預設全部拒絕。`get` 與 `list` 分開寫；`list` 只允許在本班路徑下。
- `members`：自己的文件可讀；擁有者可讀本班所有成員；
- `members` 的班級選擇查詢只回傳自己的文件（班級選擇頁用 `collectionGroup('members').where('uid','==',uid)`，需要單欄索引例外設定）。
- 任何文件的 `delete` 一律拒絕（W1）。

## 6. 受控寫入樣板（取代 Functions）

所有「正式修改」都套用同一個樣板。以 W1 的請假更正為例：

**一次操作＝一個 Firestore 交易，寫入五份文件**（`opId`＝operationId，UUID v4）：

| # | 文件 | 動作 | Rules 檢查 |
|---|---|---|---|
| 1 | `leaveRecords/{id}` | update | `can(w,c,'leave.revise')`；只變動 `coverageSegments`、`version`、`lastOperationId`、`lastRevisionAt`、`updatedBy`；`version == resource.version + 1`；`dayPart` 只能由 `AM` 變為 `FULL_DAY`，其他段落欄位不變；`lastOperationId == opId`；`updatedBy == uid`；`lastRevisionAt == request.time`；`getAfter(receipt/opId)` 存在且 `targetId`、`expectedVersion == resource.version`、`currentVersion` 一致 |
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

**查詢結果**：直接讀 `operationReceipts/{opId}`。Rules：已存在的收據需要 `resource.data.principalId == uid`，且 `classId` 不為 null 時仍是該班的有效成員；否則 `permission-denied`。**不存在的收據**對已開通（白名單內）的帳號回「不存在」，讓交易第 1 步能確認尚未提交（負責人 2026-11-30 決定）；網頁端把「不存在」與「無權限」顯示為同一狀態。

**注意事項**：

- Rules 的 `get()`／`getAfter()` 次數必須控制在 20 次以內（五份文件合計）；Rules 測試要包含「計數接近上限」的案例。M1 在 Emulator 實測：上限是一個請求 **20 份不同文件**，同一路徑重複存取不重算；另有每份文件 **1000 個運算式**的評估上限（見 §6.1）。
- 「回應遺失」的 E2E 故障注入：Firestore SDK 走串流連線，不易用 `page.route` 攔截。改在資料存取層提供**只在測試建置啟用**的注入點（例如交易成功後丟出 `unavailable`），正式建置不含此程式。
### 6.1 M1 實作的樣板細節

- **收據是樞紐**：目標文件以 `lastOperationId` 指向收據；收據驗證目標的寫入後狀態（`lastOperationId`、`version`、`updatedAt == request.time`），並要求同一批寫入中有 revision、event、audit；event、audit、revision 各自驗證與收據一致。「在同一批寫入中」以時間欄位等於 `request.time` 證明，舊收據不能被重放。
- **revision 路徑**：`{目標文件路徑}/revisions/{新版本號}`；`before`／`after` 必須等於目標寫入前後的完整內容，`changedFields` 必須等於實際變動的欄位。建立（版本 1）時 `before == null`、`changedFields == []`。
- **收據位置**：班級內的操作放在班級所在空間；建立個人空間、平台管理者操作（白名單、停用帳號）放在操作者自己的個人空間（`classId == null`）。
- **一次操作改到兩份有版本的文件**（接受邀請：membership＋邀請）：membership 是目標，有 revision；邀請是附帶文件，版本 +1，變動記在收據 `intent.inviteVersion`。
- **命令**（`commandType`）：`workspace.bootstrap`、`allowlist.add`、`allowlist.revoke`、`principal.disable`、`class.create`、`class.update`、`class.archive`、`invite.create`（含重新邀請）、`invite.revoke`、`invite.accept`、`member.remove`、`roster.add`（匯入、貼上、手動新增；來源記在 `intent.source`）、`roster.deactivate`、`roster.changeSeat`。
- **名冊批次**：一個 `roster.add` 最多 200 人（405 份文件，低於 Firestore 單次 500 份寫入）；每筆學生與在籍只讀收據與成員資格，所以存取文件數不隨人數增加。
- **運算式上限**：每個規則依 `commandType` 或新狀態**分派**到單一分支，不用長串 `||`，避免被拒的寫入或複雜操作超過 1000 個運算式。
- **Rules 無法檢查的部分**（由網頁端與審查補足）：同一班座號不重複、匯入的學生與在籍一一對應（Rules 只確認每筆都列在收據中）。這兩點只影響擁有者自己的資料。
- **已知 SDK 行為**（Emulator 實測）：同一個 Firestore 實例讀取某文件被拒後，權限改變（例如剛接受邀請）再讀同一文件仍被拒；新的實例才得到正確結果。M2／M3 需要處理（例如接受邀請後重新建立連線），並在正式環境另外確認。

- 之後的功能（點名登記、作業狀態、成績）都套用同一樣板：current＋revision＋receipt＋event＋audit；若某類操作不需要收據，須在該批 SPEC 寫明理由並經負責人同意。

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
| 已開通的老師 | 建立班級（選導師或科任；科任填科目）；匯入名冊；邀請與移除成員；匯出本班資料 | 網頁 |
| 本機管理程式 | 第一次設定（建立第一位平台管理者）；緊急還原；班級移轉（老師離開或換人帶班）；帳號遺失時的處理 | 負責人電腦，Claude Code 代為操作 |

**流程**：

1. **開通**：平台管理者在白名單登記 email → 對方第一次登入時，Rules 確認白名單有這個 email 且 `email_verified`，允許同一批寫入建立 `principals/{uid}` 與個人空間 `workspaces/ws_{uid}`。不在白名單的帳號只看到「尚未開通」。
2. **建班**：同一批寫入建立 `classes/{cid}`（`ownerUid == uid`）、`members/{uid}`（`isOwner = true`，角色為導師或科任）與稽核；只能建在自己的個人空間中。
3. **邀請**：擁有者建立 `invites/{emailLower}`，指定角色 → 受邀者登入後在「邀請」區看到並按「接受」→ 同一批寫入建立 `members/{uid}`、把邀請改為 `accepted`。Rules 檢查邀請 email 等於登入者 email、狀態為 `pending`、角色與邀請相同。
4. **名冊匯入**：
   - Excel／CSV：上傳 → 預覽 → 對應欄位（座號、姓名、學號）→ 檢查重複座號與空白姓名 → 確認後分批寫入 `students` 與 `enrollments`。Excel 解析套件打包進網站，不從外部載入；檔案只在瀏覽器中處理，不上傳。
   - 貼上：每行「座號 姓名」，沿用舊網站格式。
5. **備份**：擁有者匯出本班 JSON（可還原格式）與 Excel（可讀格式）。**還原只能用本機管理程式**，並先自動匯出還原前的資料。
6. **本機管理程式**：Node＋Admin SDK，在 `admin/` 目錄。服務帳號金鑰只放在負責人電腦，**不得**進 Git（`.gitignore` 加上規則，CI 檢查）；每個指令先列出將要變動的內容，確認後才執行；預設 dry-run。

開發階段只用 `seed/` 載入程式（Emulator），不需要任何金鑰。

## 9. 開發測資與測試帳號

- 測資取自 `class-management-next` `poc/stage1/fixtures/canonical-fixtures-v1.0.json`（全部虛構；SHA-256 `a2af65e8…381f`），**複製**需要的部分到 `seed/`，保留來源註記、不修改原值。
- fixtures 的點名狀態（P／R／N／U）已不適用（D-23）；seed 只沿用其中的虛構座號、姓名與請假案例（`LV-007` 上午病假，用來測試「上午更正為全天」），其餘點名資料重新產生並註明。
- 資料集：`A17-20261117`（WS-A17／CLASS-606-A17，15 人點名）、`SC01-20261116`（WS-SC01／CLASS-606-SC01，請假 `LV-007` v5 上午）。`SC01` 名冊其餘人數依 `rosterCounts`（P9／R1／N2／U3）產生虛構座號與狀態，並註明「為補足名冊而產生」。
- Auth Emulator 的模擬 Google 帳號（email 一律 `example.test`）：

| 帳號 | 對應 fixture | 白名單 | membership |
|---|---|---|---|
| `admin@example.test` | （新增） | ✓ | 平台管理者；沒有任何班級 |
| `teacher.sc01@example.test` | `ACTOR-SC01-TEACHER` | ✓ | CLASS-606-SC01 擁有者、導師（WS-SC01 的主人） |
| `teacher.a17@example.test` | `ACTOR-TEACHER` | ✓ | CLASS-606-A17 擁有者、導師（WS-A17 的主人） |
| `teacher.multi@example.test` | （新增） | ✓ | 受邀加入兩個班級（SC01 導師、A17 科任） |
| `nobody@example.test` | `ACTOR-OTHER` | ✓ | 沒有任何 membership |
| `stranger@example.test` | （新增） | ✗ | 不在白名單 |

- seed 沿用 fixtures 的工作空間 ID（`WS-SC01`、`WS-A17`），以 `ownerUid` 標示主人；網頁新建的空間才使用 `ws_{uid}`。

- 每次 E2E 前清空 Emulator 並重新 seed。

## 10. 部署模式（D-10）

| 模式 | 對象 | 說明 |
|---|---|---|
| A. 共用專案 | 負責人與同校同事 | 共用負責人的 Firebase 專案；可互相邀請進班；負責人部署一次，所有人同時更新 |
| B. 自架 | 外校朋友（優先） | 各自建立 Firebase 專案（Spark）並部署同一份程式；學生資料留在自己的專案，負責人看不到；不同專案之間無法互相邀請 |

**為了讓 B 可行，程式必須做到**：

1. **Firebase 設定不寫死**：網頁從單一設定檔（例如 `web/firebase-config.json`，部署時產生）讀取 `apiKey`、`authDomain`、`projectId` 等；程式碼中不得出現任何專案 ID。開發時固定使用 Emulator 的 `demo-classroom-management`。
2. **一鍵部署**：`npm run deploy -- --project <id>` 一次部署 Hosting、Firestore Rules、索引；部署前檢查設定檔與目標專案一致、Rules 測試通過。（W1 不執行部署。）
3. **第一次設定**：本機管理程式 `admin init --project <id> --admin-email <email>`，建立第一位平台管理者與其白名單項目。
4. **自架說明**：`docs/SELF_HOSTING.md`（部署批次撰寫），給非工程背景老師的逐步說明：建立專案、選區域、開啟 Google 登入、加入授權網域、部署、第一次設定、更新版本。
5. **版本標示**：頁尾顯示版本號；資料結構變更時提供遷移指令，並在說明中提醒自架者更新。
6. 資料處理說明（Q-14）依模式分兩版：A 版說明「資料存在負責人的專案」；B 版說明「資料存在你自己的專案」。
