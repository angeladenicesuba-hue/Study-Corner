# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are front-desk staff, cashiers, and shop owners at **Study Corner MNL** (`Sta. Mesa / San Marcelino` branch) operating the counter during busy student check-in, food ordering, checkout, and shift-closing moments across Desktop PC, Tablet, and Phone devices.

## Product Purpose

Study Corner POS & Ledger manages end-to-end daily operations for a study hub: post-pay hourly student check-ins (`Time In` and `Who's In`), running food and drink tabs plus walk-in food orders (`Food POS`), multi-day study plan enrollments and lifetime membership card issuance (`Plans`), multi-method checkout with printable/viewable receipts, and daily/monthly sales, expense, and cash-drawer shift reconciliation (`Ledger`).

Success means staff can check students in and out, add food to tabs, and reconcile shifts quickly and accurately without calculation mistakes, data loss during internet or power interruptions, or visual clutter at the front desk.

## Positioning

A purpose-built, 100% offline-capable Tauri POS (Windows + Android) and ledger tailored specifically to Study Corner MNL's post-pay tiered hourly billing, automatic closing-time cap, lifetime membership tiers, and consecutive-day study plans—with a Rust core and SQLite database on each device, and Google Sheet sync (via Apps Script) to share data between devices.

## Operating Context

- **Physical & Schedule Context:** Operated at `1943 Rd 5 Sta. Mesa / San Marcelino Ermita, Manila` during shop hours (`Mon–Fri 8:00 AM – 9:00 PM`, `Sat–Sun 8:00 AM – 8:00 PM`, editable per weekday). Free seating (no reservations) with complimentary coffee, tea, and drinking water.
- **Multi-Device & Offline Setup:** Runs as a native app on the counter PC (Windows) and staff tablets/phones (Android). Each device has its own local SQLite database and keeps working offline; devices share data through a Google Sheet when internet is available.
- **Closing Ritual:** At `8:45 PM`, staff receive a closing reminder banner if active study sessions remain open; at shift end, staff count physical drawer cash against expected cash, close the shift, and trigger automatic CSV/JSON backups.

## Capabilities and Constraints

- **Post-Pay Hourly Billing Rules:**
  - Short stays (editable in Settings): up to 30 min free, 31–60 min ₱50, member or not. After 60 min, any started hour counts as a full billable hour.
  - Effective checkout time is automatically capped at that day's closing hour so a forgotten `Time Out` never overcharges a student past shop hours.
  - Default Daily Rate Tiers (Non-Member / With Membership Card):
    - `1–2 hours`: ₱80 / ₱70
    - `3–5 hours`: ₱130 / ₱120
    - `6–10 hours`: ₱190 / ₱180
    - `11–13 hours`: ₱230 / ₱210
- **Study Plans & Lifetime Membership:**
  - One-time **Lifetime Membership Card** (`₱100` default, never expires) unlocks discounted Member rates across daily tiers and study plans.
  - Consecutive-day **Study Plans** cover time charges (`₱0` time charge during valid inclusive dates):
    - `Weekly (7 Days)`: ₱1,000 Non-Member / ₱800 Member
    - `Semi-Month (15 Days)`: ₱1,700 Non-Member / ₱1,500 Member
    - `Monthly (30 Days)`: ₱2,500 Non-Member / ₱2,200 Member
- **Food & Drinks Menu:**
  - Categories: `Iced Coffee & Drinks` (`iced_coffee`), `Non-Coffee Iced Drinks` (`non_coffee`), `Lunch & Dinner` (`lunch_dinner`), and `Retail` (`retail`, e.g. Pancit Canton, canned drinks).
  - Items have optional pictures, can be marked Unavailable (shown greyed) or removed (past receipts keep them).
  - Items can be added either to an active student's running visit tab (`Who's In`) or sold standalone to walk-in customers (`Food POS`). `Other item` adds any amount for something not on the menu.
- **Stock:** staff list their own materials (cups, milk, noodles…) with a running-low level and set what each menu item uses; every sale deducts stock (never blocks), restocks can be recorded as a `Stock purchase` expense, and shelf counts correct the number.
- **Meeting Room (max 10 pax):** 3–5 h ₱1,000, 6–10 h ₱1,500, 11–13 h ₱2,000 for up to 6 persons, +₱120/₱180/₱220 per extra person, +₱300 per extra hour, custom charges, 50% downpayment to reserve, 25% refundable on cancellation. All editable in Settings.
- **Payments, Receipts & Ledger:**
  - Supports `Cash`, `Card`, and `QR Ph` (GCash / Maya / bank QR Ph with staff-replaceable QR image in `Settings`), including split payments and discounts.
  - Generates itemized receipts (`ReceiptModal`) and exports monthly CSVs (`sales`, `payments`, `expenses`) plus JSON backups.

## Brand Commitments

- **Identity:** Study Corner (`Study Corner MNL`), with official shop logo at `web/public/logo.png`.
- **Clarity Mandate:** Keep all existing business context, workflows, and data intact, but present a clearer, calmer UI that avoids overwhelming users with dense or redundant information at once.

## Evidence on Hand

- Official logo asset: `web/public/logo.png`
- System guide and reference documentation: `Study_Corner_POS_Complete_Guide.html` and `Study_Corner_POS_Complete_Guide.pdf`
- Seeded menu products, rate tiers, and plan packages in `shared/billing.ts`
- No external customer testimonials, marketing copy, or third-party payment gateway integrations exist and must not be fabricated.

## Product Principles

1. **Clarity Over Density:** Surface only the primary task and decision needed right now; tuck secondary reference tables, helper prose, and administrative details behind progressive disclosure so staff are never overwhelmed.
2. **Zero-Friction Counter Speed:** High-frequency front-desk actions (`Time In`, checking `Who's In`, adding a drink/meal to a tab, and `Time Out & Pay`) must require minimal taps and instant visual scanning.
3. **Uncompromised Business & Billing Integrity:** Every UI simplification must preserve Study Corner's exact billing rules, rate tiers, plan coverage logic, menu catalog, and ledger/shift accounting.
4. **Offline-First Reliability:** Staff must always be able to trust that check-ins, sales, and ledgers work seamlessly with or without internet, using the device's local SQLite database and syncing to the Google Sheet when online.
