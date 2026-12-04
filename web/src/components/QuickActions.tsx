import React, { useEffect, useState } from 'react';
import { CalendarPlus, Clock, Plus, ReceiptText, ShoppingBag } from 'lucide-react';
import type { Intent } from '../nav';

const ACTIONS: Array<{ intent: Intent; label: string; hint: string; icon: React.ReactNode }> = [
  { intent: { kind: 'timeIn' }, label: 'Time In', hint: 'Check a student in', icon: <Clock className="h-5 w-5" /> },
  { intent: { kind: 'newBooking' }, label: 'New booking', hint: 'Reserve the meeting room', icon: <CalendarPlus className="h-5 w-5" /> },
  { intent: { kind: 'sell' }, label: 'Sell food', hint: 'Open the Food POS', icon: <ShoppingBag className="h-5 w-5" /> },
  { intent: { kind: 'expense' }, label: 'Record expense', hint: 'Money out of the drawer', icon: <ReceiptText className="h-5 w-5" /> },
];

/** The + button: the four things staff do most, from any tab. */
export const QuickActions: React.FC<{ onPick: (intent: Intent) => void }> = ({ onPick }) => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-slate-900/30" onClick={() => setOpen(false)} aria-hidden />}
      <div className="sc-fab fixed right-4 z-40 flex flex-col items-end gap-3 lg:bottom-6 lg:right-6">
        {open && (
          <div role="menu" aria-label="Quick actions" className="sc-sheet w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-[0_12px_32px_rgba(45,22,6,0.25)]">
            {ACTIONS.map((a) => (
              <button
                key={a.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPick(a.intent);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-slate-100"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">{a.icon}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-900">{a.label}</span>
                  <span className="block text-xs text-slate-600">{a.hint}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          aria-label={open ? 'Close quick actions' : 'Quick actions'}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`grid h-14 w-14 place-items-center rounded-2xl text-white shadow-[0_6px_18px_rgba(139,58,0,0.4)] ${
            open ? 'bg-slate-900' : 'bg-blue-600 hover:bg-blue-700'
          }`}
        >
          <Plus className={`h-7 w-7 transition-transform duration-200 ${open ? 'rotate-45' : ''}`} />
        </button>
      </div>
    </>
  );
};
