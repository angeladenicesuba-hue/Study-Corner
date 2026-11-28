# Study Corner MNL — POS & Ledger (Hub + PWA)

An offline-first Point of Sale (POS) and financial ledger built for **Study Corner MNL** (`Sta. Mesa / San Marcelino` branch). Designed for front-desk staff across desktop PCs, tablets, and phones over a local Wi-Fi/LAN network, with automatic browser offline fallback if the hub or network drops.

---

## Quick Downloads (Prebuilt Releases)

Download the latest prebuilt installers directly from [GitHub Releases](https://github.com/angeladenicesuba-hue/Study-Corner/releases/latest):

- **Android Tablet / Phone:** `Study-Corner-POS.apk` (supports in-app update notifications via `version.json`)
- **Windows Desktop:** `Study-Corner-POS-Setup.exe` or `Study-Corner-POS.msi`

> **Counter PC LAN Hub:** For the full multi-device counter setup with the local SQLite database, CSV exports, backups, and LAN sync across staff devices, run the Node.js Hub server via `Start-StudyCorner-POS.bat` or `npm start` (see [Getting Started](#getting-started)).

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
- **Offline-First & Multi-Device LAN Sync**
  - Local SQLite Hub on port `8787` (WAL mode) with Server-Sent Events (`/api/events`) for live multi-device updates.
  - Automatic browser `localStorage` + Service Worker fallback with outbox sync (`web/src/offlineStore.ts`).

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons, PWA Service Worker
- **Backend:** Node.js HTTP server (`tsx`), built-in `node:sqlite` (WAL mode), Server-Sent Events (SSE)
- **Desktop & Mobile Packaging:** Tauri CLI (via GitHub Actions for Android APK & Windows EXE/MSI)
- **Testing:** Vitest

---

## Prerequisites

- **Node.js `v22.5+`** (required for the built-in `node:sqlite` module used by the Hub server)
- **npm**

---

## Getting Started

### 1. Clone and install dependencies

```bash
git clone https://github.com/angeladenicesuba-hue/Study-Corner.git
cd Study-Corner
npm install
```

### 2. Build the frontend

```bash
npm run build
```

### 3. Start the Hub server

```bash
npm start
```

On Windows, double-click **`Start-StudyCorner-POS.bat`** — it automatically runs `npm install` and `npm run build` on first launch if needed, starts the Hub on port `8787`, and opens `http://localhost:8787`.

Other devices on the same Wi-Fi/LAN can connect via the host PC's local IP printed in the console (e.g., `http://<HOST_IP>:8787`).

### First-Time Runtime Data & Default Staff PINs

On first startup, the Hub server automatically creates `StudyCorner_Data/` (git-ignored) containing `study_corner.sqlite`, a placeholder `uploads/default-qrph.svg`, and `backups/`, and seeds:
- Official Study Corner menu items, rate tiers, and plan packages.
- Default staff PINs: **`1234`** (`Owner / Manager`) and **`0000`** (`Front Desk Staff`).

> **Security note:** Update the default staff PINs and upload your official shop QR Ph image in `Settings` before live store use.

---

## Development

Run the backend Hub and Vite frontend dev server in two terminals:

```bash
# Terminal 1: API & SQLite Hub (port 8787)
npm run dev:server

# Terminal 2: Vite dev server (port 5173, proxies /api and /uploads to 8787)
npm run dev:web
```

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev:server` | Start the backend Hub in watch mode (`tsx watch server/src/index.ts`) |
| `npm run dev:web` | Start the Vite frontend dev server (`http://localhost:5173`) |
| `npm run build` | Build the production web bundle into `dist/web` |
| `npm start` | Start the production Hub server on port `8787` |
| `npm test` | Run unit and service tests with Vitest |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |

---

## Automated Releases (GitHub Actions + Tauri)

[`.github/workflows/build-apk.yml`](.github/workflows/build-apk.yml) builds and publishes **Android APK** (`Study-Corner-POS.apk`), **Windows Desktop** (`Study-Corner-POS-Setup.exe`, `Study-Corner-POS.msi`), and **`version.json`** to the `latest` GitHub Release on pushes to `main` (ignoring docs/ignore-only changes) or via manual `workflow_dispatch`.

To publish **signed** release APKs (required for seamless in-place Android updates), configure these optional repository secrets:
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

If omitted, the workflow falls back to building a debug-signed APK.

---

## Project Structure

```text
├── .github/workflows/      # GitHub Actions Tauri Android APK & Windows Desktop release CI
├── server/                 # Node.js HTTP Hub server, node:sqlite DB, POS service, CSV & backups
├── web/                    # React + Vite PWA frontend (views, components, offlineStore, updater, uiPrefs)
├── shared/                 # Shared TypeScript types and billing/rate calculation logic
├── StudyCorner_Data/       # Runtime SQLite DB, QR uploads, CSV exports, and backups (git-ignored)
├── dist/                   # Production Vite build output (git-ignored)
├── Start-StudyCorner-POS.bat
├── PRODUCT.md              # Product specification and business rules
├── Study_Corner_POS_Complete_Guide.html
└── Study_Corner_POS_Complete_Guide.pdf
```

---

## Additional Documentation

- [PRODUCT.md](PRODUCT.md) — Product specification, operating context, billing rules, and design principles.
- [Study_Corner_POS_Complete_Guide.html](Study_Corner_POS_Complete_Guide.html) / [Study_Corner_POS_Complete_Guide.pdf](Study_Corner_POS_Complete_Guide.pdf) — Complete staff and system reference guide.
