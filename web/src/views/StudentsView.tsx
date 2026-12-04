import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { Customer, PlanSub } from '@shared/types';
import { isPlanActiveOnDate, manilaToday } from '@shared/billing';
import { api, SheetStatus, StudentHit } from '../api';
import { ConfirmDialog, ConfirmRequest } from '../components/ConfirmDialog';
import { offerUndo } from '../intent';

export function useStudentSearch(
  query: string,
  customers: Customer[],
  limit = 10,
  enabled = true
): { results: StudentHit[]; loading: boolean; searched: boolean } {
  const trimmed = query.trim();
  const [results, setResults] = useState<StudentHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    if (!enabled || !trimmed) {
      setResults([]);
      setLoading(false);
      setSearched(false);
      return;
    }
    let live = true;
    setLoading(true);
    setSearched(false);
    const timer = setTimeout(() => {
      api.searchStudents(trimmed, limit).then(
        (hits) => {
          if (!live) return;
          setResults(hits);
          setLoading(false);
          setSearched(true);
        },
        () => {
          if (!live) return;
          const q = trimmed.toLowerCase();
          const fallback = customers
            .filter((c) =>
              [c.name, c.studentNo, c.phone, c.email, c.school, c.memberCardNo].some(
                (v) => v && v.toLowerCase().includes(q)
              )
            )
            .slice(0, limit);
          setResults(fallback);
          setLoading(false);
          setSearched(true);
        }
      );
    }, 140);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [trimmed, limit, enabled, customers]);

  return { results, loading, searched };
}

export interface StudentSearchPickerProps {
  id: string;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  customers: Customer[];
  planSubs?: PlanSub[];
  selected: StudentHit | null;
  onSelect: (student: StudentHit) => void;
  onClear: () => void;
  limit?: number;
  className?: string;
}

