# Room downpayment everywhere, and a livelier, easier app

## Summary

Staff can set a meeting room booking's downpayment when they create or edit the booking, not only when they take the payment. The owner chooses how the default is worked out: a flat peso amount or a percent of the room total. Around that, the app gets a Today board, swipe and keyboard navigation, a quick-actions button, undo after deletes, remembered place, and livelier feedback.

## Decisions and assumptions

- Downpayment is set in the New and Edit booking form, prefilled from the default. It stays editable when the payment is taken (already shipped). The owner's choice of default lives with the room rates in Settings > Menu & Rates.
- Default mode: `flat` (₱, default 500) or `percent` (of the room total, default 50). The percent reuses the existing `downpaymentPct`, so devices on older versions still read a sensible value.
- A booking's downpayment is an amount staff chose: from ₱1 up to the room total. A form that leaves it blank gets the default.
- The Today board is a new first tab. Nav becomes Today, Study, Food POS, Room, Ledger; Settings stays in the header.
- Undo covers deletes the app can reverse cleanly: a student, an expense, a receipt (with its lines, payments and stock), and clearing the Food POS cart. Cancelling a booking and Time Out still ask first and have no undo, because they record money that may already have changed hands.
- Undo is offered for 8 seconds in a toast. Deletes keep their existing confirm step.
- "Remember where I was" is per device (local storage): last tab, last Study sub-tab, staff name.
- Swipe works on touch screens only, horizontal swipes of at least 60 px that are clearly more sideways than up-down, and never when the swipe starts in a text field, a slider, or a sideways-scrolling area.
- Keyboard shortcuts work only when focus is not in a text field: `1`-`5` tabs, `/` student search, `n` new booking, `?` quick guide, `Esc` closes the open sheet.
- Motion respects the system "reduce motion" setting.

## Out of scope

- Undo for Time Out, checkout, booking cancel, payments.
- Changing the refund rule.
- New charts or reports.

## Acceptance criteria

### Downpayment

- AC-1: When the owner sets the default mode to flat with an amount, the room quote shall show that amount as the downpayment, capped at the room total.
- AC-2: When the owner sets the default mode to percent, the room quote shall show that percent of the room total, rounded to the nearest peso.
- AC-3: When staff create a booking with a downpayment between ₱1 and the room total, the booking shall save that downpayment.
- AC-4: When staff create a booking with a downpayment equal to the room total, the booking shall save it.
- AC-5: If staff create or edit a booking with a downpayment of ₱0 or less, or above the room total, then the app shall refuse the whole save and name the allowed range.
- AC-6: When staff create a booking without a downpayment, the booking shall get the default.
- AC-7: When staff edit a pending booking's downpayment, the booking shall keep the new amount, and taking the downpayment shall suggest it.
- AC-8: When rates saved by an older version are loaded, the default mode shall be flat at ₱500.
- AC-9: While the New booking form is open, the downpayment field shall follow the default as hours or persons change, until staff type their own amount.

### Navigation and QoL

- AC-10: When the app opens on a device, it shall show the tab, Study sub-tab and staff name last used on that device; on first use it shall show Today.
- AC-11: When the Today tab is shown, it shall show who is checked in, today's room bookings with the next one first, and today's sales total, each with a one-tap action to the matching screen.
- AC-12: When staff swipe left or right by at least 60 px on a touch screen, the app shall move to the next or previous tab; at the first or last tab it shall stay put.
- AC-13: If a swipe starts in a text field, a slider or a sideways-scrolling area, or is more up-down than sideways, then the app shall not change tabs.
- AC-14: When a desktop user presses `1`-`5`, `/`, `n` or `?` outside a text field, the app shall go to that tab, focus student search, open a new booking, or open the quick guide.
- AC-15: When the quick-actions button is pressed from any tab, the app shall offer Time In, New booking, Sell food and Record expense, and each shall open its screen ready to use.
- AC-16: When staff delete a student, an expense or a receipt, or clear the Food POS cart, the app shall show an Undo toast for 8 seconds; pressing Undo shall bring back exactly what was removed, including a receipt's lines, payments and stock.
- AC-17: When a sale is paid in full, the app shall play a short celebration on the receipt, and none while the system asks for reduced motion.
- AC-18: When tabs or sheets change, the app shall animate the change in under 250 ms, and not at all while the system asks for reduced motion.
- AC-19: At 360, 390, 768 and 1280 px wide, every screen including Today and the quick-actions menu shall have no sideways scroll, nothing off-screen or clipped, and no touch control under 36 px.
