import { chromium } from 'playwright-core';
import fs from 'fs';
const data = JSON.parse(fs.readFileSync(process.env.QA_DATA ?? 'scripts/qa/fixture.json', 'utf8'));
const out = process.argv[2] ?? 'qa-out';
const only = process.argv[3];
fs.mkdirSync(out, { recursive: true });
const sizes = [[360, 740, 'sphone'], [390, 844, 'phone'], [768, 1024, 'tablet'], [1280, 800, 'desktop']];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const report = [];

const detect = () => {
  const W = Math.min(innerWidth, visualViewport.width), issues = [];
  if (innerWidth > visualViewport.width + 1) issues.push(`ZOOMED OUT: layout ${innerWidth} > screen ${visualViewport.width}`);
  for (const c of [document.documentElement, document.body, document.querySelector('main')]) if (c && c.scrollWidth > W + 1) issues.push(`WIDE ${c.tagName} ${c.scrollWidth} > ${W}`);
  if (document.documentElement.scrollWidth > W + 1) issues.push(`PAGE scrolls sideways: ${document.documentElement.scrollWidth} > ${W}`);
  const inScroller = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.position === 'fixed' && r.bottom < 0) continue;
    const oy = cs.overflowY;
    if ((oy === 'auto' || oy === 'scroll') && !el.hasAttribute('data-scroll-x') && el.scrollWidth > el.clientWidth + 1) issues.push(`SIDEWAYS SCROLL in a vertical scroller ${el.scrollWidth} > ${el.clientWidth}: ${el.tagName}.${String(el.className).slice(0, 60)}`);
    if ((r.right > W + 1 || r.left < -1) && !inScroller(el) && el.children.length === 0) issues.push(`OFF-SCREEN x=${Math.round(r.left)}..${Math.round(r.right)}: ${el.tagName} "${name(el)}"`);
    if (el.children.length === 0 && el.clientWidth > 2 && el.scrollWidth > el.clientWidth + 1 && (cs.overflow === 'hidden' || cs.textOverflow === 'ellipsis' || cs.overflowX === 'hidden') && el.innerText) issues.push(`CLIPPED text ${el.scrollWidth}>${el.clientWidth}: "${name(el)}"`);
    if (W < 768 && el.matches('button, a, input, select, [role=button]') && !el.closest('[aria-hidden=true]') && r.height < 36 && r.width > 0 && el.type !== 'checkbox' && el.type !== 'radio') issues.push(`SMALL tap target ${Math.round(r.width)}x${Math.round(r.height)}: ${el.tagName} "${name(el)}"`);
  }
  return [...new Set(issues)];
};

for (const [w, h, tag] of sizes) {
  if (only && tag !== only) continue;
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: w < 768, hasTouch: w < 1024 });
  page.on('pageerror', (e) => report.push(`[${tag}] JS ERROR ${e.message}`));
  await page.addInitScript((d) => {
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd, args) => {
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
        if (cmd === 'quote_room_booking') return { hours: 3, tierMinHours: 3, tierMaxHours: 5, base: 1000, includedPax: 6, extraPax: 0, extraPaxCharge: 0, total: 1000, downpayment: 500 };
        if (cmd === 'list_backups') return [{ name: 'study-corner-2026-12-05-0800.json', path: '/x/study-corner-2026-12-05-0800.json', size: 182345, modifiedAt: '2026-12-05T00:00:00.000Z' }];
        if (cmd === 'quote_room_booking') return d.list_room_bookings.bookings[0] && { hours: 3, tierMinHours: 3, tierMaxHours: 5, base: 1000, includedPax: 6, extraPax: 0, extraPaxCharge: 0, total: 1000, downpayment: 500 };
        if (cmd in d) return d[cmd];
        if (cmd === 'sheet_preview') return { headers: [], rows: [] };
        return [];
      },
    };
  }, data);
  await page.goto((process.env.QA_URL ?? 'http://localhost:5179/'));
  await page.waitForTimeout(1200);
  const skip = page.getByText('Skip Guide');
  if (await skip.count()) await skip.first().click();
  const shot = async (name, fn) => {
    try { await fn(); } catch (e) { report.push(`[${tag}] ${name}: could not open (${e.message.split('\n')[0]})`); return; }
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${tag}-${name}.png`, fullPage: !(await page.locator('[role=dialog]').count()) });
    for (const i of await page.evaluate(detect)) report.push(`[${tag}] ${name}: ${i}`);
  };
  const nav = (label) => page.getByRole('navigation', { name: /Navigation/ }).last().getByRole('button', { name: new RegExp(label) }).click({ timeout: 4000 });
  const sub = (label) => page.getByRole('tab', { name: new RegExp(label) }).first().click({ timeout: 4000 });
  await shot('today', async () => {});
  await shot('quick-actions', () => page.getByRole('button', { name: 'Quick actions' }).click({ timeout: 4000 }));
  await page.keyboard.press('Escape');
  await shot('study-whosin', () => nav('Study'));
  await shot('study-plans', () => sub('Plans & Members'));
  await shot('study-registrations', () => sub('Registrations'));
  await shot('food', () => nav('Food POS'));
  await shot('food-cart', async () => { await page.getByRole('button', { name: /^Americano/ }).first().click(); await page.getByRole('button', { name: /^Butterscotch/ }).first().click(); });
  await shot('room', () => nav('Room'));
  await shot('room-booking', async () => { await page.locator('button', { hasText: 'Thesis Group 4' }).first().click(); });
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: /^close/i }).first().click({ timeout: 800 }).catch(() => {});
  await shot('room-new', () => page.getByRole('button', { name: /New booking/ }).first().click({ timeout: 4000 }));
  await shot('room-new-chosen', async () => {
    await page.locator('#room-name').fill('Thesis Group 7');
    await page.getByRole('button', { name: '3:00 PM', exact: true }).click({ timeout: 4000 });
    await page.getByRole('button', { name: /^Until 6:00 PM/ }).click({ timeout: 4000 });
  });
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: /^close/i }).first().click({ timeout: 800 }).catch(() => {});
  await shot('ledger', () => nav('Ledger'));
  for (const t of ['Menu & Rates', 'QR & Display', 'Sheet', 'Backups & App']) {
    await shot('settings-' + t.split(' ')[0].toLowerCase(), async () => {
      if (!(await page.getByText('Menu & Rates').count())) await page.getByRole('button', { name: 'Settings', exact: true }).first().click({ timeout: 4000 });
      await page.getByRole('button', { name: t }).first().click({ timeout: 4000 });
    });
  }
  await page.close();
}
await browser.close();
fs.writeFileSync(`${out}/report.txt`, report.join('\n'));
console.log(report.length + ' issues');
if (report.length) process.exit(1);
