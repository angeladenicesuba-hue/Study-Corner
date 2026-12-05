import { describe, expect, it } from 'vitest';
import { loadPlace, savePlace, shortcutFor, swipeTarget, todaySummary } from './nav';

const memory = (seed: Record<string, string> = {}) => {
  const data = { ...seed };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v), data };
};

describe('remembered place (AC-10)', () => {
  it('opens on Today the first time', () => {
    expect(loadPlace(memory())).toEqual({ section: 'today', studyTab: 'whos_in', staffName: 'Front Desk' });
  });

  it('reopens the last tab, Study sub-tab and staff name', () => {
    const store = memory();
    savePlace(store, { section: 'room', studyTab: 'plans', staffName: 'Mika' });
    expect(loadPlace(store)).toEqual({ section: 'room', studyTab: 'plans', staffName: 'Mika' });
  });

  it('ignores broken or unknown saved values', () => {
    expect(loadPlace(memory({ sc_place_v1: '{nope' })).section).toBe('today');
    expect(loadPlace(memory({ sc_place_v1: '{"section":"bogus","studyTab":"x","staffName":""}' }))).toEqual({
      section: 'today', studyTab: 'whos_in', staffName: 'Front Desk',
    });
  });
});

describe('swipeTarget (AC-12, AC-13)', () => {
  it('moves one tab per swipe: left goes forward, right goes back', () => {
    expect(swipeTarget('study', -80, 10, false)).toBe('food');
    expect(swipeTarget('study', 80, 10, false)).toBe('today');
  });

  it('stays put at the ends', () => {
    expect(swipeTarget('today', 120, 0, false)).toBeNull();
    expect(swipeTarget('ledger', -120, 0, false)).toBeNull();
  });

  it('needs 60 px and a mostly sideways move', () => {
    expect(swipeTarget('study', -59, 0, false)).toBeNull();
    expect(swipeTarget('study', -60, 0, false)).toBe('food');
    expect(swipeTarget('study', -80, 70, false)).toBeNull();
  });

  it('ignores swipes that start in a field, slider or scroller, and the Settings screen', () => {
    expect(swipeTarget('study', -120, 0, true)).toBeNull();
    expect(swipeTarget('settings', -120, 0, false)).toBeNull();
  });
});

describe('shortcutFor (AC-14)', () => {
  it('maps number keys to tabs in nav order', () => {
    expect(shortcutFor('1', false)).toEqual({ kind: 'section', section: 'today' });
    expect(shortcutFor('5', false)).toEqual({ kind: 'section', section: 'ledger' });
  });

  it('maps / n ? to search, new booking and the guide', () => {
    expect(shortcutFor('/', false)).toEqual({ kind: 'timeIn' });
    expect(shortcutFor('n', false)).toEqual({ kind: 'newBooking' });
    expect(shortcutFor('?', false)).toEqual({ kind: 'help' });
  });

  it('does nothing while typing or for other keys', () => {
    expect(shortcutFor('1', true)).toBeNull();
    expect(shortcutFor('n', true)).toBeNull();
    expect(shortcutFor('x', false)).toBeNull();
    expect(shortcutFor('6', false)).toBeNull();
  });
});

describe('todaySummary (AC-11)', () => {
  const booking = (id: string, start: string, end: string, status = 'reserved') =>
    ({ id, customerName: id, startAt: `2026-12-05T${start}`, endAt: `2026-12-05T${end}`, status }) as any;

  it('counts who is in, lists today\'s open bookings with the next one first, and totals sales', () => {
    const s = todaySummary({
      nowLocal: '2026-12-05T13:00',
      visits: [{ customerName: 'Ana Lim' }, { customerName: 'Ben Tan' }] as any,
      bookings: [
        booking('late', '16:00', '19:00'),
        booking('over', '09:00', '11:00', 'done'),
        booking('now', '12:00', '14:00', 'in_use'),
        booking('gone', '08:00', '10:00'),
        booking('cancelled', '15:00', '16:00', 'cancelled'),
        { ...booking('tomorrow', '10:00', '12:00'), startAt: '2026-12-06T10:00', endAt: '2026-12-06T12:00' },
      ],
      sales: [{ total: 300 }, { total: 155 }] as any,
    });
    expect(s.checkedIn).toBe(2);
    expect(s.names).toEqual(['Ana Lim', 'Ben Tan']);
    expect(s.bookings.map((b) => b.id)).toEqual(['now', 'late']);
    expect(s.salesTotal).toBe(455);
    expect(s.salesCount).toBe(2);
  });

  it('is empty on a quiet day', () => {
    const s = todaySummary({ nowLocal: '2026-12-05T08:00', visits: [], bookings: [], sales: [] });
    expect(s).toEqual({ checkedIn: 0, names: [], bookings: [], salesTotal: 0, salesCount: 0 });
  });
});
