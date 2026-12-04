import React, { useEffect, useRef, useState } from 'react';
import {
  PlusCircle,
  Download,
  Lock,
  Unlock,
  ChevronDown,
  Copy,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { formatPeso, manilaToday, formatManila } from '@shared/billing';
import { api, LedgerResponse } from '../api';
import { LedgerCharts } from '../components/LedgerCharts';
import { ConfirmDialog, ConfirmRequest } from '../components/ConfirmDialog';
import { offerUndo, useIntent } from '../intent';

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 3000);
}

interface LedgerViewProps {
  staffName: string;
}

export const LedgerView: React.FC<LedgerViewProps> = ({ staffName }) => {
  const [period, setPeriod] = useState<string>(() => manilaToday());
  const [data, setData] = useState<LedgerResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [activePanel, setActivePanel] = useState<'none' | 'expense' | 'shift'>('none');
  useIntent('expense', () => setActivePanel('expense'));
  const [tableTab, setTableTab] = useState<'sales' | 'expenses'>('sales');

  // Expense form
  const [expCategory, setExpCategory] = useState<string>('Food & Drink Supplies');
  const [expAmount, setExpAmount] = useState<string>('');
  const [expMethod, setExpMethod] = useState<'cash' | 'qrph' | 'card' | 'bank'>('cash');
  const [expNote, setExpNote] = useState<string>('');

  // Shift form
  const [openingCash, setOpeningCash] = useState<string>('1000');
  const [countedCash, setCountedCash] = useState<string>('');
  const [shiftBanner, setShiftBanner] = useState<string>('');

  // CSV export state & fallback
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const [csvExport, setCsvExport] = useState<{ filename: string; content: string; copied?: boolean } | null>(null);
  const [showCsvPreview, setShowCsvPreview] = useState<boolean>(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const loadLedger = async (targetPeriod = period) => {
    setLoading(true);
    try {
      const res = await api.getLedger(targetPeriod);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLedger(period);
  }, [period]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount) || 0;
    if (amt <= 0) return;
    await api.addExpense({
      category: expCategory,
      amount: amt,
      method: expMethod,
      note: expNote.trim(),
      staffName,
    });
    setExpAmount('');
    setExpNote('');
    setActivePanel('none');
    setTableTab('expenses');
    loadLedger(period);
  };

  const handleOpenShift = async () => {
    await api.openShift(staffName, Number(openingCash) || 0);
    setShiftBanner('Shift opened.');
    loadLedger(period);
  };

  const handleCloseShift = async () => {
    const res = await api.closeShift(staffName, Number(countedCash) || 0);
    setShiftBanner(
      `Shift closed. Expected: ${formatPeso(res.shift.expectedCash || 0)}, Counted: ${formatPeso(
        res.shift.countedCash || 0
      )}.`
    );
    setCountedCash('');
    loadLedger(period);
  };

  const todayYmd = manilaToday();
  const currentMonthYm = todayYmd.slice(0, 7);

  const handleExportCsv = async (type: 'sales' | 'payments' | 'expenses') => {
    const { filename, content } = await api.exportCsv(type, period);
    downloadTextFile(filename, content);
    setCsvExport({ filename, content, copied: false });
    if (exportMenuRef.current) {
      exportMenuRef.current.open = false;
    }
  };

  const handleCopyCsv = async () => {
    if (!csvExport) return;
    try {
      await navigator.clipboard.writeText(csvExport.content);
      setCsvExport({ ...csvExport, copied: true });
    } catch {
      setShowCsvPreview(true);
    }
  };

  const handleShareCsv = async () => {
    if (!csvExport) return;
    try {
      if (navigator.share) {
        const file = new File([csvExport.content], csvExport.filename, { type: 'text/csv' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: csvExport.filename });
          return;
        }
        await navigator.share({ title: csvExport.filename, text: csvExport.content });
        return;
      }
    } catch {
      // User cancelled or share unsupported
    }
    setShowCsvPreview(true);
  };

  return (
    <div className="space-y-5">
      {/* Top Controls: Period Filter + Quick Actions + CSV Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPeriod(todayYmd)}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              period === todayYmd
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setPeriod(currentMonthYm)}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              period === currentMonthYm
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            This Month
          </button>
          <input
            type="date"
            aria-label="Select Date"
            value={period.length === 10 ? period : todayYmd}
            onChange={(e) => setPeriod(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 tabular-nums"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActivePanel(activePanel === 'expense' ? 'none' : 'expense')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              activePanel === 'expense'
                ? 'border-red-600 bg-red-50 text-red-900'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5 text-red-600" />
            <span>Record Expense</span>
          </button>

          <button
            type="button"
            onClick={() => setActivePanel(activePanel === 'shift' ? 'none' : 'shift')}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              activePanel === 'shift'
                ? 'border-blue-600 bg-blue-50 text-blue-900'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {data?.currentShift ? (
              <>
                <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                <span>Shift Open</span>
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5 text-slate-500" />
                <span>Shift Closed</span>
              </>
            )}
          </button>

          {/* Compact CSV Export Dropdown */}
          <details ref={exportMenuRef} className="relative group">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50">
              <Download className="h-3.5 w-3.5 text-emerald-700" />
              <span>Export CSV</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            </summary>
            <div className="absolute left-0 z-20 mt-1.5 w-56 sm:left-auto sm:right-0 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg divide-y divide-slate-100 text-xs">
              <div className="pb-1">
                <button
                  type="button"
                  onClick={() => handleExportCsv('sales')}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <span>Sales CSV</span>
                  <span className="text-slate-500 tabular-nums">{period}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportCsv('payments')}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <span>Payments CSV</span>
                  <span className="text-slate-500 tabular-nums">{period}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportCsv('expenses')}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <span>Expenses CSV</span>
                  <span className="text-slate-500 tabular-nums">{period}</span>
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>

      {/* CSV Export Confirmation & WebView Fallback Bar */}
      {csvExport && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-950">
          <div className="font-semibold">
            Prepared <span className="font-bold">{csvExport.filename}</span> ({csvExport.content.split('\n').length - 1} row(s)).
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => downloadTextFile(csvExport.filename, csvExport.content)}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              <Download className="h-3.5 w-3.5" />
              Save Again
            </button>
            <button
              type="button"
              onClick={handleCopyCsv}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              <Copy className="h-3.5 w-3.5" />
              {csvExport.copied ? 'Copied!' : 'Copy CSV'}
            </button>
            <button
              type="button"
              onClick={handleShareCsv}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share / View
            </button>
            <button
              type="button"
              onClick={() => {
                setCsvExport(null);
                setShowCsvPreview(false);
              }}
              aria-label="Dismiss export banner"
              className="rounded-lg p-1 text-emerald-800 hover:bg-emerald-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {showCsvPreview && (
            <textarea
              readOnly
              value={csvExport.content}
              rows={6}
              className="mt-1 w-full rounded-lg border border-emerald-300 bg-white p-2 font-mono text-[11px] text-slate-900"
            />
          )}
        </div>
      )}

      {/* Collapsible Action Drawer: Record Expense */}
      {activePanel === 'expense' && (
        <form
          onSubmit={handleAddExpense}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">Record Shop Expense</h3>
            <button
              type="button"
              onClick={() => setActivePanel('none')}
              className="text-xs font-semibold text-slate-600 hover:underline"
            >
              Close
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="exp-cat" className="block text-xs font-semibold text-slate-700">
                Category
              </label>
              <select
                id="exp-cat"
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option>Food & Drink Supplies</option>
                <option>Coffee / Milk / Ice</option>
                <option>Electricity (Meralco)</option>
                <option>Water (Maynilad)</option>
                <option>Internet / Wi-Fi</option>
                <option>Rent</option>
                <option>Staff Wages / Allowance</option>
                <option>Cleaning & Pantry Supplies</option>
                <option>Other Expense</option>
              </select>
            </div>
            <div>
              <label htmlFor="exp-amt" className="block text-xs font-semibold text-slate-700">
                Amount (₱)
              </label>
              <input
                id="exp-amt"
                type="number"
                required
                min={1}
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="e.g. 450"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="exp-method" className="block text-xs font-semibold text-slate-700">
                Paid From
              </label>
              <select
                id="exp-method"
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value as any)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option value="cash">Cash Drawer</option>
                <option value="qrph">GCash / Maya (QR Ph)</option>
                <option value="bank">Bank</option>
              </select>
            </div>
            <div>
              <label htmlFor="exp-note" className="block text-xs font-semibold text-slate-700">
                Particulars
              </label>
              <input
                id="exp-note"
                type="text"
                value={expNote}
                onChange={(e) => setExpNote(e.target.value)}
                placeholder="e.g. 2 bags of ice + milk"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              Save Expense
            </button>
          </div>
        </form>
      )}

      {/* Collapsible Action Drawer: Shift Drawer Control */}
      {activePanel === 'shift' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">Shift & Cash Drawer</h3>
              <p className="text-xs text-slate-600">
                Closing a shift reconciles physical drawer cash.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActivePanel('none')}
              className="text-xs font-semibold text-slate-600 hover:underline"
            >
              Close
            </button>
          </div>

          {shiftBanner && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-950">
              {shiftBanner}
            </div>
          )}

          {data?.currentShift ? (
            <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-100 pt-3 tabular-nums">
              <div className="text-xs text-slate-700 space-y-1">
                <div>
                  Opened: <span className="font-bold text-slate-900">{formatManila(data.currentShift.openedAt, true)}</span>
                </div>
                <div>
                  Starting Cash: <span className="font-bold text-slate-900">{formatPeso(data.currentShift.openingCash)}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label htmlFor="counted-cash" className="block text-xs font-semibold text-slate-700">
                    Counted Drawer Cash (₱)
                  </label>
                  <input
                    id="counted-cash"
                    type="number"
                    value={countedCash}
                    onChange={(e) => setCountedCash(e.target.value)}
                    placeholder="Physical count"
                    className="mt-1 w-44 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCloseShift}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  Close Shift
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3 tabular-nums">
              <div>
                <label htmlFor="opening-cash" className="block text-xs font-semibold text-slate-700">
                  Starting Drawer Cash (₱)
                </label>
                <input
                  id="opening-cash"
                  type="number"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="mt-1 w-44 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                />
              </div>
              <button
                type="button"
                onClick={handleOpenShift}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                Open Shift
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unified Financial Summary Strip (No Hero-Metric Card Grid) */}
      {data && (
        <div className="grid grid-cols-2 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-[0_2px_8px_rgba(45,22,6,0.04)] lg:grid-cols-4 lg:divide-y-0 lg:divide-x tabular-nums">
          <div className="p-5">
            <div className="text-xs font-semibold text-slate-600">Gross Sales ({data.period})</div>
            <div className="mt-1 text-2xl font-extrabold text-slate-900">{formatPeso(data.grossSales)}</div>
            <div className="mt-1.5 text-xs text-slate-600">
              Time {formatPeso(data.byCategory.time)} · Food {formatPeso(data.byCategory.food)} · Plans{' '}
              {formatPeso(data.byCategory.plan + data.byCategory.membership)} · Room {formatPeso(data.byCategory.room)} · Other {formatPeso(data.byCategory.other ?? 0)}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-semibold text-slate-600">By Payment Method</div>
            <div className="mt-2 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Cash</span>
                <span className="font-bold text-slate-900">{formatPeso(data.byPayment.cash)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">QR Ph</span>
                <span className="font-bold text-blue-700">{formatPeso(data.byPayment.qrph)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Card</span>
                <span className="font-bold text-slate-900">{formatPeso(data.byPayment.card)}</span>
              </div>
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-semibold text-slate-600">Expenses</div>
            <div className="mt-1 text-2xl font-extrabold text-red-700">{formatPeso(data.totalExpenses)}</div>
            <div className="mt-1.5 text-xs text-slate-600">{data.expenses.length} recorded</div>
          </div>

          <div className="p-5">
            <div className="text-xs font-semibold text-slate-600">Net Cashflow</div>
            <div
              className={`mt-1 text-2xl font-extrabold ${
                data.netIncome >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatPeso(data.netIncome)}
            </div>
            <div className="mt-1.5 text-xs text-slate-600">Sales minus expenses</div>
          </div>
        </div>
      )}

      {/* Visual Charts & Breakdown */}
      {!loading && data && <LedgerCharts data={data} />}

      {/* Transactions Log (Sales & Expenses Switcher) */}
      {!loading && data && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)]">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setTableTab('sales')}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition tabular-nums ${
                  tableTab === 'sales' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sales ({data.sales.length})
              </button>
              <button
                type="button"
                onClick={() => setTableTab('expenses')}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition tabular-nums ${
                  tableTab === 'expenses' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Expenses ({data.expenses.length})
              </button>
            </div>
          </div>

          {tableTab === 'sales' ? (
            data.sales.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-600">
                No sales recorded for {data.period}.
              </div>
            ) : (
              <div data-scroll-x className="relative overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="py-2 pr-3 font-semibold">Receipt</th>
                      <th className="py-2 pr-3 font-semibold">Time</th>
                      <th className="py-2 pr-3 font-semibold">Customer</th>
                      <th className="py-2 pr-3 font-semibold">Items</th>
                      <th className="py-2 pr-3 font-semibold">Method</th>
                      <th className="py-2 text-right font-semibold">Total</th>
                      <th className="w-10 py-2"><span className="sr-only">Delete</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sales.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-mono font-bold text-slate-800">{s.receiptNo}</td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {formatManila(s.createdAt, data.period.length === 7)}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {s.customerName}
                          {s.isMember ? (
                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.2 text-[10px] font-bold text-amber-900">
                              Member
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {s.lines.map((l) => `${l.qty}× ${l.item}`).join(', ')}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-700">
                          {s.payments.map((p) => p.method.toUpperCase()).join(' + ')}
                        </td>
                        <td className="py-2.5 text-right font-extrabold text-slate-900">{formatPeso(s.total)}</td>
                        <td className="py-1.5 pl-2 text-right">
                          <DeleteRowButton
                            label={`Delete receipt ${s.receiptNo}`}
                            onClick={() =>
                              setConfirm({
                                title: `Delete receipt ${s.receiptNo}?`,
                                message: (
                                  <>
                                    {formatPeso(s.total)} from {s.customerName || 'a walk-in'} is removed from the Ledger,
                                    totals and the sheet. Stock it used is put back. You can undo for a few seconds.
                                  </>
                                ),
                                confirmLabel: 'Delete receipt',
                                typeToConfirm: 'DELETE',
                                onConfirm: async () => {
                                  await api.deleteSale(s.id);
                                  await loadLedger();
                                  offerUndo({
                                    message: `Receipt ${s.receiptNo} deleted.`,
                                    undo: async () => {
                                      await api.restoreDeleted('sale', s.id);
                                      await loadLedger();
                                    },
                                  });
                                },
                              })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : data.expenses.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-600">
              No expenses recorded for {data.period}.
            </div>
          ) : (
            <div data-scroll-x className="relative overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="py-2 pr-3 font-semibold">Time</th>
                    <th className="py-2 pr-3 font-semibold">Category</th>
                    <th className="py-2 pr-3 font-semibold">Particulars</th>
                    <th className="py-2 pr-3 font-semibold">Paid From</th>
                    <th className="py-2 text-right font-semibold">Amount</th>
                    <th className="w-10 py-2"><span className="sr-only">Delete</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.expenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 text-slate-600">
                        {formatManila(ex.createdAt, data.period.length === 7)}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{ex.category}</td>
                      <td className="py-2.5 pr-3 text-slate-700">{ex.note || '—'}</td>
                      <td className="py-2.5 pr-3 uppercase font-medium text-slate-700">{ex.method}</td>
                      <td className="py-2.5 text-right font-extrabold text-red-700">{formatPeso(ex.amount)}</td>
                      <td className="py-1.5 pl-2 text-right">
                        <DeleteRowButton
                          label={`Delete ${ex.category} expense`}
                          onClick={() =>
                            setConfirm({
                              title: 'Delete this expense?',
                              message: (
                                <>
                                  {formatPeso(ex.amount)} for {ex.category}
                                  {ex.note ? ` (${ex.note})` : ''} is removed from the Ledger, totals and the sheet.
                                  You can undo for a few seconds.
                                </>
                              ),
                              confirmLabel: 'Delete expense',
                              onConfirm: async () => {
                                await api.deleteExpense(ex.id);
                                await loadLedger();
                                offerUndo({
                                  message: `${ex.category} expense deleted.`,
                                  undo: async () => {
                                    await api.restoreDeleted('expense', ex.id);
                                    await loadLedger();
                                  },
                                });
                              },
                            })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};

const DeleteRowButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700"
  >
    <Trash2 className="h-3.5 w-3.5" />
  </button>
);
