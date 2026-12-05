# W1-A 相依套件安全基線（M6-01，G-5／D-70 初步分析）

> 日期：2026-12-04　｜　基線：`main` `8d3a11b`　｜　Node.js v22.23.5（本機；CI 為 Node 22）　｜　分析者：Claude（唯讀）
> 本文件只做分析與紀錄；**沒有**修改 `package.json`、`package-lock.json`、SDK 或建置設定，**沒有**執行 `npm audit fix`。
> 最終安全驗收在 M6-06；RC 前須完成處置，或對有證據的剩餘風險取得負責人正式決定（D-70）。
>
> **D-70 方案 A（A＋D 分階段，負責人 2026-12-04 正式確認，PR #17 第 1 輪）**：維持現有 Firebase SDK、追蹤上游修補、不立即採用 overrides、不執行 `npm audit fix --force`、RC 前重新分析並決定。**這是處置策略，不是剩餘風險接受**；目前狀態 **OPEN — MONITORING / RC SECURITY DISPOSITION PENDING**（不是 FIXED，也不是 OWNER ACCEPTED）。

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
| 初步判斷 | 依目前證據，兩份公告的受影響路徑（伺服器端）在本專案的瀏覽器與 Node 執行入口都**不可達**；但這是 Claude 的初步可達性分析，不是負責人的風險決定，也不代表所有漏洞已修正、所有 Node 路徑已完整驗證或正式環境沒有其他風險。RC 前依 §8 處置 |
| 完整 audit（含 devDependencies；§2.1、§7） | 6 high、14 moderate、0 critical（共 20）：production 的 4 項（grpc-js 鏈）＋ `@firebase/rules-unit-testing`（經由 `firebase` 的 metavulnerability）＋ **`tar` 7.5.24**（19 份公告，`firebase-tools` 與 `node-gyp` 帶入，只在開發與 CI） |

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

### 2.1 第 1 輪補充：完整 audit 重新執行（2026-12-04T03:30:29Z）

- 環境：Node v22.23.5、npm 10.9.9、`main` `8d3a11b`（lockfile 與第一版相同，數量沒有改變；第一版的輸出保留在第一版證據包）。
- 相依數（`npm audit` metadata）：prod 126、dev 763、optional 84，共 888。
- 原始輸出：`PR17-r1-npm-audit-all.json`（`npm audit --json`）、`PR17-r1-npm-audit-prod.json`（`npm audit --omit=dev --json`）。

| 套件（安裝版本） | 嚴重度 | 範圍 | 直接相依 | 直接公告 | 相依鏈 |
|---|---|---|---|---|---|
| `@grpc/grpc-js` 1.9.16 | high | prod | 否 | GHSA-m9gg-hp2v-232j（high 7.4）、GHSA-f596-whhp-79r4（low 3.7） | `firebase` → `@firebase/firestore` → `@grpc/grpc-js` |
| `@firebase/firestore` 4.20.0 | high | prod | 否 | 無（metavulnerability） | 經由 grpc-js |
| `@firebase/firestore-compat` | high | prod | 否 | 無（metavulnerability） | 經由 `@firebase/firestore` |
| `firebase` 13.4.0 | high | prod | 是 | 無（metavulnerability） | 經由上兩項 |
| `@firebase/rules-unit-testing` 6.0.0 | high | dev | 是 | 無（metavulnerability） | 經由 `firebase`；npm 建議的「修正」是降到 2.0.7（major，不可採用） |
| `tar` 7.5.24 | high | dev | 否 | 19 份（§7.1） | `firebase-tools` → `tar`；`firebase-tools` → `superstatic` → `re2` → `node-gyp` → `tar` |

14 項 moderate 全部在 `firebase-tools` 的相依（dev）：`@opentelemetry/core`（GHSA-8988-4f7v-96qf）、`glob`（GHSA-3g3m-2fjr-6pw4）、`minimatch`（GHSA-g3hv-75wg-m249、GHSA-c859-jr93-m5j4）、`uuid`（GHSA-w5hq-g745-h8pq），以及經由它們的 `@google-cloud/pubsub`、`archiver`、`archiver-utils`、`exegesis`、`gaxios`、`gcp-metadata`、`google-gax`、`rimraf`、`zip-stream`、`firebase-tools`（metavulnerability）。npm 對多數建議的修正是 `firebase-tools` 13.11.2（major 降版，不可採用）。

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

