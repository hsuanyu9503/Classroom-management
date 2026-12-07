# Classroom Management（Classroom Manager 新版）

> **本儲存庫已停止開發（2026-12-07）**：專案改在私人儲存庫 `hsuanyu9503/Classroom-management-Next` 繼續（只帶本儲存庫 `main` `5d5660d` 的內容，不帶歷史）。本儲存庫保留作為審查紀錄的來源；說明見 `docs/ARCHIVED.md`。

教師用的班級管理網站：Google 帳號登入、資料存在 Firebase，依班級權限顯示與操作。

> **開發中**：M0 骨架、M1 Firestore Rules＋虛構測資已完成；M2 資料存取層開發中。開發期間只用虛構測資、只連 Firebase Emulator（`demo-classroom-management`），不部署。

## 本機開發

需要 Node.js 22 以上；Emulator 需要 Java 11 以上。

```bash
npm ci
npm run dev                  # http://127.0.0.1:5173（只連 Emulator 設定）
npm run emulators            # Auth 9099、Firestore 8080、Emulator UI 4000
npm run lint
npm run test:unit
npm run seed                 # 清空 Emulator 並載入虛構測資（需先執行 npm run emulators）
npm run test:rules           # Firestore Rules 測試（自動啟動 Firestore Emulator）
npm run test:data            # 資料存取層整合測試（Emulator＋Rules）
npm run check:bundle         # 正式建置不含測試注入點（先 npm run build）
npm run test:emulator-smoke  # 啟動 Emulator、檢查預設拒絕、載入 seed
npm run test:e2e             # Playwright；需要 Chromium
npm run check:safety         # 秘密檔案、email 網域、專案 ID 檢查
```

Firebase 設定不寫在程式碼中：網頁在執行時讀取 `firebase-config.json`。開發時由 Vite 固定提供 `config/firebase-config.emulator.json`；`npm run build` 不輸出設定檔，正式設定由部署批次另外產生（`docs/ARCHITECTURE.md` §10）。

## 第一輪（W1）

Google 登入 → 取得班級權限 → 查看名冊與點名 → 查看及更正請假（上午 → 全天）→ 儲存至 Firebase。

## 文件

- 開發守則：[`CLAUDE.md`](CLAUDE.md)
- 目前狀態與待決事項：[`docs/HANDOFF.md`](docs/HANDOFF.md)
- 功能規格：[`docs/SPEC.md`](docs/SPEC.md)
- 架構與資料模型：[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- 介面設計：[`docs/DESIGN.md`](docs/DESIGN.md)
- 既有網站功能去留：[`docs/LEGACY_FEATURES.md`](docs/LEGACY_FEATURES.md)

## 來源

收斂自 `Homework-manager-`（既有網站，只參考功能）、`Classroom-Manager-ver.Next`（W1 介面與送出規則）、`class-management-next`（資料模型、授權與寫入驗證）。固定版本見 `docs/HANDOFF.md` §5。
