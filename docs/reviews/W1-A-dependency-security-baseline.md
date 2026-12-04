# W1-A 相依套件安全基線（M6-01，G-5／D-70 初步分析）

> 日期：2026-12-04　｜　基線：`main` `8d3a11b`　｜　Node.js v22.23.5（本機；CI 為 Node 22）　｜　分析者：Claude（唯讀）
> 本文件只做分析與紀錄；**沒有**修改 `package.json`、`package-lock.json`、SDK 或建置設定，**沒有**執行 `npm audit fix`。
> 最終安全驗收在 M6-06；RC 前須完成處置，或對有證據的剩餘風險取得負責人正式決定（D-70）。

## 1. 摘要

| 項目 | 結論 |
|---|---|
| `npm audit --omit=dev` 回報 | 4 項 high，實際上是**一個**有漏洞的套件（`@grpc/grpc-js 1.9.16`）沿相依鏈計算：`@grpc/grpc-js` → `@firebase/firestore` → `@firebase/firestore-compat` → `firebase`（後三項是 metavulnerability，本身沒有獨立的公告） |
| 實際公告 | 2 份：GHSA-m9gg-hp2v-232j（high，CVSS 7.4）、GHSA-f596-whhp-79r4（low，CVSS 3.7）；兩份都是 **gRPC 伺服器端**的問題 |
| 正式瀏覽器建置 | **不包含** `@grpc/grpc-js` 的任何模組（以實際建置的模組清單證明，§4） |
| Node.js（測試、資料層） | Rules 與資料層測試使用 Node 版 `@firebase/firestore`，會載入 1.9.16，但只當 **gRPC 用戶端**連到本機 Emulator；沒有建立 gRPC 伺服器（§5） |
| 其他 grpc-js | `firebase-admin`、`firebase-tools` 帶入的是 1.14.7，**不在**受影響範圍（公告範圍 `<1.13.6` 與 `>=1.14.0 <1.14.5`） |
| 上游修補 | 目前最新的 `firebase` 13.4.0（已安裝）、`@firebase/firestore` 4.20.0 仍宣告 `@grpc/grpc-js: "~1.9.0"`；公告列出的修補版只有 1.13.6、1.14.5，**沒有 1.9.x 的修補** |
| `npm audit` 建議的修正 | 「`firebase` 9.14.0（major）」＝**降版**到舊的大版本，不可採用 |
| 初步判斷 | 依目前證據，兩份公告的受影響路徑（伺服器端）在本專案的瀏覽器與 Node 執行入口都**不可達**；但這是 Claude 的分析，不是負責人的風險決定。RC 前須由負責人決定處置（§7） |

## 2. 實際相依鏈（原始輸出）

`npm ls @grpc/grpc-js --all`（版本前的 `@` 改成空白，避免儲存庫安全檢查誤判為 email；原始輸出在送審證據包）：

```text
classroom-management 0.0.0
+-- firebase-admin 14.5.1
| `-- @google-cloud/firestore 9.4.1
|   +-- @google-cloud/firestore-api 0.7.1
|   | `-- google-gax 6.17.0
|   |   `-- @grpc/grpc-js 1.14.7 deduped
|   `-- google-gax 6.17.0
|     `-- @grpc/grpc-js 1.14.7 deduped
+-- firebase-tools 15.37.0
| +-- @google-cloud/cloud-sql-connector 1.13.1
| | +-- @google-cloud/sql 0.32.0
| | | `-- google-gax 6.17.0
| | |   `-- @grpc/grpc-js 1.14.7 deduped
| | `-- @grpc/grpc-js 1.14.7
| `-- @google-cloud/pubsub 5.3.1
|   `-- google-gax 5.0.8
|     `-- @grpc/grpc-js 1.14.7 deduped
`-- firebase 13.4.0
  `-- @firebase/firestore 4.20.0
    `-- @grpc/grpc-js 1.9.16
```

- 直接相依（`package.json`）：`firebase` ^13.4.0（dependencies）；`firebase-admin` ^14.5.1、`firebase-tools` ^15.37.0、`@firebase/rules-unit-testing` ^6.0.0（devDependencies）。
- `@grpc/grpc-js` 是間接相依。實際解析：`@firebase/firestore` 的 `require.resolve('@grpc/grpc-js')` ＝ `node_modules/@firebase/firestore/node_modules/@grpc/grpc-js`（1.9.16）；根目錄的 `node_modules/@grpc/grpc-js` ＝ 1.14.7。

