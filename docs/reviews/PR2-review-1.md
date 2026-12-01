# PR #2 獨立審查（第 1 輪）修正回覆

- **審查**：ChatGPT 獨立深度審查，Reviewed Head `45e2cac12ee62516bc1131649115e2b21d9b28eb`，Verdict REQUEST CHANGES，Merge Gate BLOCKED
- **風險等級**：L3
- **Base**：`main` `8e4e0082e3102d26850c2f6620dcd1b369e01425`（REV-008：已把 main 合併進本分支，merge-base 與 base 一致）
- **新 Head**：見 PR #2 與本檔所在 commit
- **負責人決定**（2026-11-30）：D-39 平台管理者能力疊加；D-40 名冊每批 4 人＋雙向驗證；D-41 課表與調課每格／每筆一份文件；D-42 日曆延後到 M4 前另定格式
- **測試結果分類**：已通過／未執行／只經人工檢視

## 修正前的結果（反例在 Reviewed Head 內容上執行）

`test/rules/review-pr2.test.js` 在 `45e2cac` 的 `firestore.rules` 上執行（只新增測試與測試用的組裝函式參數，Rules 未改）。✖＝反例成功（Rules 沒有擋下）：

```text
▶ REV-001 名冊收據必須反向驗證所有學生與在籍都在同一批寫入建立
  ✔ 對照：完整的 3 人批次可以送出
  ✖ 缺少一位學生文件時拒絕
  ✖ 缺少一筆在籍文件時拒絕
  ✖ 缺少一部分名冊（學生與在籍都少一組）時拒絕
  ✖ 完全沒有學生與在籍文件時拒絕
  ✖ 同一批中學生 ID 重複時拒絕
  ✖ 同一批中在籍 ID 重複時拒絕
  ✖ 同一批中座號重複時拒絕
  ✖ 學生 ID 已存在（不是這次建立）時拒絕
✖ REV-001 名冊收據必須反向驗證所有學生與在籍都在同一批寫入建立
▶ REV-002 收據 intent 必須涵蓋完整業務輸入，且與實際提交一致
  ✖ workspace.bootstrap：displayName
  ✖ allowlist.add：note
  ✖ roster.add：學生姓名
  ✖ schedule.update：periodsByWeekday、reviewTime
  ✖ timetable.update：slots
  ✖ timetableChange.update：changes
  ✖ 同一 operationId、相同版本、不同業務輸入：兩份收據的 intent 不同（M2 才能判定 OPERATION_REUSE_MISMATCH），第二份被拒
✖ REV-002 收據 intent 必須涵蓋完整業務輸入，且與實際提交一致
▶ REV-003 課表格子與調課的結構
  ✖ 同一節次有兩筆調課時拒絕
  ✖ 課表格子缺少科目時拒絕
✖ REV-003 課表格子與調課的結構
▶ REV-004 同一批寫入中封存班級＋修改名冊
  ✖ 封存與新增學生放在同一批時拒絕
  ✖ 封存與停用學生放在同一批時拒絕
✖ REV-004 同一批寫入中封存班級＋修改名冊
▶ REV-005 修訂文件唯一性與欄位清單
  ✖ 同一操作另建 revisions/02（非標準 ID）時拒絕
  ✔ 只建 revisions/02、沒有標準的 revisions/2 時拒絕
  ✖ changedFields 有重複欄位時拒絕
✖ REV-005 修訂文件唯一性與欄位清單
REV-006 platform admin class.create in own workspace: allowed
▶ REV-006 平台管理者的教師能力（待負責人決定；記錄目前行為）
  ✔ 目前：平台管理者可以在自己的空間建班
✔ REV-006 平台管理者的教師能力（待負責人決定；記錄目前行為）
ℹ tests 24
ℹ pass 3
ℹ fail 21
```

## 逐條回覆

### REV-001 — HIGH — roster.add 未反向驗證

- **Root Cause**：學生與在籍各自檢查「自己列在收據中」，但收據不檢查清單中的每一筆都真的寫入；清單也沒有不重複檢查。
- **Reproduction**：缺學生、缺在籍、缺部分名冊、完全沒有附帶文件、學生／在籍／座號重複、指向既有學生——共 8 項，在 Reviewed Head 全部成功（上表）。
- **Fix Plan**（負責人決定 D-40）：縮小批次＋雙向驗證。
  - 收據逐筆 `getAfter` 在籍，核對學生、座號、班級與本次操作；
  - 在籍再 `getAfter` 自己的學生，確認在本次操作中建立、姓名與 items 一致；
  - `studentIds`／`enrollmentIds`／`seatNos` 逐筆對應 items 且 `toSet` 不重複。
