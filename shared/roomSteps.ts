import { formatPeso } from './billing';
import type { RoomBooking } from './types';

export type StepState = 'done' | 'current' | 'todo';

export interface Step {
  label: string;
  detail: string;
  state: StepState;
}

/** States for `count` steps in order, with step `current` (0-based) in progress; `current >= count` means all done. */
export function stepStates(count: number, current: number): StepState[] {
  return Array.from({ length: count }, (_, i) => (i < current ? 'done' : i === current ? 'current' : 'todo'));
}

const REACHED: Record<string, number> = { pending: 1, reserved: 2, in_use: 3, done: 4 };

/** Where a room booking is and what comes next; null once cancelled. */
export function bookingSteps(b: Pick<RoomBooking, 'status' | 'paid' | 'downpayment' | 'balance'>): Step[] | null {
  const reached = REACHED[b.status];
  if (reached === undefined) return null;
  const states = stepStates(4, reached);
  return [
    { label: 'Booked', detail: 'Slot held' },
    { label: 'Down\u00ADpayment', detail: reached > 1 ? `${formatPeso(b.paid)} paid` : `Take ${formatPeso(b.downpayment)} or any amount` },
    { label: 'Start session', detail: 'When the group arrives' },
    {
      label: 'Checkout',
      detail: b.status === 'done' ? 'Paid in full' : reached > 1 ? `Balance ${formatPeso(b.balance)}` : 'Balance and extras',
    },
  ].map((s, i) => ({ ...s, state: states[i] }));
}

/**
 * The booking form's downpayment: the suggested default until staff type (`typed` null), then theirs.
 * `amount` is null while the text is not a whole peso amount from ₱1 to the room total.
 */
export function downpaymentField(
  typed: string | null,
  suggested: number | undefined,
  total: number | undefined,
): { value: string; amount: number | null; error: string } {
  const value = typed ?? (suggested === undefined ? '' : String(suggested));
  if (value === '' && typed === null) return { value, amount: null, error: '' };
  const n = Number(value.trim());
  const ok = value.trim() !== '' && Number.isInteger(n) && n >= 1 && (total === undefined || n <= total);
  return ok ? { value, amount: n, error: '' } : { value, amount: null, error: `Enter ₱1 to ${formatPeso(total ?? 0)}` };
}

/** One day from the Rust room planner (`plan_room`). */
export interface RoomPlan {
  date: string;
  open: number;
  close: number;
  starts: Array<{ time: string; free: boolean }>;
  ends: Array<{ end: string; hours: number; total: number; downpayment: number; free: boolean }>;
  busy: Array<{ start: string; end: string; customerName: string }>;
}

/** The chosen start while it is free, else nothing: the form never moves a booking on its own. */
export function pickStart(starts: RoomPlan['starts'], wanted: string): string {
  return starts.some((s) => s.time === wanted && s.free) ? wanted : '';
}

/** The chosen end while it is free, else nothing. */
export function pickEnd(ends: RoomPlan['ends'], current: string): string {
  return ends.some((e) => e.end === current && e.free) ? current : '';
}

/** Free starts in Morning (before 12), Afternoon (before 5 PM) and Evening; empty groups left out. */
export function startGroups(starts: RoomPlan['starts']): Array<{ label: string; times: string[] }> {
  const groups = [
    { label: 'Morning', times: [] as string[] },
    { label: 'Afternoon', times: [] as string[] },
    { label: 'Evening', times: [] as string[] },
  ];
  for (const s of starts) {
    if (!s.free) continue;
    const h = Number(s.time.slice(0, 2));
    groups[h < 12 ? 0 : h < 17 ? 1 : 2].times.push(s.time);
  }
  return groups.filter((g) => g.times.length > 0);
}

/**
 * End times to offer: whole hours after the start plus the last free end (up to the next booking or
 * closing), or every free half hour. A price shows only where it changes, since rates come in tiers.
 */
export function endChoices(ends: RoomPlan['ends'], halfHours: boolean): Array<{ end: string; hours: number; total: number; showPrice: boolean }> {
  const free = ends.filter((e) => e.free);
  const last = free.at(-1);
  const shown = halfHours ? free : free.filter((e) => Number.isInteger(e.hours) || e === last);
  return shown.map((e, i) => ({ end: e.end, hours: e.hours, total: e.total, showPrice: i === 0 || e.total !== shown[i - 1].total }));
}

/** The Book button says what is still missing, then what it will do. */
export function bookLabel(f: { name: string; start: string; end: string; editing: boolean }): string {
  if (!f.name.trim()) return 'Enter customer name';
  if (!f.start) return 'Pick a start time';
  if (!f.end) return 'Pick an end time';
  return f.editing ? 'Save changes' : `Book for ${f.name.trim()}`;
}

/** 0.5 → "30 min", 2 → "2 h". */
export function lengthLabel(hours: number): string {
  return hours < 1 ? `${Math.round(hours * 60)} min` : `${hours} h`;
}
