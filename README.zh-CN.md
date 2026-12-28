<p align="center">
  <img src="src-tauri/icons/128x128.png" width="112" height="112" alt="InstrumentLedger 软件图标">
</p>

<h1 align="center">InstrumentLedger</h1>

<p align="center">
  监视与测量设备管理台账。可在 macOS 和 Windows 上管理量具、检具及校准记录。
</p>

<p align="center">
  <a href="https://github.com/MuY-DG/instrument-ledger/releases/latest"><img src="https://img.shields.io/github/v/release/MuY-DG/instrument-ledger?style=flat-square&amp;label=Download&amp;color=1768E5" alt="下载最新版本"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-444B53?style=flat-square" alt="支持 macOS 和 Windows">
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

## 📦 下载与安装

前往 [最新发布页](https://github.com/MuY-DG/instrument-ledger/releases/latest) 下载对应平台的安装包。

| 平台 | 安装包 | 安装方法 |
| --- | --- | --- |
| macOS · Apple 芯片和 Intel | `*_universal.dmg` | 打开磁盘映像，把 InstrumentLedger 拖入「应用程序」。 |
| Windows · 64 位 | `*_x64-setup.exe` | 双击安装包，按提示完成安装。 |

<details>
<summary>macOS 首次打开遇到拦截</summary>

macOS 安装包未经过 Apple 公证。若从官方发布页下载的应用被系统拦截，先将其移入「应用程序」，再执行：

```bash
xattr -cr /Applications/InstrumentLedger.app
```

</details>

首次启动时，设置向导会引导创建本地管理员账号。软件为纯本地桌面应用，没有预设账号或初始密码。应用数据默认存储在程序所在同级目录（macOS 为 `InstrumentLedger.app` 同级的 `InstrumentLedger-Data/`，Windows 为安装目录下的 `data/`），支持一键在访达或文件资源管理器中打开；常规覆盖升级会保留并自动迁移旧版台账、位置照片与校验报告。

## ✨ 核心功能

- **量具与检具台账。** 分开管理量具和检具，支持导入 `.xlsx` 文件，包括 JSSK-MPR-170 双工作表模板。可筛选、批量编辑、导出 Excel 和横向 A4 打印。
- **校准到期管理。** 按检定周期推算下次校验日期，支持多级预警阈值。点击台账底部记录数旁的彩色指示球，查看在控设备合规率和逾期状态。
- **位置照片与校验报告。** 在设备记录中保存现场照片和历次报告，可在软件内预览 PDF 与图片，并从报告更新校验日期。
- **数据与权限。** 支持只读浏览、本地管理员账号、PIN 应用锁和 ZIP 备份恢复。可通过 S3 兼容存储跨设备同步，并按需开启端到端加密。
- **桌面操作。** 支持中英文与浅色、深色主题。按 `⌘K` / `Ctrl+K` 打开命令面板搜索设备，可设置关闭窗口时退出或隐藏到托盘、菜单栏。

## 🧰 QI / QC 工具台

| 工具 | 用途 |
| --- | --- |
| PDF 气泡标注 | 为多页工程图纸上的检验点编号，并导出标注后的 PDF。 |
| AQL 抽样 | 按 GB/T 2828.1 或 ANSI/ASQ Z1.4 查找抽样方案与接收判定标准。 |
| Cpk / SPC 分析 | 计算过程能力指标、绘制控制图，并检测 Nelson 判异规则。 |
| 公差速查 | 查询 ISO 2768 未注公差和 ISO 286 孔轴配合，按公差限值批量判定实测值。 |
| 出入库记录 | 登记耗材与量具配件的名称、实时库存、入库/出库、领用人与领用时间，支持低库存预警与 Excel 导入导出。 |

## 🔄 软件更新

软件在后台检查更新，安装前会验证 Ed25519 签名。可在「设置 → 检查更新」中手动检查、查看历史版本，或配置更新源与下载代理。

## 🛠️ 本地开发

使用 Node.js 22、pnpm 12、稳定版 Rust，并安装当前平台所需的 [Tauri 开发依赖](https://v2.tauri.app/start/prerequisites/)。

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

在仓库根目录执行构建与检查：

```bash
pnpm build
pnpm test:excel
pnpm test:markdown
pnpm test:ui-scale
pnpm test:workbench
cargo test --manifest-path src-tauri/Cargo.toml
```

需要在本地编译桌面可执行文件时，可运行 `pnpm tauri build --no-bundle`。桌面端基于 Tauri 2、Rust、React、TypeScript 与 SQLite。

### 编译缓存与打包产物清理

项目已接入自动缓存管理（[`scripts/tauri-cli.mjs`](scripts/tauri-cli.mjs)、[`scripts/tauri-cache.mjs`](scripts/tauri-cache.mjs)）并在 [`src-tauri/Cargo.toml`](src-tauri/Cargo.toml) 中针对桌面端精简了开发调试符号与目标类型，避免 `src-tauri/target/` 随版本迭代持续膨胀：

- **自动覆盖与跨版本清理**：执行 `pnpm tauri build` 前会自动清空上一次生成的 `bundle/` 安装包目录（仅保留最新一次产物）；当 `src-tauri/Cargo.toml` 版本号变更后首次运行 `pnpm tauri dev` 或 `pnpm tauri build` 时，会自动清理旧版本的 `instrument-ledger` 编译产物并保留第三方依赖缓存。如需临时跳过自动清理，可设置 `TAURI_SKIP_AUTO_CLEAN=1`。
- **手动清理命令**：

```bash
# 秒级清理：只删除本项目历史编译产物与安装包，保留第三方 Rust 依赖缓存（下次编译仅需数秒）
pnpm clean:rust

# 彻底清理：删除整个 src-tauri/target/ 目录（最大程度释放磁盘空间，下次编译会重编全部依赖）
pnpm clean:rust:all
```

## ⭐ 星标趋势

<a href="https://www.star-history.com/?repos=MuY-DG%2Finstrument-ledger&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=MuY-DG/instrument-ledger&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=MuY-DG/instrument-ledger&type=date&legend=top-left" />
    <img alt="InstrumentLedger 的 GitHub 星标趋势图" src="https://api.star-history.com/chart?repos=MuY-DG/instrument-ledger&type=date&legend=top-left" />
  </picture>
</a>