- **批次大小（實測）**：1–4 人通過；5 人時收據規則超過每份文件 1000 個運算式。上限定為 **4**，第 5 人以上在第一個條件就被拒。
- **Changed Files**：`firestore.rules`（`maxRosterBatch`、`rosterItemMatch`、`rosterItemOk`、`rcRosterAdd`、enrollments create）、`test/rules/commands.js`、`test/rules/limits.test.js`、`test/rules/roster.test.js`
- **Regression Test**：`review-pr2.test.js` REV-001（10 項，含姓名相同的既有學生與重複學生）；`limits.test.js`（4 人可、5 人拒、30 人分 8 批）；`roster.test.js`（在籍指向未建立的學生被拒）
- **Test Result**：已通過
- **Remaining Risk**：同一班座號與**既有**名冊不重複仍無法由 Rules 檢查（需要讀整個名冊），由 M5 網頁端檢查；只影響主人自己的資料。
- **Resolution Status**：已修正，待複驗

### REV-002 — HIGH — intent 未涵蓋完整業務輸入

- **Root Cause**：課表類命令的 intent 只有路徑鍵；`allowlist.add` 缺 `note`、`workspace.bootstrap` 缺 `displayName`、`roster.add` 缺姓名。相同 `operationId`、不同輸入會產生相同的 intent，M2 無法判定 `OPERATION_REUSE_MISMATCH`。
- **Reproduction**：上表 REV-002 共 7 項，全部重現。
- **Fix Plan**：建立所有命令的 intent 契約（ARCHITECTURE §6.1 表格）；收據逐項比對 intent 與寫入後的目標內容；`roster.add` 的姓名由在籍端以 `in items` 比對。
- **Changed Files**：`firestore.rules`（`receiptCommand`、`rcBootstrap`、`rcAllowlist`）、`test/rules/commands.js`、`docs/ARCHITECTURE.md` §6.1
- **Regression Test**：`review-pr2.test.js` REV-002（8 項）。
  - 每項只改目標內容、修訂仍一致（重算 `changedFields`）、intent 不動，證明拒絕的原因是 intent 比對；
  - 含「同一 operationId、相同版本、不同業務輸入」：兩份 intent 不同，第二份被拒，已存的收據 intent 等於第一份。
- **Test Result**：已通過
- **Remaining Risk**：`OPERATION_REUSE_MISMATCH` 的判定在 M2 資料層實作（比對凍結命令與收據 intent）；M2 須以本表為契約。
- **Resolution Status**：Rules 部分已修正，待複驗；M2 部分未執行

### REV-003 — MEDIUM — 課表格子與調課結構

- **Root Cause**：整學期課表與整天調課各存成一份文件；Rules 沒有迴圈，逐格／逐筆檢查超過 1000 個運算式，只能檢查鍵，同一節次可以有多筆調課。
- **Reproduction**：同節次兩筆調課、格子缺科目，在 Reviewed Head 都成功（上表）。
- **方案比較（實測）**：
  - 以節次為鍵的 map 加完整檢查：只放得下 4–5 筆。
  - 中度檢查：8 筆（10 筆失敗）。
  - 每格／每筆一份文件：完整檢查，含 `classId` 是自己未封存的班。
- **Fix Plan**（負責人決定 D-41）：
  - `timetables/{termId}/slots/{星期-節次}`、`timetableChanges/{date}/periods/{節次}`；
  - 命令改為 `timetableSlot.set`、`timetableChange.set`；
  - 「移除」以 `status: removed` 表示。
- **Changed Files**：`firestore.rules`、`seed/data.js`、`test/rules/commands.js`、`test/rules/schedule.test.js`、`test/rules/happy.test.js`、`test/rules/matrix.test.js`、`test/rules/template.test.js`、`test/rules/identity.test.js`、`test/unit/seed.test.js`、`docs/ARCHITECTURE.md` §4、§4.1.3
- **Regression Test**：
  - `schedule.test.js` 的 `timetableSlot.set`（8 項）、`timetableChange.set`（8 項）；
  - `review-pr2.test.js` REV-003（3 項：同節次只有一份、缺科目、別人的班）。
- **Test Result**：已通過
- **Remaining Risk**：
  - 讀取次數增加：整學期課表＝已填格數，約 25–35 次；
  - 閏年 2 月 29 日由網頁端檢查。
- **Resolution Status**：已修正（資料模型變更經負責人決定），待複驗

### REV-004 — MEDIUM — classActive() 使用 get()

- **Root Cause**：`get()` 讀寫入前狀態；同一批寫入中先封存班級，名冊修改仍看到「未封存」。
- **Reproduction**：封存＋新增學生、封存＋停用學生放在同一批，在 Reviewed Head 都成功（上表）。
- **Fix Plan**：`classActive` 改用 `getAfter()`（只能由 active 變 archived，沒有反向，所以寫入後狀態就足夠）。同一路徑的 `get` 與 `getAfter` 實測合計一次存取，不增加成本。課表與調課的 `classId` 檢查也用同一函式。
- **Changed Files**：`firestore.rules`
- **Regression Test**：`review-pr2.test.js` REV-004（2 項）；`schedule.test.js`（封存後放入課表、調課被拒）
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

