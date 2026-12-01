# PR #6 M3 登入與帳號：最終審查紀錄與合併

| 項目 | 值 |
|---|---|
| PR | https://github.com/hsuanyu9503/Classroom-management/pull/6 （MERGED 2026-12-01） |
| 風險等級 | L3 |
| Final Reviewed Head | `95b3e62e1e5fc716e6c1c4fd341716cefd37b349` |
| Base | `83d3196fabe7abb167438c95bd0277b7c17aa705` |
| Reviewed CI | run 46645848815（三個 job 通過；merge `1144968cd21c6f04c1b661ed66d714869ac7a18b`） |
| 審查結論 | ChatGPT 第 3 輪：**APPROVED**，Code Review Merge Gate OPEN |
| 負責人 | 決策確認（D-45～D-52）與合併授權：2026-12-01 |
| 合併 | merge commit `8430cf6d299c1ca01168373777ce1cd19c2eb590`（parents `83d3196`、`95b3e62`；`main` tree 與 Reviewed Head 相同） |
| 合併後 CI | `main` push run 46650012664：三個 job 通過（單元 225、Rules 348、資料層 47、E2E 74、正式建置負向與測試建置正向檢查、安全檢查） |

## 審查歷程

| 輪 | Reviewed Head | 結論 | 回覆 |
|---|---|---|---|
| 1 | `9344ab8` | REQUEST CHANGES：REV-022～031（阻擋 022～026），REV-032 建議 | `PR6-review-1.md` |
| 2 | `e4a9b42` | REQUEST CHANGES：REV-022、025～029 CLOSED，REV-032 ACCEPTED；剩 REV-023-R2-A／B、024-R2-A／B、030-R2、031-R2 | `PR6-review-2.md` |
| 3 | `95b3e62` | **APPROVED** | 本檔 |

## 問題關閉清冊

| 問題 | 狀態 |
|---|---|
| REV-022～031 | CLOSED |
| REV-032 | ACCEPTED |
| REV-023-R2-A／B、REV-024-R2-A／B、REV-030-R2、REV-031-R2 | CLOSED |
| REV-021（正式與測試建置隔離） | PASS |
| REV-013-R3（M3 登入生命週期 Gate） | PASS |

## 審查證據（審查者的範圍）

- 核對 GitHub PR Metadata、增量變更、CI run 與三個 job；
- 以 Node.js v22.16.0、注入式 mock 與 Firebase 模組解析支架獨立重跑工作階段與 P4 相關單元測試 54/54（含第 2 輪新增 12 項）；第 2 輪測試套回 `e4a9b42` 為 9 項失敗、3 項通過；
- **審查者未獨立重跑**完整 Emulator、Playwright 或正式 OAuth（這些只有 CI 結果）。

## 負責人決策（2026-12-01）

D-45～D-52（`docs/HANDOFF.md` §3.1）。審查暫用編號對照：C-1＝D-45、C-2＝D-46、C-3＝D-47、C-4＝D-48、C-5＝D-49、C-6＝D-50、C-7＝D-51、R-01＝D-52。

## 已知限制（接受）

- A→B→C 的精確競爭時序只有確定性 mock 證據；
- Firebase Auth 跨分頁登出的剩餘風險（D-52），列入正式環境演練；
- Google 彈出視窗的實際流程沒有自動化測試（Auth Emulator 需要 `apis.google.com`）；
- 正式環境未執行（Q-09 之後）。

## 後續 Gate（保留）

REV-010（名冊分批與部分完成）、REV-011（課表、調課與學期日期）、REV-012（每格課表操作凍結與序列執行）、REV-020（名冊所有入口的重複辨識）、D-44（重複匯入策略）。M4、M5 的操作與序列必須沿用 M2 的受控寫入與 M3 的工作階段安全邊界（操作綁定 uid／epoch）。M4 開工前先確認 D-42。
