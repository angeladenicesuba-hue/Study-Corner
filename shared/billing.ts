import { RateTier, PlanRate, PlanSub, DayHours, ShortStayRule } from './types';

export const DEFAULT_TIERS: RateTier[] = [
  { maxHours: 2,  label: '1-2 hours',   nonMember: 80,  member: 70  },
  { maxHours: 5,  label: '3-5 hours',   nonMember: 130, member: 120 },
  { maxHours: 10, label: '6-10 hours',  nonMember: 190, member: 180 },
  { maxHours: 13, label: '11-13 hours', nonMember: 230, member: 210 },
];

export const DEFAULT_PLANS: PlanRate[] = [
  { type: 'weekly',     label: 'Weekly (7 Days)',      days: 7,  nonMember: 1000, member: 800  },
  { type: 'semi_month', label: 'Semi-Month (15 Days)', days: 15, nonMember: 1700, member: 1500 },
  { type: 'monthly',    label: 'Monthly (30 Days)',    days: 30, nonMember: 2500, member: 2200 },
];

export const DEFAULT_OPEN_HOUR = 8;   // 8:00 AM
export const DEFAULT_CLOSE_HOUR = 21; // 9:00 PM

/** Index 0 = Sunday ... 6 = Saturday. */
export const DEFAULT_WEEKLY_HOURS: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
  open: DEFAULT_OPEN_HOUR,
  close: d === 0 || d === 6 ? 20 : DEFAULT_CLOSE_HOUR,
}));

export const DEFAULT_SHORT_STAY_RULES: ShortStayRule[] = [
  { upToMinutes: 30, nonMember: 0, member: 0 },
  { upToMinutes: 60, nonMember: 50, member: 50 },
];

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** A Date whose UTC fields read Manila wall-clock time, whatever the device time zone is. */
function manilaClock(date: Date): Date {
  return new Date(date.getTime() + MANILA_OFFSET_MS);
}

/** Today's date in Manila as YYYY-MM-DD. */
export function manilaToday(date: Date = new Date()): string {
  return manilaClock(date).toISOString().slice(0, 10);
}

/** Manila hour (0-23) and day of month of a timestamp, for charts. */
export function manilaHour(iso: string): number {
  return manilaClock(new Date(iso)).getUTCHours();
}
export function manilaDayOfMonth(iso: string): number {
  return manilaClock(new Date(iso)).getUTCDate();
}

/** Formats a timestamp in Manila time, e.g. "2:30 PM" or with the date. */
export function formatManila(iso: string, withDate = false): string {
  return new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
    ...(withDate ? { year: 'numeric', month: 'short', day: 'numeric' } : {}),
  });
}

/**
 * Hours for the weekday of `date`. Older settings without weeklyHours
 * fall back to openHour/closeHour for every day.
 */
export function hoursForDate(
  settings: { weeklyHours?: DayHours[]; openHour: number; closeHour: number },
  date: Date
): DayHours {
  const day = settings.weeklyHours?.[manilaClock(date).getUTCDay()];
  return day ?? { open: settings.openHour, close: settings.closeHour };
}

/**
 * No grace period: any started hour counts as a full hour.
 * Minimum 1 hour for any check-in.
 * Example: 1m -> 1h, 60m -> 1h, 61m -> 2h, 120m -> 2h, 121m -> 3h.
 */
export function billableHours(minutes: number): number {
  if (minutes <= 0) return 1;
  return Math.max(1, Math.ceil(minutes / 60));
}

const ISO_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Parses an ISO timestamp, treating offset-free timestamps as Manila (+08:00) time. */
function parseIsoMs(iso: string): number {
  const trimmed = iso.trim();
  if (!ISO_TZ_RE.test(trimmed) && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed)) {
    const ms = Date.parse(`${trimmed.replace(' ', 'T')}+08:00`);
    if (!Number.isNaN(ms)) return ms;
  }
  return Date.parse(trimmed);
}

/**
 * Caps effective checkout time at closing hour (default 9:00 PM Manila time on the same day)
 * so a forgotten Time Out does not overcharge the customer past operating hours.
 */
