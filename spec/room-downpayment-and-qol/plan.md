# Plan

## Design

- Rust `room.rs`: `RoomRates.downpayment_mode` (`flat` | `percent`, serde default `flat`); `RoomBookingInput.downpayment: Option<i64>` validated in `validated()`. Add `op_restore` in `commands.rs` that undoes the soft deletes of `op_delete_student`, `op_delete_expense`, `op_delete_sale`, plus a `restore_deleted` Tauri command.
- Pure TS helpers with unit tests, all in `web/src/nav.ts`: section order, `swipeTarget`, `shortcutFor`, `loadPlace`/`savePlace` (storage passed in), `todaySummary`. `shared/roomSteps.ts` stays as is.
- `App.tsx` owns `section`, a one-shot `intent` (`{ kind, nonce }`) for quick actions and shortcuts, the undo toast, swipe and key handlers. Views take `intent` and react once per nonce.
- New `web/src/views/TodayView.tsx` and `web/src/components/QuickActions.tsx`, `UndoToast.tsx`.
- Motion: CSS keyframes in `index.css` (`sc-enter`, `sc-sheet`, `sc-pop`), all inside `@media (prefers-reduced-motion: no-preference)`.
- No new dependencies. Not using a gesture or animation library: touch events plus CSS cover it.

## Tasks

### Phase 1: downpayment

- [x] T1: Flat or percent default in `price()` and settings round-trip (AC-1, AC-2, AC-8). Verify: `cargo test room::`
- [x] T2: Downpayment on create and edit with bounds (AC-3, AC-4, AC-5, AC-6, AC-7). Verify: `cargo test room::`
- [x] T3: Booking form field that follows the default until edited; mode switch in rates card (AC-9, AC-1, AC-2). Verify: `npx vitest run web/src/nav.test.ts` (`suggestedDownpayment`) and a headless render.
- CHECKPOINT

### Phase 2: navigation logic

- [x] T4: `loadPlace`/`savePlace` with a Today default (AC-10). Verify: vitest.
- [x] T5: `swipeTarget` (AC-12, AC-13) and `shortcutFor` (AC-14). Verify: vitest.
- [x] T6: `todaySummary` (AC-11). Verify: vitest.
- [x] T7: `op_restore` for student, expense and receipt (AC-16). Verify: `cargo test commands::`.
- CHECKPOINT

### Phase 3: screens

- [x] T8: Today tab and five-item nav (AC-11, AC-10). Verify: headless render.
- [x] T9: Swipe and keyboard handlers in App, intents into views (AC-12, AC-13, AC-14). Verify: headless swipe and key tests in the QA script.
- [x] T10: Quick-actions button (AC-15). Verify: QA script opens each action.
- [x] T11: Undo toast wired to deletes and cart clear (AC-16). Verify: QA script deletes then undoes.
- [x] T12: Motion and paid-in-full celebration, reduced-motion off switch (AC-17, AC-18). Verify: QA script with `reducedMotion: 'reduce'` finds no running animations.
- CHECKPOINT

### Phase 4: QA and release

- [x] T13: QA crawl at 360, 390, 768, 1280 including Today and quick actions (AC-19). Verify: crawl reports 0 issues.
- [ ] T14: Full tests, typecheck, build, Mac app, push, PR update, fork release.
- CHECKPOINT

## Risks

- Five nav items at 360 px: labels may crowd. Mitigation: shorter labels ("Food"), QA crawl at 360.
- Swipe fighting with horizontal scrollers (ledger table, week strip). Mitigation: AC-13 exclusion walks up to any `overflow-x: auto` parent.
- Restoring a receipt whose stock was recounted since. Mitigation: restore only the rows the delete removed (same ids), nothing else.

## AC coverage

| AC | Test |
|---|---|
| AC-1 | `src-tauri/src/room.rs` `downpayment_is_a_flat_default_not_tied_to_hours`, `owner_switches_the_default_in_settings` |
| AC-2 | `room.rs` `percent_default_is_a_share_of_the_room_total`, `owner_switches_the_default_in_settings` |
| AC-3 | `room.rs` `staff_set_the_downpayment_when_booking`; `scripts/qa/behaviour.mjs` "AC-3 form sends the typed downpayment" |
| AC-4 | `room.rs` `staff_set_the_downpayment_when_booking`; `shared/roomSteps.test.ts` `downpaymentField` |
| AC-5 | `room.rs` `out_of_range_downpayments_are_refused_whole`; `roomSteps.test.ts`; `behaviour.mjs` "AC-5 ..." |
| AC-6 | `room.rs` `staff_set_the_downpayment_when_booking` |
| AC-7 | `room.rs` `edited_downpayment_is_what_payment_suggests`, `editing_a_paid_booking_keeps_what_was_paid` |
| AC-8 | `room.rs` `rates_saved_by_older_versions_still_load` |
| AC-9 | `roomSteps.test.ts` `downpaymentField`; `behaviour.mjs` "AC-9 ..." |
| AC-10 | `web/src/nav.test.ts` remembered place; `behaviour.mjs` "AC-10 ..." |
| AC-11 | `nav.test.ts` `todaySummary`; `behaviour.mjs` "AC-11 ..." |
| AC-12, AC-13 | `nav.test.ts` `swipeTarget`; `behaviour.mjs` "AC-12/13 ..." |
| AC-14 | `nav.test.ts` `shortcutFor`; `behaviour.mjs` "AC-14 ..." |
| AC-15 | `behaviour.mjs` "AC-15 ..." |
| AC-16 | `src-tauri/src/commands.rs` `undo_brings_back_exactly_what_was_deleted`; `behaviour.mjs` "AC-16 ..." |
| AC-17 | `behaviour.mjs` "AC-17 ..." |
| AC-18 | `behaviour.mjs` "AC-18 ..." |
| AC-19 | `scripts/qa/layout.mjs` (0 issues) |

Run: `cd src-tauri && cargo test`, `npm test`, then with the dev server on port 5179, `npm run qa:ui`.