### REV-005 — MEDIUM — revisionOk() 唯一性

- **Root Cause**：`int(n)` 讓 `02` 與 `2` 都通過；`changedFields.toSet()` 比較允許重複。
- **Reproduction**：同一操作另建 `revisions/02`、`changedFields` 重複，在 Reviewed Head 都成功；只建 `revisions/02`（沒有標準 ID）已被收據擋下。
- **Fix Plan**：`n == string(no)`；`changedFields.size() == changedFields.toSet().size()`。
- **Changed Files**：`firestore.rules`
- **Regression Test**：`review-pr2.test.js` REV-005（3 項）
- **Test Result**：已通過
- **Remaining Risk**：無已知
- **Resolution Status**：已修正，待複驗

### REV-006 — MEDIUM / Decision — 平台管理者的教師能力

- **Root Cause**：設計未明定。
- **Reproduction**：平台管理者可在自己的空間建班。
- **Decision**：負責人選擇**能力疊加**（D-39）。D-06 解讀為「平台管理者看不到**別人的**班級資料」，ARCHITECTURE §5.1 已補充。
- **Fix Plan**：Rules 不變；補測試明確記錄。
- **Changed Files**：`docs/ARCHITECTURE.md` §5.1、`docs/HANDOFF.md`、`test/rules/review-pr2.test.js`
- **Regression Test**：`review-pr2.test.js` REV-006（2 項：可在自己空間建班；讀寫不到別人的空間）；權限矩陣
- **Test Result**：已通過
- **Remaining Risk**：管理者帳號被盜時，影響範圍包含自己空間的班級資料；由負責人的帳號保護（兩步驟驗證）處理。
- **Resolution Status**：依負責人決定關閉，待複驗

### REV-007 — LOW — 權限測試矩陣

- **Fix Plan**：`test/rules/matrix.test.js`，每一格各自重新 seed。
  - **命令**：9 種空間命令＋3 種管理命令。
  - **身分**：12 種：主人、其他老師、未建班老師、平台管理者、未開通（冒用他人組好的操作）、主人白名單撤銷、主人帳號停用、主人 email 未驗證、主人非 Google 登入、管理者白名單撤銷、管理者帳號停用、未登入。
  - **同批狀態變更**：見 REV-004 與 `review-pr2.test.js`。
- **Test Result**：已通過 144/144
- **Resolution Status**：已完成，待複驗

### REV-008 — LOW — PR metadata

- **發現**：
  - 上一輪回報「基準 `8e4e008`」不正確：分支的 merge-base 實際是 `551b130`（PR #3 的 commit），兩者 tree 相同，所以差異內容一致，但 SHA 宣稱錯誤。
  - GitHub PR 的 `base.sha` 欄位顯示 `048e9e8`（建立 PR 時的值）。
- **Fix**：把 `main` `8e4e008` 合併進本分支（`9a472b7`），merge-base 現為 `8e4e008`；內容與 Reviewed Head 相同（`git diff 45e2cac 9a472b7` 為空）。
- **Resolution Status**：已修正；新 Head 的 PR metadata 與 CI 連結附在 PR 描述

## 突變測試（修正後的規則，逐一移除一條防線後重跑 `npm run test:rules`）

第一次執行有 3 條未被抓到（M1、M3、M8）。原因都是測試被其他規則先擋下，不是 Rules 漏洞：
- M1、M3：姓名不同，先被姓名比對擋下；
- M8：修訂的 `changedFields` 沒有一起改。

補上精準的測試後重跑這 3 條，全部被抓到。

```text
M0 | owner(w) 不檢查 ownerUid | 失敗測試數 42 | 被抓到
M1 | REV-001 在籍不檢查學生於本操作建立 | 失敗測試數 0 | 未被抓到
M2 | REV-001 收據不核對第 2 筆 | 失敗測試數 1 | 被抓到
M3 | REV-001 studentIds 不檢查重複 | 失敗測試數 0 | 未被抓到
M4 | REV-001 seatNos 不檢查重複 | 失敗測試數 1 | 被抓到
M5 | REV-004 classActive 改回 get() | 失敗測試數 2 | 被抓到
M6 | REV-005 不要求標準修訂 ID | 失敗測試數 1 | 被抓到
M7 | REV-005 changedFields 不檢查重複 | 失敗測試數 1 | 被抓到
M8 | REV-002 schedule intent 不比對 reviewTime | 失敗測試數 0 | 未被抓到
M9 | REV-002 allowlist.add 不比對 note | 失敗測試數 1 | 被抓到
M10 | REV-002 bootstrap 不比對 displayName | 失敗測試數 1 | 被抓到
M11 | REV-003 課表／調課不檢查班級存在且未封存 | 失敗測試數 3 | 被抓到
M12 | REV-003 調課 period 不比對路徑 | 失敗測試數 1 | 被抓到
M13 | REV-003 格子鍵不限範圍 | 失敗測試數 1 | 被抓到
M14 | D-38 網頁可重新加入已撤銷的平台管理者 | 失敗測試數 1 | 被抓到
```

