import { describe, expect, it } from 'vitest';
import { bookLabel, bookingSteps, downpaymentField, endChoices, lengthLabel, pickEnd, pickStart, startGroups, stepStates } from './roomSteps';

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

describe('booking form choices', () => {
  const t = (time: string, free = true) => ({ time, free });
  const end = (end: string, hours: number, total = 1000, free = true) => ({ end, hours, total, downpayment: 500, free });

  it('never moves a choice on its own: a booked or missing time just clears', () => {
    const starts = [t('08:00'), t('08:30', false), t('09:00')];
    expect(pickStart(starts, '09:00')).toBe('09:00');
    expect(pickStart(starts, '08:30')).toBe('');
    expect(pickStart(starts, '')).toBe('');
    const ends = [end('09:00', 1), end('10:00', 2), end('11:00', 3, 1000, false)];
    expect(pickEnd(ends, '10:00')).toBe('10:00');
    expect(pickEnd(ends, '11:00')).toBe('');
  });

  it('groups only free starts by time of day', () => {
    const groups = startGroups([t('08:00'), t('11:30'), t('12:00', false), t('12:30'), t('16:30'), t('17:00'), t('20:30')]);
    expect(groups).toEqual([
      { label: 'Morning', times: ['08:00', '11:30'] },
      { label: 'Afternoon', times: ['12:30', '16:30'] },
      { label: 'Evening', times: ['17:00', '20:30'] },
    ]);
    expect(startGroups([t('08:00', false)])).toEqual([]);
  });

  it('offers whole-hour ends, the last free end, and shows a price only where it changes', () => {
    const ends = [
      end('10:30', 0.5), end('11:00', 1), end('11:30', 1.5), end('12:00', 2),
      end('15:00', 5), end('16:00', 6, 1500), end('16:30', 6.5, 1500), end('17:00', 7, 1500, false),
    ];
    expect(endChoices(ends, false)).toEqual([
      { end: '11:00', hours: 1, total: 1000, showPrice: true },
      { end: '12:00', hours: 2, total: 1000, showPrice: false },
      { end: '15:00', hours: 5, total: 1000, showPrice: false },
      { end: '16:00', hours: 6, total: 1500, showPrice: true },
      { end: '16:30', hours: 6.5, total: 1500, showPrice: false },
    ]);
    expect(endChoices(ends, true).map((e) => e.end)).toEqual(['10:30', '11:00', '11:30', '12:00', '15:00', '16:00', '16:30']);
  });

  it('labels the Book button with what is still missing', () => {
    expect(bookLabel({ name: '', start: '', end: '', editing: false })).toBe('Enter customer name');
    expect(bookLabel({ name: 'Ana', start: '', end: '', editing: false })).toBe('Pick a start time');
    expect(bookLabel({ name: 'Ana', start: '10:00', end: '', editing: false })).toBe('Pick an end time');
    expect(bookLabel({ name: 'Ana', start: '10:00', end: '12:00', editing: false })).toBe('Book for Ana');
    expect(bookLabel({ name: 'Ana', start: '10:00', end: '12:00', editing: true })).toBe('Save changes');
  });

  it('names lengths the way staff say them', () => {
    expect(lengthLabel(0.5)).toBe('30 min');
    expect(lengthLabel(1)).toBe('1 h');
    expect(lengthLabel(2.5)).toBe('2.5 h');
  });
});