**第 1 輪補充（執行入口清冊）**：

| 入口 | 命令 | 會載入的相關套件 |
|---|---|---|
| CI（三個 job 都有） | `npm ci`（執行套件的 install script） | `re2` 的 install script：先下載預先編譯的二進位（`install-from-cache`），失敗才 `node-gyp rebuild`（會用 `tar` 解開從 nodejs.org 下載的 Node 標頭檔） |
| CI Lint・單元・建置 | `check:safety`、`lint`、`test:unit`、`build`、`check:bundle`、`build:e2e`、`check:bundle:e2e` | 瀏覽器建置（WebChannel，不含 grpc）；單元測試不載入 Node 版 Firestore |
| CI Emulator | `firebase emulators:exec`（`test:emulator-smoke`、`test:rules`、`test:data`） | `firebase-tools`（CLI；Firestore Emulator 是 Java）；測試以 Node 版 Firestore（grpc-js 1.9.16）**當用戶端**連本機 Emulator |
| CI E2E | `firebase emulators:exec` ＋ `seed/load.mjs` ＋ Playwright | `firebase-admin`（grpc-js 1.14.7，不受影響）；瀏覽器端是建置後的程式 |
| 本機開發 | `npm run dev`、`npm run emulators` | 同上 |
| 動態載入 | 原始碼有兩個動態 import：`read-excel-file/browser`（正式建置的獨立 chunk，§4 的模組清單）與 `main.js` 的 `./testing/e2e-hooks.js`（只在測試建置；正式建置以 REV-021 的 `check:bundle` 確認不含注入模組） | 不含 grpc 或 tar |

`firebase-tools` 15.37.0 只有 `deploy/apphosting/util.js` 使用 `tar`（`tar.create`，打包上傳）；本專案不部署（CLAUDE.md），這個路徑不會執行。

## 6. 修補候選與相容性（grpc-js）

| 方案 | 說明 | 風險 | 結論 |
|---|---|---|---|
| A. 等上游 | 等 `@firebase/firestore` 改用 ≥1.13.6 或 ≥1.14.5 | 時間不確定 | 建議持續追蹤（M6-06 再查一次最新版） |
| B. `overrides` 強制 grpc-js ≥1.14.5 | 修改 `package.json`／lockfile，跨越 `~1.9.0` 的宣告範圍 | Node 版 Firestore 與新版 grpc-js 的相容性未驗證；影響 Rules／資料層測試的執行入口 | 若採用＝**L3 修正 PR**（相依與 SDK 行為），須全套回歸；目前不建議 |
| C. `npm audit fix --force` | 會降到 `firebase 9.14.0` | 破壞性降版 | **不可採用** |
| D. 有證據的風險接受 | 依 §4、§5 的不可達證據，由負責人正式接受，並在 Q-09／M6-06 重新確認 | 需要負責人決定 | 建議作為 RC 前的處置候選 |

本次沒有發現明確可利用的重大風險；不需要提前中斷 M6-01。

## 7. 開發環境的 high 項目（第 1 輪補充）

### 7.1 `tar` 7.5.24

- 來源：`firebase-tools` 15.37.0 宣告 `tar: ^7.5.21`；`node-gyp` 13.1.0 宣告 `tar: ^7.5.7`（`re2` 1.27.2 的後備編譯）。`package-lock.json`：`node_modules/tar` 7.5.24、`dev: true`。
- 公告（19 份，多數範圍 `<8.0.0`，其中一份 `<8.0.2`）：符號連結與路徑逃逸（GHSA-mhqm-9wj8-w7r4、GHSA-jmj2-9c5q-vw73、GHSA-hqgx-p3r3-2cfg、GHSA-gvrf-jx37-rjv5、GHSA-6wwr-g865-f46r、GHSA-4pf9-5fpx-xmr6、GHSA-3wwj-8j6r-q339）、PAX／標頭解析差異與注入（GHSA-rgjp-p5j7-w36x、GHSA-qv2w-fc3h-pm27、GHSA-p96f-8xj2-g85p（moderate）、GHSA-mpg7-vg3p-wc3m、GHSA-ffhw-4r4q-5cwv、GHSA-wpwg-r92p-fjjh）、資源耗盡與死結（GHSA-25mm-r35j-6hgm、GHSA-98v3-7xjr-fg83、GHSA-7c32-79xj-j3jp、GHSA-72fp-85cc-g945、GHSA-xm6h-2993-3ch9、GHSA-9hmx-4f52-v64x）。全部是**解開（或解析）不受信任的 tar 檔**時的問題；`npm audit` JSON 中這些公告沒有 CVSS 分數（顯示 0）。
- 受影響功能與路徑：
  - `firebase-tools`：只有 App Hosting 部署**建立** tar（`tar.create`），本專案不部署 → 不執行。
  - `node-gyp`：`re2` 的預先編譯二進位下載失敗時，`node-gyp rebuild` 會下載並**解開** Node 標頭檔（nodejs.org，HTTPS）→ 只在 `npm ci`／`npm install` 的後備路徑。
