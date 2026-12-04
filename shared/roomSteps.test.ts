import { describe, expect, it } from 'vitest';
import { bookingSteps, downpaymentField, stepStates } from './roomSteps';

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
