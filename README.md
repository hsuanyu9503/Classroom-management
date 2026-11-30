# Classroom Management（Classroom Manager 新版）

教師用的班級管理網站：Google 帳號登入、資料存在 Firebase，依班級權限顯示與操作。

> **開發中**：目前只有規格文件。開發期間只用虛構測資、只連 Firebase Emulator，不部署。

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
