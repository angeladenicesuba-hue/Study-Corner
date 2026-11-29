# Study Corner MNL — POS & Ledger

An offline-first Point of Sale (POS) and financial ledger built for **Study Corner MNL** (`Sta. Mesa / San Marcelino` branch). A single [Tauri 2](https://tauri.app) app for **Windows** and **Android**: each device keeps its own SQLite database in the Rust core and works fully offline. Devices share data through a Google Sheet (see [Google Sheet sync](#google-sheet-sync)).

---

## Quick Downloads (Prebuilt Releases)

Download the latest build from [GitHub Releases](https://github.com/angeladenicesuba-hue/Study-Corner/releases/latest):

- **Android Tablet / Phone:** `Study-Corner-POS.apk` (in-app update notice via `version.json`)
- **Windows Desktop:** `Study-Corner-POS-Setup.exe` or `Study-Corner-POS.msi`

---

## Features

- **Streamlined 4-Tab Counter Layout**
  - **Study** (`Who's In` + `Plans & Members`), **Food POS**, **Ledger**, and **Settings**.
- **Post-Pay Hourly Check-In (`Study → Who's In`)**
  - Fast student check-in with automatic tiered hourly billing (minimum 1 hour, no grace period).
  - Automatic closing-time cap (`9:00 PM` same day) so forgotten check-outs never overcharge past shop hours.
  - `8:45 PM` closing reminder banner whenever active study sessions remain open.
  - Default daily rate tiers (Non-Member / Member): `1–2h` ₱80 / ₱70 · `3–5h` ₱130 / ₱120 · `6–10h` ₱190 / ₱180 · `11–13h` ₱230 / ₱210.
- **Lifetime Membership & Study Plans (`Study → Plans & Members`)**
  - One-time **Lifetime Membership Card** (`₱100` default, never expires) unlocking discounted Member rates across daily tiers and plans.
  - Consecutive-day **Study Plans** (`Weekly — 7 Days`, `Semi-Month — 15 Days`, `Monthly — 30 Days`) with `₱0` time charge during valid inclusive dates.
- **Food & Drinks POS (`Food POS`)**
  - Categorized menu (`Iced Coffee & Drinks`, `Non-Coffee Iced Drinks`, `Lunch & Dinner`).
  - Add items directly to an active student's running visit tab or ring up standalone walk-in sales.
- **Multi-Method Payments & Receipts**
  - Supports **Cash**, **Card**, and **QR Ph** (GCash / Maya / bank QR Ph with staff-replaceable QR image in `Settings`), including split payments and discounts.
  - Viewable and printable itemized receipts.
- **Ledger, Charts, Shift Closing & Backups (`Ledger`)**
  - Hourly and daily sales vs. expenses visual charts (`LedgerCharts`) plus payment/category breakdowns.
  - Expense tracking, cash-drawer shift open/close reconciliation, monthly CSV exports (`sales`, `payments`, `expenses`), and local SQLite/JSON backups.
- **Staff Ergonomics & Onboarding**
  - **Light / Dark theme** and **4-level UI scaling** (`Compact 90%`, `Normal 100%`, `Large 112%`, `Extra Large 125%`) persisted per device in `Settings`.
  - Built-in **Interactive Tutorial Simulator** (shown on first launch and accessible anytime from the Help button).
  - **In-App APK Updater** checking GitHub Releases (`version.json`) for newer Android builds.
- **Offline-First with Google Sheet Sync**
  - Every device stores its data locally in SQLite (Rust core, called from React via Tauri `invoke`), so the shop keeps running without internet.
  - When online, the Rust core syncs with a Google Sheet through an Apps Script web app.

---

## Architecture

- **UI:** React 18 + TypeScript + Vite + Tailwind (`web/`), talking to the core only through Tauri commands (`web/src/api.ts`).
- **Core:** Rust (`src-tauri/`) with SQLite on each device, billing/ledger commands, and HTTP sync to the Sheet.
- **Shared:** billing rules and types used by the UI (`shared/`).
- **Sheet backend:** Google Apps Script (`apps-script/`), setup in [apps-script/SETUP.md](apps-script/SETUP.md).
- **Shell:** strict CSP and minimal capabilities (`core:default` only) in `src-tauri/tauri.conf.json` and `src-tauri/capabilities/`.

## Google Sheet sync

Deploy the Apps Script web app and point each device at it. Full steps: [apps-script/SETUP.md](apps-script/SETUP.md).

## Prerequisites

- Node.js 22+ and npm
- Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
- For Android: JDK 17, Android SDK + NDK

## Development

```bash
npm ci
npm run tauri dev                 # desktop app with Vite hot reload
npm run tauri build               # Windows/desktop installer
npm run tauri android build       # Android APK (needs `tauri android init` once)
```

| Command | Description |
| --- | --- |
| `npm run dev` | Alias for `tauri dev` |
| `npm run dev:web` | Vite only (`http://localhost:5173`; no Rust core, so data calls fail) |
| `npm run build` | Build the web bundle into `dist/web` |
| `npm test` | Vitest unit tests |
| `npm run typecheck` | `tsc --noEmit` |
| `cd src-tauri && cargo test` | Rust core tests |

## Release flow

Pushing to `main` runs `.github/workflows/build-apk.yml`: tests (`npm test`, `cargo test`) gate the Android and Windows builds, then a `latest` GitHub Release is published with the APK, installers and `version.json`. The Android APK is signed with a keystore stored in repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. The build fails rather than publish an unsigned APK if the keystore is missing.

## Project Structure

```text
├── .github/workflows/      # CI: tests, Android APK + Windows build, release
├── web/                    # React + Vite UI (views, components, api.ts, updater)
├── shared/                 # Billing/rate logic and shared TypeScript types
├── src-tauri/              # Rust core (SQLite, sync), Tauri config and capabilities, icons
├── apps-script/            # Google Apps Script backend for the Sheet
├── PRODUCT.md              # Product specification and business rules
└── docs/                   # Staff guide (HTML + PDF) and plans
```

## Additional Documentation

- [PRODUCT.md](PRODUCT.md) — Product specification, operating context, billing rules, and design principles.
- [Study_Corner_POS_Complete_Guide.html](docs/Study_Corner_POS_Complete_Guide.html) / [Study_Corner_POS_Complete_Guide.pdf](docs/Study_Corner_POS_Complete_Guide.pdf) — Staff and system reference guide.
