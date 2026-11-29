import React, { useEffect, useRef, useState } from 'react';
import { Delete, X } from 'lucide-react';
import { formatPeso } from '@shared/billing';

const QUICK_AMOUNTS = [10, 20, 25, 50, 100];
const MAX_AMOUNT = 100_000;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'back'];

interface OtherItemPadProps {
  targetLabel: string;
  onAdd: (label: string, amount: number) => Promise<void> | void;
  onClose: () => void;
}

/** Quick entry for something not on the menu: type or tap an amount, optional name, add. */
export const OtherItemPad: React.FC<OtherItemPadProps> = ({ targetLabel, onAdd, onClose }) => {
  const [digits, setDigits] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amountRef = useRef<HTMLInputElement>(null);
  const amount = Number(digits || '0');

  useEffect(() => {
    amountRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const setAmount = (next: string) => {
    const clean = next.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    if (Number(clean || '0') <= MAX_AMOUNT) setDigits(clean);
  };

  const press = (key: string) => (key === 'back' ? setAmount(digits.slice(0, -1)) : setAmount(digits + key));

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (amount <= 0) {
      setError('Enter an amount first.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onAdd(label.trim() || 'Other item', amount);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="other-item-title"
        className="w-full max-w-sm rounded-t-3xl bg-white p-5 shadow-[0_-8px_30px_rgba(45,22,6,0.18)] sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="other-item-title" className="font-display text-xl font-semibold text-slate-900">
              Other item
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">Not on the menu. Adds to {targetLabel}.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-xl p-2 text-slate-600 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <label htmlFor="other-amount" className="sr-only">
          Amount in pesos
        </label>
        <div className="mt-4 flex items-baseline justify-center gap-1 rounded-2xl bg-slate-50 px-4 py-3 tabular-nums">
          <span className="text-2xl font-bold text-slate-500">₱</span>
          <input
            ref={amountRef}
            id="other-amount"
            inputMode="numeric"
            autoComplete="off"
            value={digits}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            className="w-40 bg-transparent text-center text-4xl font-extrabold text-slate-900 placeholder:text-slate-300 focus:outline-none"
          />
        </div>

        <div className="mt-3 flex flex-wrap justify-center gap-1.5" aria-label="Common amounts">
          {QUICK_AMOUNTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setAmount(String(q))}
              className={`rounded-full border px-3 py-1.5 text-sm font-bold tabular-nums transition ${
                amount === q
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
              }`}
            >
              {formatPeso(q)}
            </button>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {KEYS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => press(key)}
              aria-label={key === 'back' ? 'Delete last digit' : key}
              className="flex h-12 items-center justify-center rounded-2xl bg-slate-100 text-lg font-bold text-slate-900 transition hover:bg-slate-200 active:scale-[0.97]"
            >
              {key === 'back' ? <Delete className="h-5 w-5" /> : key}
            </button>
          ))}
        </div>

        <label htmlFor="other-label" className="mt-4 block text-xs font-semibold text-slate-700">
          Item name <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <input
          id="other-label"
          value={label}
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="e.g. Candy, Biscuit"
          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
        />

        {error && (
          <p role="alert" className="mt-2 text-xs font-semibold text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || amount <= 0}
          className="mt-4 w-full rounded-2xl bg-blue-600 py-3.5 text-base font-bold text-white transition hover:bg-blue-700 disabled:opacity-40"
        >
          {busy ? 'Adding…' : amount > 0 ? `Add ${formatPeso(amount)}` : 'Add'}
        </button>
      </form>
    </div>
  );
};