- 不受信任的外部輸入：本專案沒有任何程式解開使用者提供的 tar 檔；唯一可能的解開來源是官方下載（供應鏈層級的風險）。
- CI 與開發機：只有安裝階段可能執行；不在測試或建置流程中解開外部 tar 檔。
- 初步風險分類：**低（初步）**；不需要立即處置；不影響正式網站。〔PR #17 收尾補充〕這是初步分類，**不是完整的不可達證明**：
  - `node-gyp` 的下載來源可以由環境變數 `NODEJS_ORG_MIRROR` 或 npm 設定 `disturl`／`dist-url`／`tarball` 改變（`node-gyp/lib/process-release.js`、`configure.js`）；`re2` 也接受 `RE2_DOWNLOAD_MIRROR` 等環境變數。開發機或 CI 若設定了這些值，解開的 tar 檔可能來自其他來源。
  - 因此不能只說「需要上游來源被入侵才會觸發」；風險取決於開發機與 CI 的環境設定與網路。目前 `ci.yml` 沒有設定這些變數（M6-06 再核對開發機與 CI）。
  - `firebase-tools` 的 App Hosting 建立路徑、`node-gyp` 的安裝與後備編譯路徑、下載來源與環境變數、CI 與開發機、供應鏈風險，都保留到 M6-06 重新分析。
- 修補候選：修補版是 `tar` 8.x（最新 8.1.2），但 `firebase-tools` 與 `node-gyp` 都宣告 `^7`，**沒有範圍內的修補**；npm 標示 `fixAvailable: true`，但實際上需要跨大版本（overrides），等同 grpc-js 的方案 B（L3），目前不採用。M6-06 再查 `firebase-tools`／`node-gyp` 是否改用 tar 8。

### 7.2 `@firebase/rules-unit-testing` 6.0.0

metavulnerability（經由 `firebase` 的 grpc-js），只在 Rules 測試使用；分析同 §5（Node 版 Firestore 當用戶端連本機 Emulator）。npm 建議降到 2.0.7（major），不可採用。

### 7.3 moderate 項目

全部在 `firebase-tools` 的開發相依（§2.1）；本專案只用 `firebase-tools` 啟動 Emulator（不部署、不使用 Pub/Sub、App Hosting、Extensions）。M6-06 的完整清冊逐項確認；目前沒有發現影響正式網站或需要立即處置的項目。

## 8. A＋D 分階段處置契約（D-70 方案 A）

| 階段 | 內容 |
|---|---|
| M6-01（本 PR） | 初步分析、完整清冊、安全分類；不修改 SDK、lockfile 或套件設定 |
| M6-02～M6-05 | 保留現有 SDK；若收到上游修補資訊，先提出影響分析與候選修正方案；未經授權不變更 |
| M6-06 | 重新核對 `npm audit`、最新官方公告、`firebase`、`@firebase/firestore`、`@grpc/grpc-js`、`tar`、可用的修補版本、正式建置模組與實際執行路徑、CI／開發環境風險。有合適修補＝提出最小修正方案與 L3 回歸，另行授權；仍無合適修補＝提出剩餘風險、不可達證據、限制、緩解措施與適用期限，等待負責人正式決策 |

目前狀態：**OPEN — MONITORING / RC SECURITY DISPOSITION PENDING**。

## 9. 尚待確認

1. M6-06 時重新執行 `npm audit`、`npm view firebase version`、`npm view @firebase/firestore@latest dependencies`，確認是否已有上游修補。
2. 負責人在 RC 前決定採用方案 A／B／D（D-70）。
3. devDependencies 的其他漏洞（`tar` 等）完整清冊與影響（M6-06）。
4. GitHub 全域 advisory API 與 OSV 在本環境無法使用；公告內容依公開頁面與 `npm audit` 交叉核對。
