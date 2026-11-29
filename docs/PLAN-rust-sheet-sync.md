# Plan: Rust core + Google Sheet sync

Status: agreed in grilling session 2026-11-29. Phase 0 done (uncommitted on `chore/release-build-cleanup`).

## Decisions

| Area | Decision |
| --- | --- |
| Clients | Tauri only: Windows (EXE/MSI) + Android (APK). Node LAN hub dropped. |
| Code split | Rust owns billing, DB, sync, search, merge. React only draws screens and calls `invoke()`. |
| Local DB | SQLite via `rusqlite` (bundled), one file per device, full copy of all data. |
| Shared DB | Google Sheet through an Apps Script web app (`/exec` link). |
| Sync | Rust background task, `ureq` + `rustls`. Push on every change, pull every 30 s. Batches of 500 rows. |
| Offline | Unlimited. Banner "Last synced X ago" after 24 h. |
| IDs | Hidden random `id` (UUID v4) on every record = sync key. |
| Student No. | `SC-00042-K7QX`: 5-digit serial + 4 random chars (Crockford alphabet, no 0/O/1/I/L). Assigned only by the sheet script under `LockService`. Offline walk-ins show "Pending" until next sync. |
| Merge | Field-level three-way merge against last synced copy. Same field changed on both sides: newest `updatedAt` wins. Food items on a visit: union. Sales, expenses: append-only. Deletes: `deleted=TRUE`, row stays. |
| Students source | Google Form tab is read-only to the app. Each response becomes a Students row with `formRow`. |
| Matching old data | Exact email (case-insensitive) then mobile (normalized) then member card no. links records and fills only empty fields. Name-only match goes to a "Possible duplicates" list for staff to confirm. |
| Mobile format | Normalize to `09XXXXXXXXX`: strip spaces/dashes, `+63`/`63` prefix becomes `0`. |
| Headers | Matched by meaning through an alias list (`Mobile Number`, `Mobile No.`, `Phone`, `Contact #` all mean mobile). Unknown header: warning, never silent drop. |
| Fuzzy search | Name + mobile + member card + Student No. Typo-tolerant, word-order-free, hand-rolled in Rust. |
| Staff | No login. Free-text staff name stays. |
| Sheet screen | Sheet link, token, sync status and sheet preview sit behind a PIN (stored salted + hashed). Forgot PIN: re-enter the token to reset it. |
| Token | Write-only in the app (shown as `••••`). Changing the sheet link needs the token again. Sent in the POST body, never in a URL. |
| Old backup system | Deleted (`backupSync.ts`, `DataBackupSyncCard.tsx`, file combine/replace/dedup). Local SQLite + sheet replace it. |
| Existing device data | One-time import of `localStorage` `sc_pos_state_v1` into SQLite on first launch, new random IDs, old data kept until import confirmed. |
| Architecture rigor | pstack / poteto-mode for structure; security layers as the final step. |

## Sheet layout

One tab per table, one row per record. Every app tab starts with `id | updatedAt | deviceId | deleted`, then readable columns (names, pesos, dates).

| Tab | Columns after the common four |
| --- | --- |
| Form Responses 1 | Owned by Google Forms: Timestamp, Full Name, Mobile Number, Email Address, School / Company / Etc., Suggestions, Member Card Number, plus `Student No.` written by the script. App reads only. |
| Students | studentNo, fullName, mobile, email, school, suggestions, memberCardNo, isMember, formRow |
| PlanSubs | studentId, studentName, planType, startDate, endDate, price, isMember, active |
| Visits | studentId, studentName, memberCardNo, isMember, planSubId, timeIn, timeOut, status, notes |
| VisitItems | visitId, productId, itemName, qty, unitPrice, amount |
| Sales | receiptNo, createdAt, staffName, customerName, isMember, minutesStayed, subtotal, discount, total, status |
| SaleLines | saleId, type, item, qty, unitPrice, amount |
| Payments | saleId, method, amount, tendered, refNo |
| Expenses | createdAt, category, amount, method, note, staffName |
| Shifts | openedAt, closedAt, openedBy, closedBy, openingCash, countedCash, expectedCash, notes |
| Products | name, category, price, active |
| Settings | key, value (shop info, hours, membership price, rate tiers, plan prices, sheet-screen PIN hash) |

## Apps Script contract

All calls are `POST` with JSON. Every call carries `token`; wrong or missing token returns `{ok:false}` and writes nothing.

```
push  {token, action:"push", deviceId, rows:{Tab:[row,...]}}
   -> {ok, serverTime, assigned:{<studentId>:"SC-00042-K7QX"}}
pull  {token, action:"pull", since:"<serverTime>"}
   -> {ok, serverTime, rows:{Tab:[row,...]}, formRows:[...]}
```

- `onFormSubmit` trigger assigns the Student No. into the response row.
- The script validates every row (known tab, known columns, types, lengths) before writing.
- `LockService` around every write and every serial assignment.

## Security layers

1. Secret token on every request.
2. HTTPS only.
3. Write-only token + PIN on the sheet screen.
4. Strict Tauri CSP, only the commands the app uses allowed.
5. Script-side row validation.

Skipped: SQLCipher local DB encryption (~3 MB). Add when a lost device is a real risk.

## Phases (one PR each, every phase ships a working APK + EXE)

0. **Release build + CI** (done): `src-tauri/` committed, release profile (strip, LTO, `opt-level="s"`, abort), real icons, WebP logo, versionCode via `--config`, no debug fallback. APK 128 MB to 5.8 MB.
1. **Billing in Rust**: port `shared/billing.ts`; port `billing.test.ts` cases as parity tests.
2. **SQLite + commands**: schema with UUID ids + sync columns, Tauri commands for every `api.ts` call, React switches to `invoke()`, `localStorage` import.
3. **Sheet sync**: Apps Script file + setup steps, push/pull/merge, Form import + matching, Student No., fuzzy search, sheet screen with PIN. Tests use `src-tauri/tests/fixtures/`.
4. **Delete + harden**: remove `server/`, `Start-StudyCorner-POS.bat`, TS business logic in `offlineStore.ts`, `backupSync.ts`, `DataBackupSyncCard.tsx`, PWA `sw.js`/`manifest.json`; CSP + capability lockdown.

## Open until the real sheet link arrives

- Exact Form header text (aliases cover the likely variants).
- Any older tabs with hand-entered records: mapped through the same alias list in Phase 3.
