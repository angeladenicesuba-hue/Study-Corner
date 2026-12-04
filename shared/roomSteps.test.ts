import { describe, expect, it } from 'vitest';
import { bookingSteps, downpaymentField, lengthLabel, pickEnd, pickStart, stepStates } from './roomSteps';

describe('stepStates', () => {
  it('marks steps before the current one done and the rest to do', () => {
    expect(stepStates(4, 1)).toEqual(['done', 'current', 'todo', 'todo']);
    expect(stepStates(3, 3)).toEqual(['done', 'done', 'done']);
  });
});

describe('bookingSteps', () => {
  const at = (status: any, paid = 0, downpayment = 500, balance = 1240) =>
    bookingSteps({ status, paid, downpayment, balance })?.map((s) => `${s.state}: ${s.label} - ${s.detail}`) ?? null;

  it('a new booking waits for its downpayment', () => {
    expect(at('pending')).toEqual([
      'done: Booked - Slot held',
      'current: Down\u00ADpayment - Take ₱500 or any amount',
      'todo: Start session - When the group arrives',
      'todo: Checkout - Balance and extras',
    ]);
  });

  it('after a ₱300 downpayment the next step is starting the session', () => {
    expect(at('reserved', 300, 300, 940)).toEqual([
      'done: Booked - Slot held',
      'done: Down\u00ADpayment - ₱300 paid',
      'current: Start session - When the group arrives',
      'todo: Checkout - Balance ₱940',
    ]);
  });

  it('in use shows the balance to collect, done shows everything paid', () => {
    expect(at('in_use', 300, 300, 940)?.[3]).toBe('current: Checkout - Balance ₱940');
    expect(at('done', 1240, 300, 0)?.[3]).toBe('done: Checkout - Paid in full');
  });

  it('a cancelled booking has no steps', () => {
    expect(at('cancelled')).toBeNull();
  });
});

describe('downpaymentField', () => {
  it('follows the suggested default until staff type their own (AC-9)', () => {
    expect(downpaymentField(null, 500, 1240)).toEqual({ value: '500', amount: 500, error: '' });
    expect(downpaymentField(null, 372, 1240).amount).toBe(372);
    expect(downpaymentField('300', 372, 1240)).toEqual({ value: '300', amount: 300, error: '' });
  });

  it('accepts the room total and refuses outside ₱1 to the total (AC-4, AC-5)', () => {
    expect(downpaymentField('1240', 500, 1240).error).toBe('');
    for (const bad of ['0', '-5', '1241', '', 'abc', '12.5']) {
      expect(downpaymentField(bad, 500, 1240)).toMatchObject({ amount: null, error: 'Enter ₱1 to ₱1,240' });
    }
  });

  it('waits for a price before checking the range', () => {
    expect(downpaymentField('900', undefined, undefined)).toEqual({ value: '900', amount: 900, error: '' });
    expect(downpaymentField(null, undefined, undefined)).toEqual({ value: '', amount: null, error: '' });
  });
});

describe('pickSlot', () => {
  const starts = [
    { time: '08:00', free: true },
    { time: '08:30', free: false },
    { time: '09:00', free: true },
  ];
  const end = (end: string, hours: number, free = true) => ({ end, hours, total: 1000, downpayment: 500, free });

  it('keeps a free choice and moves off a taken one', () => {
    expect(pickStart(starts, '09:00')).toBe('09:00');
    expect(pickStart(starts, '08:30')).toBe('08:00');
    expect(pickStart(starts, '')).toBe('08:00');
    expect(pickStart([{ time: '08:00', free: false }], '08:00')).toBe('');
  });

  it('without a wanted start, prefers the first start with 3 free hours', () => {
    const day = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30'].map((time) => ({
      time,
      free: time !== '09:00',
    }));
    expect(pickStart(day, '')).toBe('09:30');
    expect(pickStart(day.slice(0, 4), '')).toBe('08:00');
  });

  it('names lengths the way staff say them', () => {
    expect(lengthLabel(0.5)).toBe('30 min');
    expect(lengthLabel(1)).toBe('1 h');
    expect(lengthLabel(2.5)).toBe('2.5 h');
  });

  it('keeps a free end, else suggests 3 hours, else the longest free one', () => {
    const ends = [end('09:00', 1), end('10:00', 2), end('11:00', 3), end('12:00', 4, false)];
    expect(pickEnd(ends, '10:00')).toBe('10:00');
    expect(pickEnd(ends, '12:00')).toBe('11:00');
    expect(pickEnd(ends.slice(0, 2), '')).toBe('10:00');
    expect(pickEnd([end('09:00', 1, false)], '')).toBe('');
  });
});