補測試後重跑：M1、M3、M8 各有 1 項測試失敗（被抓到）。**結果**：15/15 被抓到（只經人工檢視：突變以腳本逐條套用，未納入 CI）。

## Rules 存取上限驗證（Emulator 實測）

| 項目 | 結果 |
|---|---|
| 一個請求存取不同文件 | 20 份可、21 份拒 |
| 單一文件請求 | 10 份可、11 份拒 |
| 批次中每份文件 | 同一文件規則 11 次 `get` 被拒（10 次上限也適用於批次中的每個操作） |
| 同一路徑 `get`＋`getAfter` | 合計 1 次 |
| 同一路徑 `exists`＋`get` | **分開計算 2 次**；因此 `allowed`／`activePrincipal`／`owner` 改為只用 `get` |
| 運算式 | 每份文件 1000 個；`roster.add` 4 人可、5 人超過 |

人工計數（只經人工檢視）：
- `roster.add` 4 人：請求 9＋8＝17 ≤ 20；收據 4＋4＝8 ≤ 10；在籍 6 ≤ 10。
- 調整座號：收據 7 ≤ 10。
- 停用帳號：目標 6 ≤ 10。
- 課表格子與調課：各 5 ≤ 10。

**未執行**：正式環境的上限與行為（Emulator ≠ 正式環境，Q-09 之後）。

## Rules 測試原始輸出

見 `docs/reviews/PR2-rules-output.txt`（308 項，0 失敗；有效寫入沒有任何「maximum of 1000 expressions」記錄）。

## 負責人確認

- **D-38**（白名單 `platformAdmin` 雙重標記）與第一次登入不能先讀收據的例外：審查者原則同意，**負責人 2026-12-01 正式確認**。

## 第 2 輪：最終增量複驗（2026-12-01）

- **Reviewed Head**：`d5b70d400b46e5ae86054ee75cce2cb95d6ea139`；Base `8e4e008`；CI merge `e1b7fa0`；CI run 46555912369
- **Verdict**：CONDITIONAL APPROVAL；Merge Gate：待文件收尾
- **REV-001～008**：全數 CLOSED（REV-002 僅限 M1 Rules 範圍；M2 的 `OPERATION_REUSE_MISMATCH` 列入 HANDOFF §4.1 Gate）

| # | 要求 | 處理 | 檔案 | 狀態 |
|---|---|---|---|---|
| REV-009 | 依 D-39 修正與「能力疊加」衝突的現行描述 | SPEC §4.1 M1 頁與 §5 第 3 項；ARCHITECTURE §4 第 4 點、§5.1、§9 seed 表；`firestore.rules` 開頭註解；HANDOFF D-04／D-06 加註 D-39 補充（決定紀錄保留原文）。授權邏輯未修改 | `docs/SPEC.md`、`docs/ARCHITECTURE.md`、`docs/HANDOFF.md`、`firestore.rules`（只有註解） | 已修正，待最終核對 |
| REV-010 | M2、M5 名冊分批 Gate | HANDOFF §4.1：分批、逐批版本、座號檢查、穩定 operationId、部分完成、收據查詢、安全續傳、E2E 注入驗收 | `docs/HANDOFF.md` | 已建立 Gate |
| REV-011 | M4 課表解析 Gate | HANDOFF §4.1：跨學期參照、封存班級、有效節次、調課撤回、日曆與補課日 | `docs/HANDOFF.md` | 已建立 Gate |
| REV-012 | M2、M4 多格課表逐筆寫入 Gate | HANDOFF §4.1：逐格受控寫入、部分成功、結果未確認、安全重送 | `docs/HANDOFF.md` | 已建立 Gate |
| — | 保留 M2 完整命令比對、`OPERATION_REUSE_MISMATCH`、回應遺失、版本衝突 | HANDOFF §4.1「M2 共同」 | `docs/HANDOFF.md` | 已建立 Gate |

**未修改**：測試名稱 `identity.test.js`「拒絕：平台管理者讀取任何空間資料」實際只測其他老師的空間。依本輪「只改文件與註解」的限制保留原字串，留待 M2 時一併更正。