`npm audit --omit=dev --json` 的 metadata：`{"high":4,"total":4}`；各項（摘錄）：

| 套件 | 嚴重度 | 直接相依 | 經由 | npm 建議的修正 |
|---|---|---|---|---|
| `@grpc/grpc-js` | high | 否 | GHSA-m9gg-hp2v-232j（`<1.13.6`）、GHSA-f596-whhp-79r4（`<1.13.6`） | `firebase 9.14.0`（major） |
| `@firebase/firestore` | high | 否 | `@grpc/grpc-js` | 同上 |
| `@firebase/firestore-compat` | high | 否 | `@firebase/firestore` | 同上 |
| `firebase` | high | 是 | `@firebase/firestore`、`@firebase/firestore-compat` | 同上 |

`npm audit`（含 devDependencies）另有 2 項 high（`@firebase/rules-unit-testing` 經由 `firebase`；`tar` ≤8.0.1）與 14 項 moderate（`firebase-tools` 的相依：`glob`、`minimatch`、`uuid`、`gaxios`、`@opentelemetry/core` 等），都只在開發工具；**本文件只分析 G-5 指定的 grpc-js**，其餘列入 M6-06 的完整清冊。

原始 JSON 與 `npm ls` 輸出見 M6-01 送審證據包。

## 3. 安全公告

來源：GitHub Advisory 頁面（2026-12-04 讀取；GitHub 的全域 advisory API 與 OSV 在本工作環境被擋，改讀公開頁面），並與 `npm audit` JSON 的欄位交叉核對（標題、CWE、CVSS、範圍一致）。

| 項目 | GHSA-m9gg-hp2v-232j | GHSA-f596-whhp-79r4 |
|---|---|---|
| 標題 | In certain configurations, `getAuthContext` can return unauthorized certificates as though they were authorized | The server transmits some error messages thrown by method handlers to the client in status messages |
| CVE（頁面所示） | CVE-2026-101916 | CVE-2026-101915 |
| 嚴重度 | High，CVSS 7.4（AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N），CWE-295 | Low，CVSS 3.7（AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:N/A:N），CWE-550 |
| 受影響版本 | `<1.13.6`、`>=1.14.0 <1.14.5` | `<1.13.6`、`>=1.14.0 <1.14.5` |
| 修補版本 | 1.13.6、1.14.5（頁面沒有列出 1.9.x 等其他修補線） | 1.13.6、1.14.5 |
| 受影響路徑 | **伺服器憑證**以 `requireClientCertificate: false` 建立時，`getAuthContext` 的回傳值不區分已授權與未授權的用戶端憑證；應用程式以該值做驗證時受影響（另提到 `@grpc/grpc-js-xds` 的 RBAC 設定） | **伺服器**的 method handler 丟出錯誤時，錯誤訊息被放進回給用戶端的狀態訊息；影響「以 `@grpc/grpc-js` 執行伺服器」的使用者 |
| 利用條件 | 本機執行 gRPC 伺服器、關閉用戶端憑證要求、且以 `getAuthContext` 做授權 | 本機執行 gRPC 伺服器、handler 的錯誤訊息含敏感資料 |
| 緩解（公告） | 把 `requireClientCertificate` 設為 `true` | 在 handler 加上層的錯誤處理，移除敏感資訊 |

## 4. 正式瀏覽器建置

- `@firebase/firestore 4.20.0` 的 `package.json`：`exports["."].browser.import` ＝ `./dist/index.esm.js`；`exports["."].node.import` ＝ `./dist/index.node.mjs`。
- 瀏覽器入口的外部 import（`index.esm.js`、`common-C7fSmnBW.esm.js`）：`@firebase/app`、`@firebase/component`、`@firebase/logger`、`@firebase/util`、`@firebase/webchannel-wrapper/bloom-blob`、`@firebase/webchannel-wrapper/webchannel-blob`、`re2js`、`tslib`——**沒有** `@grpc/*`。瀏覽器傳輸是 WebChannel。
- Node 入口（`common-leYbMIxr.node.mjs`）才 import `@grpc/grpc-js` 與 `@grpc/proto-loader`。
- **實際建置的模組清單**：以暫存設定（只在 scratchpad，未提交）沿用專案的 `vite.config.js` 執行正式建置，並在 `generateBundle` 列出每個 chunk 的模組。產物檔名與正式建置相同（`index-DaVr2rsf.js` 706.00 KB／gzip 215.30 KB、`browser-l0CU67hV.js` 66.61 KB／gzip 18.86 KB），表示內容相同：
  - `assets/index-DaVr2rsf.js`：56 個模組；套件 `@firebase/util`、`@firebase/component`、`@firebase/logger`、`idb`、`@firebase/app`、`@firebase/auth`、`firebase`、`@firebase/webchannel-wrapper`、`tslib`、`re2js`、`@firebase/firestore`（只有 `dist/index.esm.js` 與 `dist/common-C7fSmnBW.esm.js`）。
  - `assets/browser-l0CU67hV.js`：45 個模組；`read-excel-file`、`fflate`、`worker-f`。
  - 含 `grpc` 的模組數：**0**。
