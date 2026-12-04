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