export function computeElapsedMinutes(
  timeInIso: string,
  timeOutIso: string,
  closeHour: number = DEFAULT_CLOSE_HOUR
): number {
  const startMs = parseIsoMs(timeInIso);
  const endMs = parseIsoMs(timeOutIso);

  const manilaStart = new Date(startMs + MANILA_OFFSET_MS);
  const closingMs =
    Date.UTC(
      manilaStart.getUTCFullYear(),
      manilaStart.getUTCMonth(),
      manilaStart.getUTCDate(),
      closeHour,
      0,
      0,
      0
    ) - MANILA_OFFSET_MS;

  const effectiveEndMs = endMs > closingMs && startMs < closingMs ? closingMs : endMs;
  const diffMs = effectiveEndMs - startMs;
  return Math.max(1, Math.ceil(diffMs / 60000));
}

export function selectTier(
  minutes: number,
  tiers: RateTier[] = DEFAULT_TIERS
): { tier: RateTier; hours: number } {
  const hours = billableHours(minutes);
  const sorted = [...tiers].sort((a, b) => a.maxHours - b.maxHours);
  const matched = sorted.find((t) => hours <= t.maxHours) ?? sorted[sorted.length - 1];
  return { tier: matched, hours };
}

export function computeTimeCharge(
  minutes: number,
  isMember: boolean,
  hasActivePlan: boolean = false,
  tiers: RateTier[] = DEFAULT_TIERS,
  shortStays: ShortStayRule[] = DEFAULT_SHORT_STAY_RULES
): { amount: number; hours: number; tierLabel: string } {
  const rule = [...shortStays]
    .sort((a, b) => a.upToMinutes - b.upToMinutes)
    .find((r) => minutes <= r.upToMinutes);
  if (rule) {
    const hours = billableHours(minutes);
    if (hasActivePlan) {
      return { amount: 0, hours, tierLabel: `Covered by Plan (${hours}h stayed)` };
    }
    return {
      amount: isMember ? rule.member : rule.nonMember,
      hours,
      tierLabel: `Up to ${rule.upToMinutes} min (${isMember ? 'Member' : 'Non-Member'})`,
    };
  }
  const { tier, hours } = selectTier(minutes, tiers);
  if (hasActivePlan) {
    return {
      amount: 0,
      hours,
      tierLabel: `Covered by Plan (${hours}h stayed)`,
    };
  }
  const amount = isMember ? tier.member : tier.nonMember;
  return {
    amount,
    hours,
    tierLabel: `${tier.label} (${isMember ? 'Member' : 'Non-Member'})`,
  };
}

/**
 * Checks whether a time is within operating hours (default 8:00 AM to 8:59 PM).
 */
export function isWithinOperatingHours(
  date: Date,
  openHour: number = DEFAULT_OPEN_HOUR,
  closeHour: number = DEFAULT_CLOSE_HOUR
): boolean {
  const h = manilaClock(date).getUTCHours();
  return h >= openHour && h < closeHour;
}

/**
 * Checks if it is approaching closing time (8:45 PM to 8:59 PM).
 */
export function isClosingSoon(
  date: Date,
  closeHour: number = DEFAULT_CLOSE_HOUR
): boolean {
  const clock = manilaClock(date);
  const h = clock.getUTCHours();
  const m = clock.getUTCMinutes();
  return h === closeHour - 1 && m >= 45;
}

/**
 * Computes inclusive end date (YYYY-MM-DD) for consecutive-day plans.
 * Example: startDate 2026-11-01 + 7 days = valid through 2026-11-07.
 */
export function computePlanEndDate(startDateYmd: string, days: number): string {
  const [y, m, d] = startDateYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.max(1, days) - 1);
  return dt.toISOString().slice(0, 10);
}

export function isPlanActiveOnDate(plan: Pick<PlanSub, 'startDate' | 'endDate' | 'active'>, dateYmd: string): boolean {
  if (!plan.active) return false;
  return dateYmd >= plan.startDate && dateYmd <= plan.endDate;
}

export function formatPeso(amount: number): string {
  return `₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