- 產物中出現的 `grpc` 字樣只有設定名稱 `grpcFlowControlWindow`（Firestore 設定物件的屬性），不是 gRPC 程式碼。依指令，這不是唯一證據；主要證據是上面的模組清單與入口解析。

## 5. Node.js 與開發環境

| 執行入口 | 使用的 Firestore／grpc | 1.9.16 的用途 | 公告路徑 |
|---|---|---|---|
| Rules 測試（`test/rules/*`，`@firebase/rules-unit-testing`） | `firebase/firestore` Node 版 → 1.9.16 | gRPC **用戶端**連 `127.0.0.1:8080` 的 Emulator | 不可達（沒有 gRPC 伺服器） |
| 資料層測試（`test/data/submit`、`review-pr4`、`measure-30-r1/r2` 等） | 同上 | 用戶端 | 不可達 |
| E2E（Playwright）與 `seed/load.mjs` | 瀏覽器端用正式／測試建置（WebChannel）；Node 端的伺服器核對用 `firebase-admin` → 1.14.7 | — | 1.14.7 不受影響 |
| `firebase-tools`（Emulator 啟動） | Firestore Emulator 是 Java（`cloud-firestore-emulator-v1.22.0.jar`）；CLI 的 Node 相依用 1.14.7 | — | 不受影響 |
| 單元測試（`test/unit/*`） | 不直接 import `firebase/firestore` 的 Node 版（模擬的資料層） | — | — |
| CI | 與本機相同的三個 job | 同上 | 同上 |

Node 版 Firestore 對 grpc-js 的使用（`common-leYbMIxr.node.mjs`）：`grpc.loadPackageDefinition(...)`、`new grpc.Metadata`、用戶端憑證——沒有建立 `Server`、沒有 `getAuthContext`、沒有 `requireClientCertificate`。

**限制**：瀏覽器不受影響不代表所有 Node 環境不受影響；以上只涵蓋本專案現有的執行入口。若日後新增 Node 伺服器（例如自訂的 gRPC 服務），須重新評估。

## 6. 修補候選與相容性

| 方案 | 說明 | 風險 | 結論 |
|---|---|---|---|
| A. 等上游 | 等 `@firebase/firestore` 改用 ≥1.13.6 或 ≥1.14.5 | 時間不確定 | 建議持續追蹤（M6-06 再查一次最新版） |
| B. `overrides` 強制 grpc-js ≥1.14.5 | 修改 `package.json`／lockfile，跨越 `~1.9.0` 的宣告範圍 | Node 版 Firestore 與新版 grpc-js 的相容性未驗證；影響 Rules／資料層測試的執行入口 | 若採用＝**L3 修正 PR**（相依與 SDK 行為），須全套回歸；目前不建議 |
| C. `npm audit fix --force` | 會降到 `firebase 9.14.0` | 破壞性降版 | **不可採用** |
| D. 有證據的風險接受 | 依 §4、§5 的不可達證據，由負責人正式接受，並在 Q-09／M6-06 重新確認 | 需要負責人決定 | 建議作為 RC 前的處置候選 |

本次沒有發現明確可利用的重大風險；不需要提前中斷 M6-01。

## 7. 尚待確認

1. M6-06 時重新執行 `npm audit`、`npm view firebase version`、`npm view @firebase/firestore@latest dependencies`，確認是否已有上游修補。
2. 負責人在 RC 前決定採用方案 A／B／D（D-70）。
3. devDependencies 的其他漏洞（`tar` 等）完整清冊與影響（M6-06）。
4. GitHub 全域 advisory API 與 OSV 在本環境無法使用；公告內容依公開頁面與 `npm audit` 交叉核對。
