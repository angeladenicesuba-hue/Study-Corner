import React, { useEffect, useState } from 'react';
import { ArrowRight, CalendarPlus, Clock, DoorOpen, ShoppingBag, Users, Wallet } from 'lucide-react';
import type { RoomBooking, SaleRecord, Visit } from '@shared/types';
import { formatPeso, manilaToday } from '@shared/billing';
import { api } from '../api';
import { fireIntent } from '../intent';
import { MainSection, todaySummary } from '../nav';

/** Manila wall clock as `YYYY-MM-DDTHH:mm`, the shape booking times use. */
function manilaNow(): string {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).replace(' ', 'T').slice(0, 16);
}

function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function greeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

const STATUS: Record<string, string> = { pending: 'Waiting for downpayment', reserved: 'Reserved', in_use: 'In the room now' };

interface Props {
  visits: Visit[];
  staffName: string;
  onGo: (section: MainSection) => void;
}

export const TodayView: React.FC<Props> = ({ visits, staffName, onGo }) => {
  const [bookings, setBookings] = useState<RoomBooking[] | null>(null);
  const [sales, setSales] = useState<SaleRecord[] | null>(null);
  const [now, setNow] = useState(manilaNow);

  useEffect(() => {
    const today = manilaToday();
    let live = true;
    api.listRoomBookings(today, today).then((r) => live && setBookings(r.bookings), () => live && setBookings([]));
    api.getLedger(today).then((l) => live && setSales(l.sales), () => live && setSales([]));
    const t = setInterval(() => setNow(manilaNow()), 60000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const s = todaySummary({ nowLocal: now, visits, bookings: bookings ?? [], sales: sales ?? [] });
  const next = s.bookings[0];
  const card = 'flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.05)]';
  const action = 'mt-auto inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-bold transition';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 sm:text-3xl">
          {greeting(Number(now.slice(11, 13)))}, {staffName.trim() || 'team'}
        </h1>
        <p className="mt-1 text-sm text-slate-600">Here is the shop today. Tap a card to jump in, or swipe between tabs.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <section className={card} aria-labelledby="today-in">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <Users className="h-4 w-4 text-blue-700" />
            <h2 id="today-in">Studying now</h2>
          </div>
          <p className="mt-2 text-4xl font-extrabold tabular-nums text-slate-900">{s.checkedIn}</p>
          <p className="mb-4 mt-1 min-h-[2.5rem] break-words text-sm text-slate-600">
            {s.checkedIn === 0
              ? 'Nobody yet. The first coffee is the hardest.'
              : s.names.slice(0, 3).join(', ') + (s.checkedIn > 3 ? ` and ${s.checkedIn - 3} more` : '')}
          </p>
          <div className="mt-auto flex gap-2">
            <button type="button" onClick={() => fireIntent({ kind: 'timeIn' })} className={`${action} flex-1 bg-blue-600 text-white hover:bg-blue-700`}>
              <Clock className="h-4 w-4" /> Time In
            </button>
            <button type="button" onClick={() => onGo('study')} aria-label="Open Who's In" className={`${action} border border-slate-200 text-slate-800 hover:bg-slate-50`}>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>

        <section className={card} aria-labelledby="today-room">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <DoorOpen className="h-4 w-4 text-blue-700" />
            <h2 id="today-room">Meeting room</h2>
          </div>
          {bookings === null ? (
            <p className="mb-4 mt-2 text-sm text-slate-600">Checking the calendar...</p>
          ) : next ? (
            <div className="mb-4 mt-2">
              <p className="break-words text-lg font-bold leading-snug text-slate-900">{next.customerName}</p>
              <p className="text-sm text-slate-600">
                {next.status === 'in_use' ? 'Now' : 'Next'}: {clock(next.startAt.slice(11))} to {clock(next.endAt.slice(11))}
              </p>
              <p className="text-sm font-semibold text-blue-800">{STATUS[next.status] ?? next.status}</p>
              {s.bookings.length > 1 && <p className="mt-1 text-xs text-slate-600">{s.bookings.length - 1} more later today</p>}
            </div>
          ) : (
            <p className="mb-4 mt-2 text-sm text-slate-600">The room is free for the rest of today.</p>
          )}
          <div className="mt-auto flex gap-2">
            <button type="button" onClick={() => fireIntent({ kind: 'newBooking' })} className={`${action} flex-1 bg-blue-600 text-white hover:bg-blue-700`}>
              <CalendarPlus className="h-4 w-4" /> New booking
            </button>
            <button type="button" onClick={() => onGo('room')} aria-label="Open the room calendar" className={`${action} border border-slate-200 text-slate-800 hover:bg-slate-50`}>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>

        <section className={card} aria-labelledby="today-sales">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <Wallet className="h-4 w-4 text-blue-700" />
            <h2 id="today-sales">Sales today</h2>
          </div>
          <p className="mt-2 text-4xl font-extrabold tabular-nums text-slate-900">{sales === null ? '...' : formatPeso(s.salesTotal)}</p>
          <p className="mb-4 mt-1 min-h-[2.5rem] text-sm text-slate-600">
            {s.salesCount === 0 ? 'No receipts yet today.' : `${s.salesCount} ${s.salesCount === 1 ? 'receipt' : 'receipts'} so far.`}
          </p>
          <div className="mt-auto flex gap-2">
            <button type="button" onClick={() => fireIntent({ kind: 'sell' })} className={`${action} flex-1 bg-blue-600 text-white hover:bg-blue-700`}>
              <ShoppingBag className="h-4 w-4" /> Sell food
            </button>
            <button type="button" onClick={() => onGo('ledger')} aria-label="Open the ledger" className={`${action} border border-slate-200 text-slate-800 hover:bg-slate-50`}>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
