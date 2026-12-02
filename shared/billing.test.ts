import { describe, it, expect } from 'vitest';
import {
  billableHours,
  computeTimeCharge,
  computeElapsedMinutes,
  computePlanEndDate,
  isPlanActiveOnDate,
  isWithinOperatingHours,
  isClosingSoon,
  hoursForDate,
  DEFAULT_WEEKLY_HOURS,
  manilaToday,
} from './billing';

describe('Study Corner Billing Rules (Feb 2, 2026 Price List)', () => {
  it('enforces NO grace period: any minute past an hour rounds up to the next hour', () => {
    expect(billableHours(1)).toBe(1);
    expect(billableHours(45)).toBe(1);
    expect(billableHours(60)).toBe(1);
    expect(billableHours(61)).toBe(2);
    expect(billableHours(120)).toBe(2);
    expect(billableHours(121)).toBe(3); // 2h 01m -> 3 hours
    expect(billableHours(300)).toBe(5); // 5h 00m -> 5 hours
    expect(billableHours(301)).toBe(6); // 5h 01m -> 6 hours
    expect(billableHours(600)).toBe(10); // 10h 00m -> 10 hours
    expect(billableHours(601)).toBe(11); // 10h 01m -> 11 hours
  });

  it('computes exact non-member and member tier prices', () => {
    // 1-2 hours: 80 non-member, 70 member
    expect(computeTimeCharge(120, false).amount).toBe(80);
    expect(computeTimeCharge(120, true).amount).toBe(70);

    // 2h 01m -> 3-5 hours tier: 130 non-member, 120 member
    expect(computeTimeCharge(121, false).amount).toBe(130);
    expect(computeTimeCharge(121, true).amount).toBe(120);

    // 5h 01m -> 6-10 hours tier: 190 non-member, 180 member
    expect(computeTimeCharge(301, false).amount).toBe(190);
    expect(computeTimeCharge(301, true).amount).toBe(180);

    // 10h 01m -> 11-13 hours tier: 230 non-member, 210 member
    expect(computeTimeCharge(601, false).amount).toBe(230);
    expect(computeTimeCharge(601, true).amount).toBe(210);
  });

  it('charges 0 for time when covered by an active plan', () => {
    const res = computeTimeCharge(240, true, true);
    expect(res.amount).toBe(0);
    expect(res.hours).toBe(4);
  });

  it('caps elapsed minutes at closing hour (9:00 PM) so forgotten checkouts do not overcharge', () => {
    // Checked in at 8:00 AM, forgot to check out until 10:30 PM -> capped at 9:00 PM (13 hours = 780 mins)
    const timeIn = '2026-11-11T08:00:00.000+08:00';
    const timeOut = '2026-11-11T22:30:00.000+08:00';
    const mins = computeElapsedMinutes(timeIn, timeOut, 21);
    expect(mins).toBe(780);
    expect(computeTimeCharge(mins, false).amount).toBe(230);
  });

  it('caps UTC timestamps using Manila closing time regardless of host timezone', () => {
    // 02:00Z = 10:00 Manila, 13:15Z = 21:15 Manila -> capped at 21:00 Manila (11 hours = 660 mins)
    expect(computeElapsedMinutes('2026-11-11T02:00:00.000Z', '2026-11-11T13:15:00.000Z', 21)).toBe(660);
    // 16:30Z on Nov 10 = 00:30 Manila on Nov 11 -> caps at Nov 11 9:00 PM Manila (20.5h = 1230 mins)
    expect(computeElapsedMinutes('2026-11-10T16:30:00.000Z', '2026-11-11T14:00:00.000Z', 21)).toBe(1230);
  });

  it('validates operating hours (8 AM to 9 PM)', () => {
    expect(isWithinOperatingHours(new Date('2026-11-11T07:59:00+08:00'))).toBe(false);
    expect(isWithinOperatingHours(new Date('2026-11-11T08:00:00+08:00'))).toBe(true);
    expect(isWithinOperatingHours(new Date('2026-11-11T20:59:00+08:00'))).toBe(true);
    expect(isWithinOperatingHours(new Date('2026-11-11T21:00:00+08:00'))).toBe(false);
  });

  it('calculates consecutive-day plan validity accurately', () => {
    const end = computePlanEndDate('2026-11-01', 7);
    expect(end).toBe('2026-11-07');
    const sub = { startDate: '2026-11-01', endDate: end, active: 1 };
    expect(isPlanActiveOnDate(sub, '2026-11-01')).toBe(true);
    expect(isPlanActiveOnDate(sub, '2026-11-07')).toBe(true);
    expect(isPlanActiveOnDate(sub, '2026-11-08')).toBe(false);
  });
});

