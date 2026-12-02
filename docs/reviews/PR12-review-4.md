# PR #12 第 4 輪獨立複驗：結論與負責人決策紀錄

- Reviewed Head：`39d2685a1512b982ca1cf9a15ab02b3d9eeb056d`（Base `d0af597`，CI Merge `82f9976`，CI run 46792595541，三個 job success）
- 審查結論：**CONDITIONAL APPROVAL**；核准只限 Reviewed Head `39d2685`。合併須等待負責人另行授權；Head、Base 或 CI 證據改變時，須重新核對差異與必要測試。

## 已通過

- REV-033、034、035、037、038、040、041：CLOSED；REV-042：ACCEPTED。
- REV-036-R2-A／B、REV-036-R3-C1、REV-036-R3-C2（原始反例）、REV-040-R2：CLOSED。
- REV-011、REV-012、REV-013-R3（M4 接入部分）、REV-014、REV-021：PASS。
- REV-039：DEFERRED — OWNER ACCEPTED — DATA ENABLEMENT GATE（HANDOFF §4.1 DATA-HOL-115）。
- REV-043：保留至 W1-B／W1-C。

## REV-036-R4-C3｜同月份多日期的重新讀取（未修正、未關閉）

- **問題**：`web/src/ui/reread-targets.js` 中，`calendarDay.set` 的目標以月份為 id；`targetsOfAll` 依 id 去重時只保留第一個命令的單日讀取鍵；`rereadStatus` 以「任一鍵讀到」判斷。
- **審查的獨立反例**：以 `calendarDaySet` 建立 2026-10-10、2026-10-25 兩個命令，只提供 `day:ws_a:2026-10-10` 為 ok，結果是 `state=ok`、`pending=0`、`total=1`，但 10/25 還沒有重新讀取。
- **影響**：只影響尚未啟用的國定假日批次匯入（同月份多筆日期）。不影響手動單日設定、多格課表、寫入、收據、版本、權限與帳號隔離。不是已證實的錯誤寫入或資料外洩。
- **負責人決策（2026-12-02）**：延後，併入 DATA-HOL-115 的強制啟用 Gate（HANDOFF §4.1 DATA-HOL-115 第 9 點），在此之前不在 M4 修正：
  - `verified` 維持 false；官方資料核對、本項修正與回歸測試都通過之前，不得啟用批次匯入；
  - 以獨立 PR 交付；
  - M5 不得直接沿用「群組去重後任一鍵讀到即算」的判斷。
- **狀態**：DEFERRED（併入 DATA-HOL-115）。**不是** FIXED、CLOSED 或 PASS。

## 本次收尾

- 只更新文件：HANDOFF（M4 狀態、REV-011／REV-012 PASS、DATA-HOL-115 第 9 點與 M5 注意事項、交接紀錄）、ARCHITECTURE §6.4（已知限制），以及本文件。
- 沒有程式、測試、Rules 或設定變更。
- 保留的後續契約與 Gate：REV-010、REV-020、D-44、REV-043、DATA-HOL-115、D-52、Q-09。
