import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Minus, Plus, Save, X } from 'lucide-react';
import {
  AppSettings,
  RoomBooking,
  RoomBookingInput,
  RoomRates,
  RoomStatus,
  SaleLine,
  SaleRecord,
} from '@shared/types';
import { formatPeso, manilaToday } from '@shared/billing';
import { bookLabel, bookingSteps, downpaymentField, endChoices, lengthLabel, pickEnd, pickStart, RoomPlan, startGroups } from '@shared/roomSteps';
import { api, RoomHours, RoomSaleResult } from '../api';
import { useIntent } from '../intent';
import { PaymentModal } from '../components/PaymentModal';

const HOUR_PX = 56;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS_LABEL: Record<RoomStatus, string> = {
  pending: 'Pending',
  reserved: 'Reserved',
  in_use: 'In use',
  done: 'Done',
  cancelled: 'Cancelled',
};

const STATUS_BLOCK: Record<RoomStatus, string> = {
  pending: 'border-dashed border-amber-400 bg-amber-50 text-amber-950',
  reserved: 'border-blue-300 bg-blue-100 text-blue-950',
  in_use: 'border-emerald-400 bg-emerald-100 text-emerald-950',
  done: 'border-slate-200 bg-slate-200 text-slate-700',
  cancelled: 'border-slate-200 bg-white text-slate-500',
};

const STATUS_BADGE: Record<RoomStatus, string> = {
  pending: 'bg-amber-100 text-amber-900',
  reserved: 'bg-blue-100 text-blue-900',
  in_use: 'bg-emerald-100 text-emerald-900',
  done: 'bg-slate-200 text-slate-800',
  cancelled: 'bg-red-100 text-red-900',
};

const pad = (n: number) => String(n).padStart(2, '0');

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekStartOf(date: string): string {
  return addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
}

function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

const timeOf = (iso: string) => iso.slice(11, 16);
const minutesOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

const field = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const labelCls = 'block text-xs font-semibold text-slate-700';
const primaryBtn =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50';
const secondaryBtn =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50';

const Sheet: React.FC<{ title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }> = ({
  title,
  subtitle,
  onClose,
  children,
  footer,
}) => {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
  <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-3">
    <div
      role="dialog"
      aria-label={title}
      className="sc-sheet flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl md:max-w-xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="min-w-0">
          <h2 className="line-clamp-2 break-words text-lg font-bold leading-snug text-slate-900">{title}</h2>
          {subtitle && <p className="text-xs text-slate-600">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-1.5 shrink-0 rounded-lg p-2.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className={`min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-5 pt-4 tabular-nums ${footer ? 'pb-4' : 'pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4'}`}>{children}</div>
      {footer && (
        <div className="border-t border-slate-200 bg-white px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-6px_16px_rgba(45,22,6,0.06)] sm:pb-3">
          {footer}
        </div>
      )}
    </div>
  </div>
  );
};

const ErrorLine: React.FC<{ text: string }> = ({ text }) =>
  text ? (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
      {text}
    </div>
  ) : null;

// ---------- booking form ----------

interface FormProps {
  rates: RoomRates;
  initial: { editing?: RoomBooking; date: string; start?: string };
  onClose: () => void;
  onSaved: (b: RoomBooking) => void;
}