export const StudentSearchPicker: React.FC<StudentSearchPickerProps> = ({
  id,
  label,
  ariaLabel,
  placeholder = 'Search registered student (name, SC no., phone, email, school)...',
  customers,
  planSubs = [],
  selected,
  onSelect,
  onClear,
  limit = 10,
  className = '',
}) => {
  const [query, setQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const todayYmd = manilaToday();
  const { results, loading, searched } = useStudentSearch(
    query,
    customers,
    limit,
    !selected && showDropdown
  );

  const selectedActivePlan = useMemo(() => {
    if (!selected) return undefined;
    return planSubs.find((p) => p.customerId === selected.id && isPlanActiveOnDate(p, todayYmd));
  }, [selected, planSubs, todayYmd]);

  if (selected) {
    return (
      <div className={className}>
        {label && (
          <div className="mb-1.5 block text-sm font-bold text-slate-800">{label}</div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-blue-600 bg-blue-50/50 px-3.5 py-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-bold text-slate-900 truncate">{selected.name}</span>
              {selected.studentNo && (
                <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 border border-slate-200 tabular-nums">
                  {selected.studentNo}
                </span>
              )}
              {Boolean(selected.isMember) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                  <Award className="h-3 w-3" />
                  <span>Member{selected.memberCardNo ? ` · ${selected.memberCardNo}` : ''}</span>
                </span>
              )}
              {selectedActivePlan && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>Plan</span>
                </span>
              )}
            </div>
            {(selected.phone || selected.email || selected.school) && (
              <div className="text-[11px] text-slate-600 truncate">
                {[selected.phone, selected.email, selected.school].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setShowDropdown(true);
              onClear();
            }}
            aria-label="Clear selected student"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <X className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-bold text-slate-800">
          {label}
        </label>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
        <input
          id={id}
          type="text"
          autoComplete="off"
          value={query}
          onFocus={() => setShowDropdown(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setShowDropdown(true);
          }}
          placeholder={placeholder}
          aria-label={ariaLabel || label || placeholder}
          className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 py-2.5 text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
        />
      </div>

      {showDropdown && query.trim().length > 0 && (
        <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
          {loading && results.length === 0 && (
            <div className="px-3.5 py-2.5 text-xs text-slate-600">Searching registered students...</div>
          )}

          {results.map((c) => {
            const activePlan = planSubs.find(
              (p) => p.customerId === c.id && isPlanActiveOnDate(p, todayYmd)
            );
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onSelect(c);
                  setQuery('');
                  setShowDropdown(false);
                }}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs hover:bg-blue-50"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{c.name}</div>
                  <div className="text-[11px] text-slate-600 truncate">
                    {[
                      c.studentNo,
                      c.phone,
                      c.email,
                      c.school,
                      c.memberCardNo && `Card: ${c.memberCardNo}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {Boolean(c.isMember) && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                      Member
                    </span>
                  )}
                  {activePlan && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                      Plan
                    </span>
                  )}
                </div>
              </button>
            );
          })}

          {searched && !loading && results.length === 0 && (
            <div className="px-3.5 py-3 text-xs font-semibold text-amber-950 bg-amber-50/70">
              No registered student found. Register via the Google Form and Sync first.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const FormTriggerBadge: React.FC<{ hasFormTrigger: boolean | null | undefined }> = ({
  hasFormTrigger,
}) => {
  if (hasFormTrigger === true) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900">
        <CheckCircle2 className="h-3.5 w-3.5" />
        onFormSubmit active
      </span>
    );
  }
  if (hasFormTrigger === false) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">
        <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
        onFormSubmit missing
      </span>
    );
  }
  return (
    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
      onFormSubmit unknown
    </span>
  );
};

interface StudentsViewProps {
  customers: Customer[];
  planSubs: PlanSub[];
  sheet?: SheetStatus | null;
  onRefresh: () => void;
  onCheckedIn?: () => void;
  onOpenSheetSettings?: () => void;
}

export const StudentsView: React.FC<StudentsViewProps> = ({
  customers,
  planSubs,
  sheet,
  onRefresh,
  onCheckedIn,
  onOpenSheetSettings,
}) => {
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'failed'>('idle');
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');
  const [syncError, setSyncError] = useState('');

  // Directory fuzzy search & quick check-in state
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [timeInError, setTimeInError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  // Search results come from Rust and are not re-fetched on refresh, so hide deleted ones here.
  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());

  const askDelete = (c: Customer) =>
    setConfirm({
      title: `Delete ${c.name}?`,
      message: (
        <>
          They are removed from this list and from the sheet on next sync. Their past visits, plans and
          receipts stay in the Ledger. You can undo for a few seconds.
        </>
      ),
      confirmLabel: 'Delete student',
      onConfirm: async () => {
        await api.deleteStudent(c.id);
        setDeletedIds((prev) => new Set(prev).add(c.id));
        onRefresh();
        offerUndo({
          message: `${c.name} deleted.`,
          undo: async () => {
            await api.restoreDeleted('student', c.id);
            setDeletedIds((prev) => {
              const next = new Set(prev);
              next.delete(c.id);
              return next;
            });
            onRefresh();
          },
        });
      },
    });

  const todayYmd = manilaToday();
  const hasQuery = search.trim().length > 0;
  const { results: fuzzyResults, loading: searching, searched } = useStudentSearch(
    search,
    customers,
    50,
    hasQuery
  );

  const activePlanByCustomer = useMemo(() => {
    const map = new Map<string, PlanSub>();
    for (const p of planSubs) {
      if (isPlanActiveOnDate(p, todayYmd) && !map.has(p.customerId)) {
        map.set(p.customerId, p);
      }
    }
    return map;
  }, [planSubs, todayYmd]);

  const activeList: Customer[] = (hasQuery ? fuzzyResults : customers).filter((c) => !deletedIds.has(c.id));
  const displayedCustomers = useMemo(
    () => activeList.slice(0, visibleLimit),
    [activeList, visibleLimit]
  );

  const handleCopyFormLink = async () => {
    if (!sheet?.formUrl) return;
    try {
      await navigator.clipboard.writeText(sheet.formUrl);
      setCopyState('done');
    } catch {
      setCopyState('failed');
    }
    setTimeout(() => setCopyState('idle'), 2500);
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setSyncMsg('');
    setSyncError('');
    try {
      await api.syncNow();
      onRefresh();
      setSyncMsg('Synced latest Google Form registrations.');
    } catch (err: any) {
      setSyncError(err?.message || 'Could not sync with the Google Sheet.');
    } finally {
      setSyncing(false);
    }
  };

  const handleQuickTimeIn = async (c: Customer) => {
    setTimeInError('');
    setCheckingInId(c.id);
    try {
      const activePlan = activePlanByCustomer.get(c.id);
      await api.timeIn({
        customerId: c.id,
        customerName: c.name,
        isMember: Boolean(c.isMember),
        memberCardNo: c.memberCardNo || null,
        planSubId: activePlan ? activePlan.id : null,
        notes: null,
        allowOutsideHours: true,
      });
      onCheckedIn?.();
    } catch (err: any) {
      setTimeInError(err?.message || 'Could not start study session.');
    } finally {
      setCheckingInId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Registration Google Form Visibility Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <FileText className="h-5 w-5 text-blue-600" />
              <span>Registration Google Form</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              All students register through the Google Form and sync from your Google Sheet into this directory.
            </p>
          </div>

          {sheet?.configured && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
              {sheet.formTab && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-800">
                  Tab: {sheet.formTab}
                </span>
              )}
              <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-blue-800 tabular-nums">
                Start row: #{sheet.formStartRow ?? 2}
              </span>
              <FormTriggerBadge hasFormTrigger={sheet.hasFormTrigger} />
            </div>
          )}
        </div>

        {sheet?.formUrl ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs sm:text-sm text-slate-800 break-all">
                {sheet.formUrl}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyFormLink}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  {copyState === 'done' ? (
                    <Check className="h-4 w-4 text-emerald-700" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  <span>
                    {copyState === 'done'
                      ? 'Copied'
                      : copyState === 'failed'
                        ? 'Copy failed'
                        : 'Copy Form Link'}
                  </span>
                </button>
                <a
                  href={sheet.formUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.2)] hover:bg-blue-700"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open Form</span>
                </a>
                {sheet.configured && (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={handleSyncNow}
                    className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                    <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
                  </button>
                )}
                {onOpenSheetSettings && (
                  <button
                    type="button"
                    onClick={onOpenSheetSettings}
                    className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    <span>Sheet Settings</span>
                  </button>
                )}
              </div>
            </div>

            {sheet.hasFormTrigger === false && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  The <strong className="font-bold">onFormSubmit</strong> trigger is not active yet. Open Sheet Settings and click{' '}
                  <strong className="font-bold">Study Corner &gt; Set up Study Corner</strong> so new responses get automatic Student Numbers.
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-slate-700 space-y-1">
              <div className="font-bold text-slate-900">
                {sheet?.configured ? 'No Google Form linked to this Sheet yet' : 'Connect your Google Sheet & Registration Form'}
              </div>
              <p>
                {sheet?.configured
                  ? 'Open Sheet Settings to auto-create a Registration Form or verify which tab holds your Form responses (e.g. Mga Tugon sa Form 1 or Form Responses 1).'
                  : 'Registrations are pulled from your connected Google Sheet Form tab. Connect an existing Sheet + Form or create a new Registration Form in Sheet Settings.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {sheet?.configured && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncNow}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
                </button>
              )}
              {onOpenSheetSettings && (
                <button
                  type="button"
                  onClick={onOpenSheetSettings}
                  className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.2)] hover:bg-blue-700"
                >
                  <Settings className="h-4 w-4" />
                  <span>Sheet Settings</span>
                </button>
              )}
            </div>
          </div>
        )}

        {syncMsg && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-950"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            <span>{syncMsg}</span>
          </div>
        )}
        {syncError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-900"
          >
            {syncError}
          </div>
        )}
      </section>

      {/* Registered Students Directory (with live Rust fuzzy search) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 tabular-nums">
              Registered Students ({customers.length})
            </h2>
            <p className="text-xs text-slate-600">
              {hasQuery
                ? searching
                  ? 'Searching registered students...'
                  : `Showing ${activeList.length} match${activeList.length === 1 ? '' : 'es'} of ${customers.length}`
                : 'Synced from Google Registration Form'}
            </p>
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleLimit(100);
              }}
              placeholder="Fuzzy search name, SC no., phone, email, school..."
              aria-label="Search registered students"
              className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {timeInError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-900"
          >
            {timeInError}
          </div>
        )}

        {hasQuery && searching && activeList.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
            Searching...
          </div>
        ) : activeList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
            {customers.length === 0
              ? 'No registered students synced yet. Have the student fill out the Google Registration Form, then tap Sync Now.'
              : hasQuery && searched
                ? `No registered student matches "${search.trim()}". Have them register via the Google Form and Sync first.`
                : 'No students to show.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {displayedCustomers.map((c) => {
              const activePlan = activePlanByCustomer.get(c.id);
              const hasFormRow = typeof c.formRow === 'number' && c.formRow > 0;
              const isBusy = checkingInId === c.id;
              return (
                <div
                  key={c.id}
                  className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900 break-words">{c.name}</span>
                      {c.studentNo && (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-800 tabular-nums">
                          {c.studentNo}
                        </span>
                      )}
                      {hasFormRow && (
                        <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-800 tabular-nums">
                          Form #{c.formRow}
                        </span>
                      )}
                      {Boolean(c.isMember) && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                          <Award className="h-3 w-3" />
                          <span>Member{c.memberCardNo ? ` · ${c.memberCardNo}` : ''}</span>
                        </span>
                      )}
                      {!Boolean(c.isMember) && c.memberCardNo && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          Card: {c.memberCardNo}
                        </span>
                      )}
                      {activePlan && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Plan</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                      {c.phone && <span className="tabular-nums">{c.phone}</span>}
                      {c.email && <span className="break-all">{c.email}</span>}
                      {c.school && <span>{c.school}</span>}
                    </div>

                    {c.suggestions && (
                      <p className="text-xs text-slate-600 italic break-words">
                        &ldquo;{c.suggestions}&rdquo;
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => askDelete(c)}
                      aria-label={`Delete ${c.name}`}
                      title={`Delete ${c.name}`}
                      className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleQuickTimeIn(c)}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.18)] hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Clock className="h-3.5 w-3.5" />
                      <span>{isBusy ? 'Starting...' : 'Time In'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {activeList.length > displayedCustomers.length && (
          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + 100)}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              Show more ({activeList.length - displayedCustomers.length} remaining)
            </button>
          </div>
        )}
      </section>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};