describe('Short stays', () => {
  const amount = (m: number, member = false) => computeTimeCharge(m, member).amount;

  it('is free up to 30 minutes and 50 up to 60 minutes, same for members', () => {
    expect([0, 1, 30].map((m) => amount(m))).toEqual([0, 0, 0]);
    expect([31, 45, 60].map((m) => amount(m))).toEqual([50, 50, 50]);
    expect([30, 45].map((m) => amount(m, true))).toEqual([0, 50]);
  });

  it('falls back to hourly tiers after 60 minutes', () => {
    expect(amount(61)).toBe(80);
    expect(amount(61, true)).toBe(70);
    expect(computeTimeCharge(61, false).hours).toBe(2);
  });

  it('keeps plans at 0', () => {
    expect(computeTimeCharge(45, false, true).amount).toBe(0);
  });

  it('follows edited rules and ignores them when empty', () => {
    const rules = [{ upToMinutes: 20, nonMember: 15, member: 10 }];
    expect(computeTimeCharge(20, true, false, undefined, rules).amount).toBe(10);
    expect(computeTimeCharge(21, false, false, undefined, rules).amount).toBe(80);
    expect(computeTimeCharge(10, false, false, undefined, []).amount).toBe(80);
  });
});

describe('Per-weekday hours', () => {
  const settings = { weeklyHours: DEFAULT_WEEKLY_HOURS, openHour: 8, closeHour: 21 };
  const sat = new Date('2026-11-14T12:00:00+08:00');
  const fri = new Date('2026-11-13T12:00:00+08:00');

  it('closes at 8 PM on weekends and 9 PM on weekdays', () => {
    expect(hoursForDate(settings, sat).close).toBe(20);
    expect(hoursForDate(settings, new Date('2026-11-15T12:00:00+08:00')).close).toBe(20);
    expect(hoursForDate(settings, fri).close).toBe(21);
  });

  it('caps a forgotten time-out at that day closing time', () => {
    const out = '2026-11-14T23:00:00';
    expect(computeElapsedMinutes('2026-11-14T19:00:00', out, hoursForDate(settings, sat).close)).toBe(60);
    expect(computeElapsedMinutes('2026-11-13T19:00:00', '2026-11-13T23:00:00', hoursForDate(settings, fri).close)).toBe(120);
  });

  it('flags closing soon and operating hours by the day hours', () => {
    expect(isClosingSoon(new Date('2026-11-14T19:45:00+08:00'), 20)).toBe(true);
    expect(isClosingSoon(new Date('2026-11-13T19:45:00+08:00'), 21)).toBe(false);
    expect(isWithinOperatingHours(new Date('2026-11-14T20:00:00+08:00'), 8, 20)).toBe(false);
  });

  it('uses Manila time whatever the device time zone is', () => {
    // 2:30 PM Tuesday in Manila is 10:30 PM Monday in California.
    const afternoon = new Date('2026-12-01T22:30:00-08:00');
    expect(isWithinOperatingHours(afternoon, 8, 21)).toBe(true);
    expect(isClosingSoon(new Date('2026-12-02T20:50:00+08:00'), 21)).toBe(true);
    // Saturday 7 PM Manila is still Saturday morning in UTC; Sunday 1 AM Manila is Saturday in UTC.
    expect(hoursForDate(settings, new Date('2026-11-15T01:00:00+08:00')).close).toBe(20);
    expect(hoursForDate(settings, new Date('2026-11-16T07:00:00+08:00')).close).toBe(21);
    expect(manilaToday(new Date('2026-12-01T23:30:00Z'))).toBe('2026-12-02');
  });

  it('falls back to openHour/closeHour without weeklyHours', () => {
    expect(hoursForDate({ openHour: 9, closeHour: 18 }, sat)).toEqual({ open: 9, close: 18 });
  });
});
