import type { RoomBooking, SaleRecord, Visit } from '@shared/types';

/** Bottom and top nav order; swipes and number keys follow it. */
export const SECTIONS = ['today', 'study', 'food', 'room', 'ledger'] as const;
export type MainSection = (typeof SECTIONS)[number];
export type Section = MainSection | 'settings';
export type StudyTab = 'whos_in' | 'plans' | 'registrations';
const STUDY_TABS: StudyTab[] = ['whos_in', 'plans', 'registrations'];

export interface Place {
  section: Section;
  studyTab: StudyTab;
  staffName: string;
}

const PLACE_KEY = 'sc_place_v1';
const FIRST_PLACE: Place = { section: 'today', studyTab: 'whos_in', staffName: 'Front Desk' };

/** Where this device left off; Today on first use. Settings is never restored. */
export function loadPlace(store: Pick<Storage, 'getItem'>): Place {
  let saved: Partial<Place> = {};
  try {
    saved = JSON.parse(store.getItem(PLACE_KEY) ?? '{}') ?? {};
  } catch {
    saved = {};
  }
  return {
    section: SECTIONS.includes(saved.section as MainSection) ? (saved.section as MainSection) : FIRST_PLACE.section,
    studyTab: STUDY_TABS.includes(saved.studyTab as StudyTab) ? (saved.studyTab as StudyTab) : FIRST_PLACE.studyTab,
    staffName: typeof saved.staffName === 'string' && saved.staffName.trim() ? saved.staffName : FIRST_PLACE.staffName,
  };
}

export function savePlace(store: Pick<Storage, 'setItem'>, place: Place): void {
  try {
    store.setItem(PLACE_KEY, JSON.stringify(place));
  } catch {
    // Private mode or full storage: the app still works, it just forgets.
  }
}

const SWIPE_MIN_PX = 60;

/**
 * The tab a horizontal swipe moves to: left goes forward, right goes back. Null for short or
 * mostly vertical moves, at either end, on Settings, or when the swipe began in a field, slider or scroller.
 */
export function swipeTarget(current: Section, dx: number, dy: number, startedInBlocked: boolean): MainSection | null {
  if (startedInBlocked || current === 'settings') return null;
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy) * 1.5) return null;
  const i = SECTIONS.indexOf(current) + (dx < 0 ? 1 : -1);
  return SECTIONS[i] ?? null;
}

export type Intent =
  | { kind: 'section'; section: MainSection }
  | { kind: 'timeIn' }
  | { kind: 'newBooking' }
  | { kind: 'sell' }
  | { kind: 'expense' }
  | { kind: 'help' };

/** Desktop shortcuts; nothing while the user is typing in a field. */
export function shortcutFor(key: string, inTextField: boolean): Intent | null {
  if (inTextField) return null;
  const n = Number(key);
  if (Number.isInteger(n) && n >= 1 && n <= SECTIONS.length) return { kind: 'section', section: SECTIONS[n - 1] };
  if (key === '/') return { kind: 'timeIn' };
  if (key === 'n' || key === 'N') return { kind: 'newBooking' };
  if (key === '?') return { kind: 'help' };
  return null;
}

export interface TodaySummary {
  checkedIn: number;
  names: string[];
  /** Today's open bookings that have not ended, earliest first. */
  bookings: RoomBooking[];
  salesTotal: number;
  salesCount: number;
}

const OPEN = ['pending', 'reserved', 'in_use'];

/** `nowLocal` is Manila time as `YYYY-MM-DDTHH:mm`, the same shape as booking times. */
export function todaySummary(input: {
  nowLocal: string;
  visits: Pick<Visit, 'customerName'>[];
  bookings: RoomBooking[];
  sales: Pick<SaleRecord, 'total'>[];
}): TodaySummary {
  const today = input.nowLocal.slice(0, 10);
  const bookings = input.bookings
    .filter((b) => b.startAt.startsWith(today) && OPEN.includes(b.status) && b.endAt > input.nowLocal)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  return {
    checkedIn: input.visits.length,
    names: input.visits.map((v) => v.customerName),
    bookings,
    salesTotal: input.sales.reduce((s, x) => s + x.total, 0),
    salesCount: input.sales.length,
  };
}
