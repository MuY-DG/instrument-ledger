<p align="center">
  <img src="src-tauri/icons/128x128.png" width="112" height="112" alt="InstrumentLedger app icon">
</p>

<h1 align="center">InstrumentLedger</h1>

<p align="center">
  Manage measuring instruments, inspection gauges, and calibration records on macOS and Windows.
</p>

<p align="center">
  <a href="https://github.com/MuY-DG/instrument-ledger/releases/latest"><img src="https://img.shields.io/github/v/release/MuY-DG/instrument-ledger?style=flat-square&amp;label=Download&amp;color=1768E5" alt="Download the latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-444B53?style=flat-square" alt="Platforms: macOS and Windows">
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

## 📦 Download & install

Get the installer for your platform from the [latest release](https://github.com/MuY-DG/instrument-ledger/releases/latest).

| Platform | Installer | How to install |
| --- | --- | --- |
| macOS · Apple silicon and Intel | `*_universal.dmg` | Open the disk image and drag InstrumentLedger into Applications. |
| Windows · 64-bit | `*_x64-setup.exe` | Run the installer and follow the prompts. |

<details>
<summary>macOS first-launch troubleshooting</summary>

The macOS release is distributed without Apple notarization. If macOS blocks the app you downloaded from the official release page, move it to Applications and run:

```bash
xattr -cr /Applications/InstrumentLedger.app
```

</details>

On first launch, the setup wizard guides you through creating a local administrator account.
InstrumentLedger is a pure local desktop app with no preset credentials. Application data is stored alongside the application by default (`InstrumentLedger-Data/` next to `InstrumentLedger.app` on macOS, and `data/` next to the executable on Windows), and can be opened directly in Finder or File Explorer. Routine upgrades preserve and automatically migrate existing SQLite ledgers, location photos, and calibration reports.

## ✨ Features

- **Instrument and gauge ledgers.** Maintain separate registers for measuring instruments and inspection gauges. Import `.xlsx` files, including the two-sheet JSSK-MPR-170 template. Filter, batch edit, export to Excel, and print in A4 landscape.
- **Calibration tracking.** Calculate the next calibration date from each item's interval, set multiple due-date thresholds, and check compliance and overdue totals from the indicator next to the ledger record count.
- **Photos and calibration reports.** Attach equipment location photos and retain report history on each record. Preview PDFs and images in the app, and update the calibration date from an attached report.
- **Data and access.** Use read-only browsing or sign in as the local administrator. Lock the app with a PIN, export and restore ZIP backups, or sync across devices with S3-compatible storage and optional end-to-end encryption.
- **Desktop controls.** Switch between English and Simplified Chinese, use light or dark mode, and search from the command palette with `⌘K` / `Ctrl+K`. Configure whether closing the window exits the app or keeps it in the tray or menu bar.

## 🧰 QI / QC Workbench

| Tool | What it does |
| --- | --- |
| PDF balloon annotation | Number inspection points on multipage engineering drawings and export annotated PDFs. |
| AQL sampling | Look up sampling plans and acceptance criteria using GB/T 2828.1 or ANSI/ASQ Z1.4. |
| Cpk / SPC analysis | Calculate process capability metrics, plot control charts, and flag Nelson rule violations. |
| Tolerance lookup | Look up ISO 2768 general tolerances and ISO 286 hole and shaft fits. Check batches of measured values against tolerance limits. |
| Stock ledger | Track item names, real-time inventory, stock-in/out logs, recipients, and issue timestamps with low-stock alerts and Excel import/export. |

## 🔄 Updates

InstrumentLedger checks for updates in the background and verifies the Ed25519 signature before installing an update. Open **Settings → Check for Updates** to check manually, view release history, or configure an update source and download proxy.

## 🛠️ Local development

Use Node.js 22, pnpm 12, stable Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

Run the build and checks from the repository root:

```bash
pnpm build
pnpm test:excel
pnpm test:markdown
pnpm test:ui-scale
pnpm test:workbench
cargo test --manifest-path src-tauri/Cargo.toml
```

To compile a desktop binary locally, run `pnpm tauri build --no-bundle`. The desktop stack is Tauri 2, Rust, React, TypeScript, and SQLite.

### Build cache & artifact cleanup

The repository includes automatic build-cache housekeeping ([`scripts/tauri-cli.mjs`](scripts/tauri-cli.mjs), [`scripts/tauri-cache.mjs`](scripts/tauri-cache.mjs)) and desktop-focused dev profile settings in [`src-tauri/Cargo.toml`](src-tauri/Cargo.toml) so `src-tauri/target/` does not keep growing across version bumps:

- **Automatic overwrite & version pruning**: `pnpm tauri build` clears the previous `bundle/` directory before packaging so only the latest installers are kept. When `src-tauri/Cargo.toml` bumps version, the next `pnpm tauri dev` or `pnpm tauri build` automatically prunes stale `instrument-ledger` artifacts while keeping third-party Rust dependencies cached. Set `TAURI_SKIP_AUTO_CLEAN=1` to bypass this step.
- **Manual cleanup commands**:

```bash
# Fast cleanup: remove stale artifacts and installer bundles for this crate while keeping third-party Rust dependency caches
pnpm clean:rust

# Full cleanup: remove the entire src-tauri/target/ directory to reclaim all Rust build space
pnpm clean:rust:all
```

## ⭐ Star History

<a href="https://www.star-history.com/?repos=MuY-DG%2Finstrument-ledger&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=MuY-DG/instrument-ledger&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=MuY-DG/instrument-ledger&type=date&legend=top-left" />
    <img alt="InstrumentLedger GitHub star history chart" src="https://api.star-history.com/chart?repos=MuY-DG/instrument-ledger&type=date&legend=top-left" />
  </picture>
</a>
