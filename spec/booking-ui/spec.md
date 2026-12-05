# Booking form you can tap through

## Summary

The New and Edit booking sheet becomes a tap-through planner: pick a start time from chips that show which half hours are free, pick a length from cards that show the price, set persons, and confirm from a footer that always shows the total and downpayment. One Rust call works out the free times and every price, so the screen holds no booking rules of its own.

## Decisions

- New Rust command `plan_room(date, start?, pax, excludeId?)` returns the day's hours, every start time with whether it is free, and for a chosen start every end time with its length, total, suggested downpayment and whether it is free. It reads the day's bookings once.
- Start chips are half-hour steps from opening to 30 minutes before closing. A start is free when that half hour is free.
- End cards run from start + 30 min to closing; once one overlaps a booking, it and every later one are taken. Lengths no rate covers are left out.
- Editing keeps the booking's own slot free (it is excluded).
- Saving still goes through `create_room_booking` / `update_room_booking`, which re-check everything.
- The footer with total, downpayment and the Create button stays visible while the sheet scrolls.

## Revision after the impeccable critique (18/40)

- Root bug: the chip rows' fieldsets took their content width, so the sheet body scrolled sideways and hid the form. Sheets now never scroll sideways, and `scripts/qa/layout.mjs` flags any sideways scroll inside a vertical scroller (intended ones carry `data-scroll-x`).
- Start: only free times, grouped Morning / Afternoon / Evening in a wrapping grid; booked periods listed by name (the planner now returns them).
- "How long" became "Until": end times at whole hours plus the last free end, half hours on request, a price shown only where the tier changes.
- Nothing is picked for staff: a time that is not free clears with a note; edit keeps the slot and shows what it was.
- Footer: slot, total, downpayment and one button that names what is missing.

## Acceptance criteria

- AC-1: When the planner is asked for a date, the app shall list every half-hour start from opening to 30 minutes before closing, marking starts inside an active booking as taken.
- AC-2: When a start is chosen, the app shall list end times from 30 minutes after it to closing, each with hours, total and suggested downpayment from the room rates.
- AC-3: If an end time would overlap an active booking, then that end and all later ends shall be marked taken.
- AC-4: While editing a booking, its own time shall count as free.
- AC-5: If persons are below 1 or above the room maximum, then the planner shall refuse with the allowed range.
- AC-6: When staff tap a free start and a free length, the form shall show that length's total and downpayment and create the booking for exactly that slot.
- AC-7: Taken starts and lengths shall not be selectable.
- AC-8: At 360, 390, 768 and 1280 px, the booking sheet shall have no clipping, and its Create button shall be visible without scrolling.

## AC coverage

| AC | Test |
|---|---|
| AC-1 | `src-tauri/src/room.rs` `planner_lists_free_starts_for_the_day` |
| AC-2 | `room.rs` `planner_prices_every_length_and_stops_at_the_next_booking` |
| AC-3 | `room.rs` `planner_prices_every_length_and_stops_at_the_next_booking` |
| AC-4 | `room.rs` `planner_frees_the_booking_being_edited` |
| AC-5 | `room.rs` `planner_checks_persons` |
| AC-6 | `scripts/qa/behaviour.mjs` "Booking AC-6 ..."; `shared/roomSteps.test.ts` `pickSlot` |
| AC-7 | `behaviour.mjs` "Booking AC-7 taken start not selectable" |
| AC-8 | `behaviour.mjs` "Booking AC-8 ..."; `scripts/qa/layout.mjs` (0 issues) |
