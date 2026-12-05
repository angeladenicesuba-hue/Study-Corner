import { chromium } from 'playwright-core';
import fs from 'fs';
const data = JSON.parse(fs.readFileSync(process.env.QA_DATA ?? 'scripts/qa/fixture.json', 'utf8'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [];
const run = async (fn) => { try { await fn(); } catch (e) { results.push('FAIL block: ' + e.message.split('\n').slice(0, 12).join(' | ')); } };
const check = (ac, ok, note = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${ac}${note ? ' — ' + note : ''}`);

async function open(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 390, height: 844 }, hasTouch: opts.touch ?? true, isMobile: opts.mobile ?? true, reducedMotion: opts.reducedMotion ?? 'no-preference' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => results.push(`JS ERROR ${e.message}`));
  await page.addInitScript((d) => {
    localStorage.setItem('sc_pos_tutorial_seen_v1', '1');
    window.__calls = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd, args) => {
        window.__calls.push([cmd, args]);
        if (cmd === 'get_ledger') return args?.period && args.period.length === 7 ? d.get_ledger_month : d.get_ledger;
        if (cmd === 'import_status') return { done: true };
        if (cmd === 'plan_room') {
          // Test stand-in for the Rust planner: 8:00-21:00, the fixture's 9:00-15:00 booking is taken.
          const busy = args.excludeId ? [] : [['09:00', '15:00']];
          const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
          const free = (a, b) => !busy.some(([s, e]) => s < hhmm(b) && e > hhmm(a));
          const starts = [];
          for (let m = 480; m < 1260; m += 30) starts.push({ time: hhmm(m), free: free(m, m + 30) });
          const ends = [];
          if (args.start) {
            const from = Number(args.start.slice(0, 2)) * 60 + Number(args.start.slice(3));
            let run = true;
            for (let m = from + 30; m <= 1260; m += 30) {
              run = run && free(from, m);
              const h = (m - from) / 60;
              ends.push({ end: hhmm(m), hours: h, total: h <= 5 ? 1000 : h <= 10 ? 1500 : 2000, downpayment: 500, free: run });
            }
          }
          return { date: args.date, open: 8, close: 21, starts, ends, busy: busy.map(([start, end]) => ({ start, end, customerName: 'Thesis Group 4 of BS Computer Engineering' })) };
        }
        if (cmd === 'list_backups') return [];
        if (cmd === 'quote_room_booking') return { hours: 3, tierMinHours: 3, tierMaxHours: 5, base: 1000, includedPax: 6, extraPax: 0, extraPaxCharge: 0, total: 1000, downpayment: 500 };
        if (cmd === 'create_room_booking') return { ...d.list_room_bookings.bookings[0], downpayment: args.input.downpayment };
        if (cmd === 'delete_expense' || cmd === 'delete_sale' || cmd === 'delete_student') return { removed: args.id };
        if (cmd === 'restore_deleted') return { restored: args.id };
        if (cmd === 'record_sale') return d.get_ledger.sales[0];
        if (cmd in d) return d[cmd];
        return [];
      },
    };
  }, data);
  await page.goto((process.env.QA_URL ?? 'http://localhost:5179/'));
  await page.waitForTimeout(900);
  const skip = page.getByText('Skip Guide');
  if (await skip.count()) await skip.first().click();
  return { ctx, page };
}
const heading = (page) => page.evaluate(() => document.querySelector('main h1, main h2')?.textContent?.trim() ?? '');
const calls = (page, cmd) => page.evaluate((c) => window.__calls.filter((x) => x[0] === c), cmd);

async function swipe(page, fromSel, dx, dy = 0) {
  await page.evaluate(({ fromSel, dx, dy }) => {
    const el = document.querySelector(fromSel);
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 40);
    const t = (cx, cy) => new Touch({ identifier: 1, target: el, clientX: cx, clientY: cy });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(x, y)], changedTouches: [t(x, y)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(x + dx, y + dy)] }));
  }, { fromSel, dx, dy });
  await page.waitForTimeout(250);
}

// AC-10 remembered place, Today first
await run(async () => {
  const { ctx, page } = await open();
  check('AC-10 first open is Today', /Good (morning|afternoon|evening)/.test(await page.locator('main h1').innerText()));
  await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Room/ }).click();
  await page.locator('input[aria-label="Staff Name"]').fill('Mika');
  await page.reload(); await page.waitForTimeout(800);
  check('AC-10 reopens last tab', (await heading(page)).includes('Meeting Room'));
  check('AC-10 keeps staff name', (await page.locator('input[aria-label="Staff Name"]').inputValue()) === 'Mika');

  // AC-11 Today board
  await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Today/ }).click();
  await page.waitForTimeout(400);
  const t = await page.locator('main').innerText();
  check('AC-11 who is in', t.includes('Studying now') && t.includes('3'));
  check('AC-11 room', /Meeting room/.test(t));
  check('AC-11 sales total', t.includes('Sales today') && t.includes('₱300'));

  // AC-12/13 swipe
  await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Room/ }).click();
  await swipe(page, 'main', -120);
  await page.waitForTimeout(500);
  check('AC-12 swipe left goes forward', (await page.locator('main').innerText()).includes('Hourly Sales'));
  await swipe(page, 'main', -120);
  check('AC-12 stays at last tab', (await page.locator('main').innerText()).includes('Hourly Sales'));
  await swipe(page, 'main', 120);
  check('AC-12 swipe right goes back', (await heading(page)).includes('Meeting Room'));
  await swipe(page, 'main', -120, 100);
  check('AC-13 vertical-ish swipe ignored', (await heading(page)).includes('Meeting Room'));
  await swipe(page, 'main', -40);
  check('AC-13 short swipe ignored', (await heading(page)).includes('Meeting Room'));
  await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Food/ }).click();
  await page.waitForTimeout(300);
  await swipe(page, 'main input, main select', -150);
  check('AC-13 swipe from a field ignored', (await page.locator('main').innerText()).includes('Current Order'));
  await ctx.close();
});

// AC-14 keyboard on desktop
await run(async () => {
  const { ctx, page } = await open({ viewport: { width: 1280, height: 800 }, touch: false, mobile: false });
  await page.keyboard.press('4');
  await page.waitForTimeout(400);
  check('AC-14 key 4 goes to Room', (await page.locator('main').innerText()).includes('Meeting Room'), (await page.locator('main').innerText()).slice(0, 60));
  await page.keyboard.press('n');
  await page.waitForTimeout(300);
  check('AC-14 n opens new booking', await page.getByRole('dialog', { name: 'New booking' }).isVisible());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Esc closes the sheet', (await page.getByRole('dialog').count()) === 0);
  await page.keyboard.press('/');
  await page.waitForTimeout(400);
  check('AC-14 / focuses student search', await page.evaluate(() => (document.activeElement?.id ?? '') === 'quick-timein-name'));
  await page.keyboard.press('5');
  check('AC-14 typing in a field does not switch tabs', (await page.evaluate(() => document.activeElement?.value)) === '5');
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('?');
  await page.waitForTimeout(300);
  check('AC-14 ? opens the guide', (await page.getByText(/MISSION 1 OF/i).count()) > 0);
  await ctx.close();
});

// AC-15 quick actions, AC-9/AC-3/AC-5 booking form
await run(async () => {
  const { ctx, page } = await open();
  const fab = page.getByRole('button', { name: 'Quick actions' });
  await fab.click();
  const items = await page.getByRole('menuitem').allInnerTexts();
  check('AC-15 four actions', items.length === 4 && ['Time In', 'New booking', 'Sell food', 'Record expense'].every((l) => items.some((i) => i.includes(l))), items.join(' | '));
  await page.getByRole('menuitem', { name: /Record expense/ }).click();
  await page.waitForTimeout(400);
  check('AC-15 record expense opens the form', (await page.locator('main form').count()) > 0 && (await page.locator('main').innerText()).includes('Record Expense'));
  await fab.click(); await page.getByRole('menuitem', { name: /Sell food/ }).click(); await page.waitForTimeout(300);
  check('AC-15 sell food opens Food POS', (await page.locator('main').innerText()).includes('Current Order'));
  await fab.click(); await page.getByRole('menuitem', { name: /Time In/ }).click(); await page.waitForTimeout(500);
  check('AC-15 time in focuses search', await page.evaluate(() => (document.activeElement?.id ?? '') === 'quick-timein-name'));
  await fab.click(); await page.getByRole('menuitem', { name: /New booking/ }).click(); await page.waitForTimeout(500);
  check('AC-15 new booking opens the form', await page.getByRole('dialog', { name: 'New booking' }).isVisible());

  const dialog = page.getByRole('dialog', { name: 'New booking' });
  const book = dialog.getByRole('button', { name: /^(Book for|Enter customer|Pick a)/ });
  check('Booking: opens with nothing chosen, the button says what is missing', (await book.innerText()) === 'Enter customer name' && await book.isDisabled());
  const bodyScroll = await page.evaluate(() => { const b = document.querySelector('[role="dialog"] .overflow-y-auto'); return [b.scrollWidth, b.clientWidth]; });
  check('Booking AC-8 sheet never scrolls sideways', bodyScroll[0] <= bodyScroll[1], JSON.stringify(bodyScroll));
  check('Booking AC-7 booked times are not offered', (await dialog.getByRole('button', { name: '9:00 AM', exact: true }).count()) === 0 && (await dialog.getByText('Booked 9:00 AM to 3:00 PM').count()) === 1);
  await page.locator('#room-name').fill('Group 7');
  check('Booking: then asks for a start', (await book.innerText()) === 'Pick a start time');
  await dialog.getByRole('button', { name: '3:00 PM', exact: true }).click();
  await page.waitForTimeout(300);
  check('Booking: then asks for an end', (await book.innerText()) === 'Pick an end time');
  await dialog.getByRole('button', { name: /^Until 5:00 PM/ }).click();
  check('Booking AC-6 footer shows the chosen slot', (await dialog.innerText()).includes('3:00 PM to 5:00 PM · 2 h'));
  const down = page.locator('#room-down');
  check('AC-9 field shows the suggestion', (await down.inputValue()) === '500');
  await down.fill('0');
  check('AC-5 zero refused in the form', (await page.getByText('Enter ₱1 to ₱1,000.').count()) === 1 && await book.isDisabled());
  await down.fill('1001');
  check('AC-5 above total refused in the form', await book.isDisabled());
  await page.getByRole('button', { name: /Use suggested/ }).click();
  check('AC-9 back to the suggestion', (await down.inputValue()) === '500');
  await down.fill('300');
  const box = await book.boundingBox();
  check('Booking AC-8 Book button visible without scrolling', box && box.y + box.height <= 844, JSON.stringify(box));
  await book.click();
  await page.waitForTimeout(300);
  const created = await calls(page, 'create_room_booking');
  check('AC-3 form sends the typed downpayment', created.at(-1)?.[1]?.input?.downpayment === 300, JSON.stringify(created.at(-1)?.[1]?.input?.downpayment));
  const sent = created.at(-1)?.[1]?.input ?? {};
  check('Booking AC-6 books exactly the tapped slot', sent.startAt?.endsWith('T15:00') && sent.endAt?.endsWith('T17:00'), `${sent.startAt} ${sent.endAt}`);
  await ctx.close();
});

// AC-16 undo
await run(async () => {
  const { ctx, page } = await open();
  await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Ledger/ }).click();
  await page.waitForTimeout(400);
  await page.locator('main button', { hasText: 'Expenses (' }).click();
  await page.getByRole('button', { name: /^Delete .* expense$/ }).first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete expense' }).click();
  await page.waitForTimeout(300);
  check('AC-16 undo toast after delete', await page.getByRole('status').filter({ hasText: 'deleted' }).isVisible());
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(300);
  const restored = await calls(page, 'restore_deleted');
  check('AC-16 undo restores that expense', restored.length === 1 && restored[0][1].kind === 'expense', JSON.stringify(restored));

  await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Food/ }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /^Americano/ }).click();
  await page.getByRole('button', { name: /^Iced Latte/ }).click();
  await page.getByRole('button', { name: /^Clear/ }).click();
  check('AC-16 cart cleared', !(await page.locator('main').innerText()).includes('Charge ₱140'));
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(200);
  check('AC-16 undo brings the order back', (await page.locator('main').innerText()).includes('Charge ₱140'));
  await ctx.close();
});

// AC-17 celebration on a paid sale
for (const rm of ['no-preference', 'reduce']) {
  await run(async () => {
    const { ctx, page } = await open({ reducedMotion: rm });
    await page.getByRole('navigation', { name: /Mobile/ }).getByRole('button', { name: /Food/ }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: /^Americano/ }).click();
    await page.getByRole('button', { name: /^Charge/ }).first().click();
    await page.getByRole('button', { name: /^Confirm Payment/ }).click();
    await page.waitForTimeout(150);
    const names = await page.evaluate(() => document.getAnimations().map((a) => a.animationName));
    const shown = await page.getByText('Paid in full').isVisible();
    if (rm === 'reduce') check('AC-17 no celebration with reduced motion', shown && !names.includes('sc-burst'), JSON.stringify(names));
    else check('AC-17 celebration on paid in full', shown && names.includes('sc-burst') && names.includes('sc-pop'), JSON.stringify(names));
    await ctx.close();
  });
}

// AC-18 motion and reduced motion
await run(async () => {
  const { ctx, page } = await open({ viewport: { width: 1280, height: 800 }, touch: false, mobile: false });
  await page.evaluate(() => {
    window.__anims = [];
    document.addEventListener('animationstart', (e) => window.__anims.push(e.animationName + ':' + getComputedStyle(e.target).animationDuration), true);
  });
  await page.keyboard.press('4');
  await page.waitForTimeout(400);
  const durations = await page.evaluate(() => window.__anims.map((a) => parseFloat(a.split(':')[1]) * 1000));
  check('AC-18 tab change animates under 250 ms', durations.length > 0 && durations.every((d) => d < 250), JSON.stringify(durations));
  await ctx.close();
  const r = await open({ viewport: { width: 1280, height: 800 }, touch: false, mobile: false, reducedMotion: 'reduce' });
  await r.page.keyboard.press('4');
  await r.page.keyboard.press('n');
  await r.page.waitForTimeout(100);
  const left = await r.page.evaluate(() => document.getAnimations().map((a) => (a.animationName || a.transitionProperty) + ' on ' + (a.effect.target?.className?.baseVal ?? a.effect.target?.className ?? '').slice(0, 60)));
  check('AC-18 no animation with reduced motion', left.length === 0, JSON.stringify(left));
  await r.ctx.close();
});

await browser.close();
console.log(results.join('\n'));
if (results.some((r) => !r.startsWith('PASS'))) process.exit(1);