const BookingForm: React.FC<FormProps> = ({ rates, initial, onClose, onSaved }) => {
  const editing = initial.editing;
  const [name, setName] = useState(editing?.customerName ?? '');
  const [contact, setContact] = useState(editing?.contact ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [date, setDate] = useState(editing ? editing.startAt.slice(0, 10) : initial.date);
  const [start, setStart] = useState(editing ? timeOf(editing.startAt) : initial.start ?? '');
  const [end, setEnd] = useState(editing ? timeOf(editing.endAt) : '');
  const [pax, setPax] = useState(editing?.pax ?? 4);
  const [halfHours, setHalfHours] = useState(false);
  const [plan, setPlan] = useState<RoomPlan | null>(null);
  const [planError, setPlanError] = useState('');
  const [startNote, setStartNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [typedDown, setTypedDown] = useState<string | null>(editing ? String(editing.downpayment) : null);
  const revealEnd = useRef(false);
  const endSection = useRef<HTMLElement>(null);

  // One Rust call per change: the day's free starts and bookings, and every end for this start with its price.
  useEffect(() => {
    let live = true;
    api.planRoom(date, start || undefined, pax, editing?.id).then(
      (p) => {
        if (!live) return;
        setPlanError('');
        if (start && !pickStart(p.starts, start)) {
          // Never move a booking on its own: say why the time cleared and let staff choose.
          setStartNote(`${clock(start)} is not free on this day. Pick another start.`);
          return setStart('');
        }
        setPlan(p);
        setEnd((e) => pickEnd(p.ends, e));
      },
      (e) => {
        if (!live) return;
        if (start) {
          setStartNote(`${clock(start)} is outside this day's hours. Pick another start.`);
          return setStart('');
        }
        setPlan(null);
        setPlanError(e.message);
      },
    );
    return () => {
      live = false;
    };
  }, [date, start, pax, editing?.id]);

  const ends = start ? plan?.ends ?? [] : [];
  const chosen = ends.find((e) => e.end === end && e.free);
  const choices = endChoices(ends, halfHours);
  useEffect(() => {
    // An edited booking that ends on a half hour shows half hours so its end stays visible.
    if (end && ends.some((e) => e.end === end && e.free) && !choices.some((c) => c.end === end)) setHalfHours(true);
  }, [end, ends, choices]);
  useEffect(() => {
    // After a start is tapped and its end times arrive, bring "Until" up, scrolling only the sheet.
    const section = endSection.current;
    const body = section?.closest('.overflow-y-auto');
    if (!revealEnd.current || !section || !body || !ends.length) return;
    revealEnd.current = false;
    const gap = section.getBoundingClientRect().top - body.getBoundingClientRect().top;
    if (gap > body.clientHeight * 0.5) body.scrollBy({ top: gap - 16, behavior: 'smooth' });
  }, [ends]);
  const down = downpaymentField(typedDown, chosen?.downpayment, chosen?.total);
  // A reserved booking's downpayment was already taken; editing moves the slot, not the money.
  const paidAlready = editing?.status === 'reserved';
  const nextTaken = ends.find((e) => !e.free);
  const groups = plan ? startGroups(plan.starts) : [];

  const input: RoomBookingInput = {
    id: editing?.id,
    customerName: name,
    contact,
    pax,
    startAt: `${date}T${start}`,
    endAt: `${date}T${end}`,
    notes,
    downpayment: paidAlready ? undefined : down.amount ?? undefined,
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSave) return;
    setError('');
    setSaving(true);
    try {
      const saved = editing ? await api.updateRoomBooking(editing.id, input) : await api.createRoomBooking(input);
      onSaved(saved);
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  const canSave = !saving && Boolean(chosen) && Boolean(name.trim()) && (paidAlready || down.amount !== null);
  const label = saving ? 'Saving...' : bookLabel({ name, start, end: chosen ? end : '', editing: Boolean(editing) });
  const chip = (selected: boolean) =>
    `whitespace-nowrap rounded-xl border px-2 py-2.5 text-sm font-bold tabular-nums transition ${
      selected
        ? 'border-blue-600 bg-blue-600 text-white shadow-[0_2px_6px_rgba(139,58,0,0.3)]'
        : 'border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:bg-blue-50'
    }`;
  const sectionTitle = 'text-sm font-bold text-slate-900';

  const footer = (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-slate-600">
            {chosen
              ? `${clock(start)} to ${clock(end)} · ${lengthLabel(chosen.hours)} · ${pax} ${pax === 1 ? 'person' : 'persons'}`
              : planError || (start ? `From ${clock(start)}. Pick when it ends.` : 'Pick a start time.')}
          </p>
          {chosen && <p className="text-2xl font-extrabold text-blue-700">{formatPeso(chosen.total)}</p>}
        </div>
        {chosen && !paidAlready && down.amount !== null && (
          <p className="shrink-0 text-right text-xs text-slate-600">
            Downpayment
            <span className="block text-base font-bold text-slate-900">{formatPeso(down.amount)}</span>
          </p>
        )}
      </div>
      <ErrorLine text={error} />
      <div className="flex gap-2">
        <button type="button" onClick={onClose} className={secondaryBtn}>Cancel</button>
        <button type="button" onClick={() => submit()} disabled={!canSave} className={`${primaryBtn} flex-1 py-3 text-sm`}>
          {label}
        </button>
      </div>
    </div>
  );

  return (
    <Sheet
      title={editing ? `Edit ${editing.customerName}` : 'New booking'}
      subtitle={`Meeting Room · ${dayLabel(date)}`}
      onClose={onClose}
      footer={footer}
    >
      <form onSubmit={submit} className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="room-name" className={labelCls}>Customer name</label>
            <input id="room-name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="off" className={field} />
          </div>
          <div>
            <label htmlFor="room-contact" className={labelCls}>Mobile (optional)</label>
            <input id="room-contact" value={contact} onChange={(e) => setContact(e.target.value)} inputMode="tel" className={field} />
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[10rem] flex-1">
            <label htmlFor="room-date" className={labelCls}>Day</label>
            <input id="room-date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className={field} />
          </div>
          <div>
            <span id="room-pax-label" className={labelCls}>Persons (up to {rates.maxPax})</span>
            <div role="group" aria-labelledby="room-pax-label" className="mt-1 inline-flex items-center rounded-xl border border-slate-300 bg-white">
              <button type="button" aria-label="Fewer persons" disabled={pax <= 1} onClick={() => setPax(pax - 1)} className="rounded-l-xl p-3 text-slate-700 hover:bg-slate-100 disabled:opacity-40">
                <Minus className="h-4 w-4" />
              </button>
              <span aria-live="polite" className="w-10 text-center text-base font-bold text-slate-900">{pax}</span>
              <button type="button" aria-label="More persons" disabled={pax >= rates.maxPax} onClick={() => setPax(pax + 1)} className="rounded-r-xl p-3 text-slate-700 hover:bg-slate-100 disabled:opacity-40">
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <section aria-labelledby="room-start-title" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 id="room-start-title" className={sectionTitle}>Start</h3>
            {editing && (
              <p className="text-xs text-slate-600">
                Was {clock(timeOf(editing.startAt))} to {clock(timeOf(editing.endAt))} · {formatPeso(editing.total)}
              </p>
            )}
          </div>
          {plan && plan.busy.length > 0 && (
            <ul className="space-y-1 text-xs text-slate-600">
              {plan.busy.map((b) => (
                <li key={b.start} className="break-words">
                  <span className="font-semibold text-slate-700">Booked {clock(b.start)} to {clock(b.end)}</span> · {b.customerName}
                </li>
              ))}
            </ul>
          )}
          {startNote && <p role="status" className="text-xs font-semibold text-amber-800">{startNote}</p>}
          {!plan && !planError && <p className="text-sm text-slate-600">Checking the room...</p>}
          {plan && groups.length === 0 && <p className="text-sm font-semibold text-red-800">The room is fully booked this day. Pick another day.</p>}
          {groups.map((g) => (
            <div key={g.label}>
              <p className="mb-1.5 text-xs font-semibold text-slate-600">{g.label}</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {g.times.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={t === start}
                    onClick={() => {
                      setStartNote('');
                      setStart(t);
                      revealEnd.current = true;
                    }}
                    className={chip(t === start)}
                  >
                    {clock(t)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>

        {start && (
          <section ref={endSection} aria-labelledby="room-end-title" className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 id="room-end-title" className={sectionTitle}>Until</h3>
              <button type="button" className="text-xs font-semibold text-blue-800 underline" onClick={() => setHalfHours(!halfHours)}>
                {halfHours ? 'Whole hours only' : 'Show half hours'}
              </button>
            </div>
            {choices.length === 0 ? (
              <p className="text-sm text-slate-600">No free time after {clock(start)}. Pick an earlier start.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-3 sm:grid-cols-4">
                {choices.map((c) => {
                  const selected = c.end === end;
                  return (
                    <button
                      key={c.end}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`Until ${clock(c.end)}, ${lengthLabel(c.hours)}, ${formatPeso(c.total)}`}
                      onClick={() => setEnd(c.end)}
                      className={`${chip(selected)} flex flex-col items-center gap-0.5`}
                    >
                      <span>{clock(c.end)}</span>
                      <span className={`text-xs font-semibold ${selected ? 'text-white/85' : 'text-slate-600'}`}>
                        {lengthLabel(c.hours)}
                        {c.showPrice ? ` · ${formatPeso(c.total)}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {nextTaken && choices.length > 0 && (
              <p className="text-xs text-slate-600">The room is booked again from {clock(ends.filter((e) => e.free).at(-1)!.end)}.</p>
            )}
          </section>
        )}

        {chosen && (
          paidAlready ? (
            <div className="flex justify-between rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
              <span>Downpayment paid</span>
              <span className="font-bold text-slate-900">{formatPeso(editing.paid)}</span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
              <div className="min-w-0">
                <label htmlFor="room-down" className="text-sm font-bold text-slate-900">Downpayment to reserve</label>
                <p id="room-down-note" className="text-xs text-slate-600">
                  {down.error && <span className="mr-1.5 font-semibold text-red-800">{down.error}.</span>}
                  {typedDown === null ? (
                    'Suggested from Room rates. Type any amount.'
                  ) : (
                    <button type="button" className="font-semibold text-blue-800 underline" onClick={() => setTypedDown(null)}>
                      Use suggested {formatPeso(chosen.downpayment)}
                    </button>
                  )}
                </p>
              </div>
              <div className="relative w-32 shrink-0">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base font-bold text-slate-500">₱</span>
                <input
                  id="room-down"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={chosen.total}
                  value={down.value}
                  onChange={(e) => setTypedDown(e.target.value)}
                  aria-invalid={Boolean(down.error)}
                  aria-describedby="room-down-note"
                  className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-7 pr-3 text-right text-lg font-extrabold text-blue-700"
                />
              </div>
            </div>
          )
        )}

        <div>
          <label htmlFor="room-notes" className={labelCls}>Notes (optional)</label>
          <input id="room-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Projector, extra chairs, birthday cake..." className={field} />
        </div>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
};

// ---------- booking detail ----------

interface DetailProps {
  booking: RoomBooking;
  rates: RoomRates;
  settings: AppSettings;
  staffName: string;
  onClose: () => void;
  onChanged: (b: RoomBooking) => void;
  onEdit: () => void;
  onSale: (sale: SaleRecord | null) => void;
}

const Detail: React.FC<DetailProps> = ({ booking: b, rates, settings, staffName, onClose, onChanged, onEdit, onSale }) => {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<'down' | 'checkout' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [down, setDown] = useState(String(b.downpayment));
  const downAmount = Math.floor(Number(down));
  const downOk = Number.isFinite(downAmount) && downAmount >= 1 && downAmount <= b.total;
  const open = b.status === 'pending' || b.status === 'reserved' || b.status === 'in_use';
  const steps = bookingSteps(b);

  const run = async (fn: () => Promise<RoomBooking>) => {
    setError('');
    setBusy(true);
    try {
      onChanged(await fn());
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const settle = (res: RoomSaleResult) => {
    setPaying(null);
    onChanged(res.booking);
    onSale(res.sale);
  };

  const checkoutLines: SaleLine[] = [];
  const line = (item: string, qty: number, unitPrice: number) =>
    checkoutLines.push({ type: 'room', item, qty, unitPrice, amount: qty * unitPrice });
  if (b.total - b.paid > 0) line('Meeting Room balance', 1, b.total - b.paid);
  if (b.extensionHours > 0) line('Meeting Room extension (per hour)', b.extensionHours, rates.extensionPerHour);
  b.charges.forEach((c) => line(c.label, 1, c.amount));

  const cancelNote =
    b.status === 'reserved'
      ? `Refund of ${formatPeso(b.refundIfCancelled)} (${rates.refundPct}% of ${formatPeso(b.total)}) will be recorded as a Room refund expense.`
      : 'No payment was taken, so there is nothing to refund.';

  return (
    <>
      <Sheet
        title={b.customerName}
        subtitle={`${dayLabel(b.startAt.slice(0, 10))} · ${clock(timeOf(b.startAt))} to ${clock(timeOf(b.endAt))} · ${b.pax} pax`}
        onClose={onClose}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_BADGE[b.status]}`}>{STATUS_LABEL[b.status]}</span>
          {b.contact && <span className="text-xs text-slate-700">{b.contact}</span>}
          {b.notes && <span className="text-xs text-slate-600">{b.notes}</span>}
        </div>

        {steps && (
          <ol className="grid grid-cols-4 gap-2" aria-label="Booking steps">
            {steps.map((s, i) => (
              <li key={s.label} aria-current={s.state === 'current' ? 'step' : undefined} className="min-w-0 space-y-1">
                {s.state === 'done' ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden />
                ) : (
                  <span
                    className={`grid h-5 w-5 place-items-center rounded-full text-[11px] font-bold ${
                      s.state === 'current' ? 'bg-blue-700 text-white' : 'border border-slate-300 text-slate-500'
                    }`}
                  >
                    {i + 1}
                  </span>
                )}
                <p className={`text-xs font-bold leading-tight ${s.state === 'todo' ? 'text-slate-500' : 'text-slate-900'}`}>{s.label}</p>
                <p className={`text-[11px] leading-snug ${s.state === 'current' ? 'font-semibold text-blue-800' : 'text-slate-600'}`}>{s.detail}</p>
              </li>
            ))}
          </ol>
        )}

        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between text-slate-700">
            <span>Room</span>
            <span className="font-semibold text-slate-900">{formatPeso(b.total)}</span>
          </div>
          {b.extensionHours > 0 && (
            <div className="flex justify-between text-slate-700">
              <span>Extension ({b.extensionHours} h x {formatPeso(rates.extensionPerHour)})</span>
              <span className="font-semibold text-slate-900">{formatPeso(b.extensionFee)}</span>
            </div>
          )}
          {b.charges.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 text-slate-700">
              <span className="min-w-0 truncate">{c.label}</span>
              <span className="flex shrink-0 items-center gap-1">
                <span className="font-semibold text-slate-900">{formatPeso(c.amount)}</span>
                {open && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Remove ${c.label}`}
                    onClick={() => run(() => api.removeRoomCharge(c.id))}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-red-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </span>
            </div>
          ))}
          <div className="flex justify-between border-t border-slate-200 pt-2 font-bold text-slate-900">
            <span>Total</span>
            <span>{formatPeso(b.grandTotal)}</span>
          </div>
          <div className="flex justify-between text-slate-700">
            <span>Paid</span>
            <span className="font-semibold text-slate-900">{formatPeso(b.paid)}</span>
          </div>
          {open && b.status !== 'pending' && (
            <div className="flex items-baseline justify-between">
              <span className="font-bold text-slate-800">Balance</span>
              <span className="text-xl font-extrabold text-blue-700">{formatPeso(b.balance)}</span>
            </div>
          )}
          {b.status === 'pending' && (
            <div className="flex items-end justify-between gap-3">
              <div>
                <label htmlFor="down-amount" className="font-bold text-slate-800">Downpayment now</label>
                <p className="text-xs text-slate-600">Any amount up to {formatPeso(b.total)}. The rest is paid at checkout.</p>
              </div>
              <input
                id="down-amount"
                type="number"
                inputMode="numeric"
                min={1}
                max={b.total}
                value={down}
                onChange={(e) => setDown(e.target.value)}
                aria-invalid={!downOk}
                className="w-32 rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-xl font-extrabold tabular-nums text-blue-700"
              />
            </div>
          )}
        </div>

        {open && (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => api.addRoomCharge(b.id, label, Number(amount))).then(() => {
                setLabel('');
                setAmount('');
              });
            }}
          >
            <div className="min-w-0 flex-1">
              <label htmlFor="charge-label" className={labelCls}>Add charge</label>
              <input id="charge-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Extra chairs" required className={field} />
            </div>
            <div className="w-24">
              <label htmlFor="charge-amount" className="sr-only">Charge amount</label>
              <input id="charge-amount" type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₱" required className={`${field} text-right`} />
            </div>
            <button type="submit" disabled={busy} className={secondaryBtn} aria-label="Add charge">
              <Plus className="h-4 w-4" />
            </button>
          </form>
        )}

        <ErrorLine text={error} />

        {confirmCancel ? (
          <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-bold">Cancel this booking?</p>
            <p>{cancelNote}</p>
            <div className="flex justify-end gap-2">
              <button type="button" className={secondaryBtn} onClick={() => setConfirmCancel(false)}>Keep booking</button>
              <button
                type="button"
                disabled={busy}
                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                onClick={() => run(async () => (await api.cancelRoomBooking(b.id, staffName)).booking)}
              >
                Cancel booking{b.refundIfCancelled > 0 ? ` and refund ${formatPeso(b.refundIfCancelled)}` : ''}
              </button>
            </div>
          </div>
        ) : (
          open && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
              {b.status !== 'in_use' && (
                <>
                  <button type="button" className={secondaryBtn} onClick={() => setConfirmCancel(true)}>Cancel booking</button>
                  <button type="button" className={secondaryBtn} onClick={onEdit}>Edit</button>
                </>
              )}
              {b.status === 'in_use' && (
                <button type="button" disabled={busy} className={secondaryBtn} onClick={() => run(() => api.extendRoomBooking(b.id, 1))}>
                  Extend +1 h ({formatPeso(rates.extensionPerHour)})
                </button>
              )}
              {b.status === 'pending' && (
                <button type="button" disabled={!downOk} className={primaryBtn} onClick={() => setPaying('down')}>
                  <CheckCircle2 className="h-4 w-4" /> Take downpayment {downOk ? formatPeso(downAmount) : ''}
                </button>
              )}
              {b.status === 'reserved' && (
                <button type="button" disabled={busy} className={primaryBtn} onClick={() => run(() => api.startRoomBooking(b.id))}>
                  Start session
                </button>
              )}
              {b.status === 'in_use' && (
                <button type="button" className={primaryBtn} onClick={() => setPaying('checkout')}>
                  <CheckCircle2 className="h-4 w-4" /> Checkout {formatPeso(b.balance)}
                </button>
              )}
            </div>
          )
        )}
      </Sheet>

      {paying === 'down' && (
        <PaymentModal
          title="Meeting Room downpayment"
          customerName={b.customerName}
          isMember={false}
          lines={[{ type: 'room', item: 'Meeting Room downpayment', qty: 1, unitPrice: downAmount, amount: downAmount }]}
          qrPhImageUrl={settings.qrPhImageUrl}
          onCancel={() => setPaying(null)}
          onConfirm={async (payments) => settle(await api.payRoomDownpayment(b.id, downAmount, payments, staffName))}
        />
      )}
      {paying === 'checkout' && (
        <PaymentModal
          title="Meeting Room checkout"
          customerName={b.customerName}
          isMember={false}
          lines={checkoutLines}
          qrPhImageUrl={settings.qrPhImageUrl}
          onCancel={() => setPaying(null)}
          onConfirm={async (payments, discount) => settle(await api.checkoutRoomBooking(b.id, payments, discount || undefined, staffName))}
        />
      )}
    </>
  );
};

// ---------- day view ----------

interface RoomViewProps {
  settings: AppSettings;
  staffName: string;
  onSaleCompleted: (sale: SaleRecord) => void;
}

export const RoomView: React.FC<RoomViewProps> = ({ settings, staffName, onSaleCompleted }) => {
  const today = manilaToday();
  const [date, setDate] = useState(today);
  const [bookings, setBookings] = useState<RoomBooking[]>([]);
  const [hours, setHours] = useState<RoomHours>({});
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState<FormProps['initial'] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useIntent('newBooking', () => {
    setSelectedId(null);
    setForm({ date });
  });
  const weekStart = weekStartOf(date);
  const rates = settings.roomRates;

  const load = useCallback(async () => {
    try {
      const res = await api.listRoomBookings(weekStart, addDays(weekStart, 6));
      setBookings(res.bookings);
      setHours(res.hours);
      setLoadError('');
    } catch (e: any) {
      setLoadError(e.message);
    }
  }, [weekStart]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const replace = (b: RoomBooking) => setBookings((list) => list.map((x) => (x.id === b.id ? b : x)));
  const day = hours[date];
  const dayBookings = bookings.filter((b) => b.startAt.startsWith(date) && b.status !== 'cancelled');
  const selected = bookings.find((b) => b.id === selectedId) ?? null;
  const rows = day ? Array.from({ length: Math.ceil(day.close - day.open) }, (_, i) => day.open + i) : [];
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Meeting Room</h1>
          <p className="text-xs text-slate-600">Up to {rates.maxPax} persons · {dayLabel(date)}</p>
        </div>
        <button type="button" className={primaryBtn} onClick={() => setForm({ date })}>
          <Plus className="h-4 w-4" /> New booking
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button type="button" aria-label="Previous week" onClick={() => setDate(addDays(date, -7))} className="rounded-xl border border-slate-200 bg-white p-3 text-slate-700 hover:bg-slate-100">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="grid min-w-0 flex-1 grid-cols-7 gap-1">
          {week.map((d) => {
            const count = bookings.filter((b) => b.startAt.startsWith(d) && b.status !== 'cancelled').length;
            const active = d === date;
            return (
              <button
                key={d}
                type="button"
                aria-pressed={active}
                onClick={() => setDate(d)}
                className={`flex flex-col items-center rounded-xl border px-1 py-1.5 text-xs transition ${
                  active ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                <span className="font-semibold">{DAY_NAMES[new Date(`${d}T00:00:00Z`).getUTCDay()]}</span>
                <span className="text-base font-extrabold tabular-nums">{Number(d.slice(8))}</span>
                <span className={`text-[11px] font-semibold tabular-nums ${count ? '' : 'invisible'} ${active ? 'text-white' : 'text-blue-700'}`}>
                  {count || 0}
                </span>
              </button>
            );
          })}
        </div>
        <button type="button" aria-label="Next week" onClick={() => setDate(addDays(date, 7))} className="rounded-xl border border-slate-200 bg-white p-3 text-slate-700 hover:bg-slate-100">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      {date !== today && (
        <button type="button" onClick={() => setDate(today)} className="text-xs font-bold text-blue-700 underline">
          Back to today
        </button>
      )}

      <ErrorLine text={loadError} />

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
        {(['pending', 'reserved', 'in_use', 'done'] as RoomStatus[]).map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className={`h-3 w-3 rounded border ${STATUS_BLOCK[s]}`} /> {STATUS_LABEL[s]}
          </span>
        ))}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_2px_8px_rgba(45,22,6,0.04)]">
        {day ? (
          <div className="relative" style={{ height: rows.length * HOUR_PX }}>
            {rows.map((h, i) => (
              <button
                key={h}
                type="button"
                aria-label={`New booking at ${clock(`${pad(h)}:00`)}`}
                onClick={() => setForm({ date, start: `${pad(h)}:00` })}
                className="absolute inset-x-0 flex items-start border-t border-slate-100 text-left hover:bg-slate-50"
                style={{ top: i * HOUR_PX, height: HOUR_PX }}
              >
                <span className="w-20 shrink-0 whitespace-nowrap px-2 pt-1 text-right text-[11px] font-semibold text-slate-600 tabular-nums">
                  {clock(`${pad(h)}:00`)}
                </span>
              </button>
            ))}
            <div className="pointer-events-none absolute inset-y-0 left-20 right-2">
              {dayBookings.map((b) => {
                const top = ((minutesOf(b.startAt) - day.open * 60) / 60) * HOUR_PX;
                const height = ((minutesOf(b.endAt) - minutesOf(b.startAt)) / 60) * HOUR_PX;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedId(b.id)}
                    className={`pointer-events-auto absolute inset-x-0 flex min-h-0 flex-col justify-start overflow-hidden rounded-lg border px-2.5 py-1 text-left text-xs shadow-[0_1px_2px_rgba(45,22,6,0.06)] ${STATUS_BLOCK[b.status]}`}
                    style={{ top: top + 1, height: height - 2 }}
                  >
                    <span className={`block break-words font-bold ${height >= 80 ? 'line-clamp-2' : 'truncate'}`}>
                      {b.customerName} · {b.pax} pax
                    </span>
                    {height >= 44 && (
                      <span className="block truncate tabular-nums">
                        {clock(timeOf(b.startAt))} to {clock(timeOf(b.endAt))} · {STATUS_LABEL[b.status]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="p-6 text-center text-sm text-slate-600">Loading business hours...</p>
        )}
      </div>
      {day && dayBookings.length === 0 && (
        <p className="text-center text-xs text-slate-600">No bookings this day. Tap an hour to add one.</p>
      )}

      {form && (
        <BookingForm
          rates={rates}
          initial={form}
          onClose={() => setForm(null)}
          onSaved={(b) => {
            setForm(null);
            setDate(b.startAt.slice(0, 10));
            setSelectedId(b.id);
            load();
          }}
        />
      )}

      {selected && !form && (
        <Detail
          booking={selected}
          rates={rates}
          settings={settings}
          staffName={staffName}
          onClose={() => setSelectedId(null)}
          onChanged={(b) => {
            replace(b);
            load();
          }}
          onEdit={() => setForm({ editing: selected, date: selected.startAt.slice(0, 10) })}
          onSale={(sale) => sale && onSaleCompleted(sale)}
        />
      )}
    </div>
  );
};

// ---------- settings card ----------

export const RoomRatesCard: React.FC<{ settings: AppSettings; onSaved: () => void }> = ({ settings, onSaved }) => {
  const [rates, setRates] = useState<RoomRates>(settings.roomRates);
  const [note, setNote] = useState('');
  const num = (v: string) => Number(v) || 0;
  const setTier = (idx: number, patch: Partial<RoomRates['tiers'][number]>) =>
    setRates({ ...rates, tiers: rates.tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)) });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = await api.saveSettings({ roomRates: rates });
      setRates(updated.roomRates);
      setNote('Meeting Room rates saved.');
      onSaved();
    } catch (err: any) {
      setNote(err.message);
    }
  };

  const cell = 'w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold text-slate-900';
  const header = 'text-[11px] font-semibold text-slate-600';

  return (
    <form
      onSubmit={save}
      className="mx-auto mt-5 max-w-2xl space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Meeting Room</h2>
          <p className="text-xs text-slate-600">Rates by booked hours, extra persons, extensions, downpayment and refund.</p>
        </div>
        <button type="submit" className={primaryBtn}>
          <Save className="h-4 w-4" /> Save
        </button>
      </div>

      <div className="space-y-2 tabular-nums">
        <div className="grid grid-cols-5 gap-2">
          <span className={header}>From (h)</span>
          <span className={header}>To (h)</span>
          <span className={header}>Price (₱)</span>
          <span className={header}>Persons incl.</span>
          <span className={header}>Extra / person (₱)</span>
        </div>
        {rates.tiers.map((t, i) => (
          <div key={i} className="grid grid-cols-5 gap-2">
            <input type="number" aria-label={`Tier ${i + 1} from hours`} value={t.minHours} onChange={(e) => setTier(i, { minHours: num(e.target.value) })} className={cell} />
            <input type="number" aria-label={`Tier ${i + 1} to hours`} value={t.maxHours} onChange={(e) => setTier(i, { maxHours: num(e.target.value) })} className={cell} />
            <input type="number" aria-label={`Tier ${i + 1} price`} value={t.price} onChange={(e) => setTier(i, { price: num(e.target.value) })} className={cell} />
            <input type="number" aria-label={`Tier ${i + 1} included persons`} value={t.includedPax} onChange={(e) => setTier(i, { includedPax: num(e.target.value) })} className={cell} />
            <input type="number" aria-label={`Tier ${i + 1} extra per person`} value={t.extraPerPax} onChange={(e) => setTier(i, { extraPerPax: num(e.target.value) })} className={cell} />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
        {(
          [
            ['maxPax', 'Max persons'],
            ['extensionPerHour', 'Extension / hour (₱)'],
            ['refundPct', 'Cancel refund (%)'],
          ] as const
        ).map(([key, text]) => (
          <div key={key}>
            <label htmlFor={`room-${key}`} className={labelCls}>{text}</label>
            <input id={`room-${key}`} type="number" value={rates[key]} onChange={(e) => setRates({ ...rates, [key]: num(e.target.value) })} className={field} />
          </div>
        ))}
      </div>
      <fieldset className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <legend className="px-1 text-sm font-bold text-slate-900">Suggested downpayment</legend>
        <p className="text-xs text-slate-600">Filled in on every new booking. Staff can still type any amount up to the room total.</p>
        <div className="flex flex-wrap items-end gap-3">
          <div role="radiogroup" aria-label="Downpayment type" className="inline-flex rounded-xl border border-slate-300 bg-white p-1">
            {(
              [
                ['flat', 'Fixed ₱'],
                ['percent', '% of total'],
              ] as const
            ).map(([mode, text]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={rates.downpaymentMode === mode}
                onClick={() => setRates({ ...rates, downpaymentMode: mode })}
                className={`rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                  rates.downpaymentMode === mode ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {text}
              </button>
            ))}
          </div>
          {rates.downpaymentMode === 'percent' ? (
            <div className="w-28">
              <label htmlFor="room-downpaymentPct" className={labelCls}>Percent</label>
              <input id="room-downpaymentPct" type="number" min={1} max={100} value={rates.downpaymentPct}
                onChange={(e) => setRates({ ...rates, downpaymentPct: num(e.target.value) })} className={field} />
            </div>
          ) : (
            <div className="w-32">
              <label htmlFor="room-downpaymentDefault" className={labelCls}>Amount (₱)</label>
              <input id="room-downpaymentDefault" type="number" min={1} value={rates.downpaymentDefault}
                onChange={(e) => setRates({ ...rates, downpaymentDefault: num(e.target.value) })} className={field} />
            </div>
          )}
        </div>
      </fieldset>
      {note && <p role="status" className="text-xs font-semibold text-slate-700">{note}</p>}
    </form>
  );
};
