import React, { useMemo, useState } from 'react';
import { Award, Calendar, CheckCircle2, Clock, CreditCard, Search } from 'lucide-react';
import {
  AppSettings,
  Customer,
  PaymentInput,
  PlanRate,
  PlanSub,
  SaleLine,
  SaleRecord,
} from '@shared/types';
import {
  computePlanEndDate,
  formatPeso,
  isPlanActiveOnDate,
} from '@shared/billing';
import { api, StudentHit } from '../api';
import { StudentSearchPicker, useStudentSearch } from './StudentsView';
import { PaymentModal } from '../components/PaymentModal';

interface PlansViewProps {
  settings: AppSettings;
  customers: Customer[];
  planSubs: PlanSub[];
  staffName: string;
  onSaleCompleted: (sale: SaleRecord) => void;
  onCheckedIn?: () => void;
}

export const PlansView: React.FC<PlansViewProps> = ({
  settings,
  customers,
  planSubs,
  staffName,
  onSaleCompleted,
  onCheckedIn,
}) => {
  const [tab, setTab] = useState<'sell' | 'directory'>('sell');
  const [sellMode, setSellMode] = useState<'plan' | 'member'>('plan');
  const [selectedStudent, setSelectedStudent] = useState<StudentHit | null>(null);
  const [memberCardNo, setMemberCardNo] = useState('');
  const [isMember, setIsMember] = useState(false);
  const [selectedPlanType, setSelectedPlanType] = useState<'weekly' | 'semi_month' | 'monthly'>('weekly');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState('');
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [directoryError, setDirectoryError] = useState<string>('');
  const [pendingCheckout, setPendingCheckout] = useState<{
    title: string;
    customerName: string;
    lines: SaleLine[];
    isMember: boolean;
    newMembership?: { customerId: string; customerName: string; memberCardNo: string; phone?: string };
    newPlan?: {
      customerId: string;
      customerName: string;
      isMember: boolean;
      planType: 'weekly' | 'semi_month' | 'monthly';
      startDate: string;
      days: number;
      price: number;
    };
  } | null>(null);

  const selectedPlan: PlanRate =
    settings.plans.find((p) => p.type === selectedPlanType) || settings.plans[0];
  const planPrice = isMember ? selectedPlan.member : selectedPlan.nonMember;
  const computedEnd = computePlanEndDate(startDate, selectedPlan.days);
  const todayYmd = new Date().toISOString().slice(0, 10);

  const handleStartPlanSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    setPendingCheckout({
      title: `Sell ${selectedPlan.label} Plan`,
      customerName: selectedStudent.name,
      isMember,
      lines: [
        {
          type: 'plan',
          item: `${selectedPlan.label} (${isMember ? 'Member' : 'Non-Member'}) [${startDate} to ${computedEnd}]`,
          qty: 1,
          unitPrice: planPrice,
          amount: planPrice,
        },
      ],
      newPlan: {
        customerId: selectedStudent.id,
        customerName: selectedStudent.name,
        isMember,
        planType: selectedPlan.type,
        startDate,
        days: selectedPlan.days,
        price: planPrice,
      },
    });
  };

  const handleStartMembershipSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || !memberCardNo.trim()) return;
    setPendingCheckout({
      title: 'Sell Lifetime Membership Card',
      customerName: selectedStudent.name,
      isMember: true,
      lines: [
        {
          type: 'membership',
          item: `Lifetime Membership Card (${memberCardNo.trim()})`,
          qty: 1,
          unitPrice: settings.membershipCardPrice,
          amount: settings.membershipCardPrice,
        },
      ],
      newMembership: {
        customerId: selectedStudent.id,
        customerName: selectedStudent.name,
        memberCardNo: memberCardNo.trim(),
        phone: selectedStudent.phone || undefined,
      },
    });
  };

  const handleConfirmPayment = async (payments: PaymentInput[], discount: number) => {
    if (!pendingCheckout) return;
    const sale = await api.recordSale({
      staffName,
      customerName: pendingCheckout.customerName,
      isMember: pendingCheckout.isMember,
      lines: pendingCheckout.lines,
      discount,
      payments,
      newMembership: pendingCheckout.newMembership,
      newPlan: pendingCheckout.newPlan,
    });
    setPendingCheckout(null);
    setSelectedStudent(null);
    setMemberCardNo('');
    setIsMember(false);
    onSaleCompleted(sale);
  };

  const lifetimeMembers = useMemo(() => customers.filter((c) => Boolean(c.isMember)), [customers]);
  const dirQuery = search.trim();
  const { results: dirFuzzyHits } = useStudentSearch(
    search,
    customers,
    50,
    tab === 'directory' && dirQuery.length > 0
  );
  const matchedCustomerIds = useMemo(() => new Set(dirFuzzyHits.map((h) => h.id)), [dirFuzzyHits]);
  const filteredPlanSubs = useMemo(() => {
    if (!dirQuery) return planSubs;
    const q = dirQuery.toLowerCase();
    return planSubs.filter(
      (p) => matchedCustomerIds.has(p.customerId) || p.customerName.toLowerCase().includes(q)
    );
  }, [planSubs, dirQuery, matchedCustomerIds]);
  const filteredMembers = useMemo(() => {
    if (!dirQuery) return lifetimeMembers;
    const q = dirQuery.toLowerCase();
    return lifetimeMembers.filter(
      (c) =>
        matchedCustomerIds.has(c.id) ||
        [c.name, c.memberCardNo, c.studentNo, c.phone, c.email, c.school].some(
          (v) => v && v.toLowerCase().includes(q)
        )
    );
  }, [lifetimeMembers, dirQuery, matchedCustomerIds]);
  const handleQuickTimeInFromDirectory = async (opts: {
    key: string;
    customerId: string;
    customerName: string;
    isMember: boolean;
    memberCardNo?: string | null;
    planSubId?: string | null;
  }) => {
    setDirectoryError('');
    setCheckingInId(opts.key);
    try {
      await api.timeIn({
        customerId: opts.customerId,
        customerName: opts.customerName,
        isMember: opts.isMember,
        memberCardNo: opts.memberCardNo || null,
        planSubId: opts.planSubId || null,
        notes: null,
        allowOutsideHours: true,
      });
      onCheckedIn?.();
    } catch (err: any) {
      setDirectoryError(err?.message || 'Could not start study session.');
    } finally {
      setCheckingInId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Clean Centered 2-Tab Underline Navigation */}
      <div className="border-b border-slate-200">
        <div className="flex flex-wrap justify-center gap-6" role="tablist" aria-label="Plans and Membership">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sell'}
            onClick={() => setTab('sell')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs sm:text-sm font-bold transition ${
              tab === 'sell'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calendar className="h-4 w-4" />
            <span>Enroll & Cards</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'directory'}
            onClick={() => setTab('directory')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs sm:text-sm font-bold transition tabular-nums ${
              tab === 'directory'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <CreditCard className="h-4 w-4" />
            <span>Directory ({planSubs.length + lifetimeMembers.length})</span>
          </button>
        </div>
      </div>

      {/* Tab 1: Unified Enroll Plan / Sell Membership Card */}
      {tab === 'sell' && (
        <div className="mx-auto max-w-lg space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)]">
          {/* 1-Tap Switch: Study Plan vs Membership Card */}
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => {
                setSellMode('plan');
                setIsMember(Boolean(selectedStudent?.isMember));
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                sellMode === 'plan'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>Study Plan</span>
            </button>
            <button
              type="button"
              onClick={() => setSellMode('member')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                sellMode === 'member'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Award className="h-3.5 w-3.5" />
              <span>Membership Card</span>
            </button>
          </div>

          {sellMode === 'plan' ? (
            <form onSubmit={handleStartPlanSale} className="space-y-5">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900">Enroll in Study Plan</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Consecutive days with ₱0 daily time charge during valid dates. Pick a registered student.
                </p>
              </div>

          <StudentSearchPicker
            id="plan-customer-name"
            label="Registered Student"
            placeholder="Search registered student (name, SC no., phone, email)..."
            customers={customers}
            planSubs={planSubs}
            selected={selectedStudent}
            onSelect={(s) => {
              setSelectedStudent(s);
              setIsMember(Boolean(s.isMember));
            }}
            onClear={() => {
              setSelectedStudent(null);
              setIsMember(false);
            }}
            limit={10}
          />

          <div>
            <label className="block text-sm font-bold text-slate-800 mb-1.5">Rate Tier</label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setIsMember(false)}
                className={`rounded-xl border-2 py-2.5 text-xs font-bold transition ${
                  !isMember
                    ? 'border-blue-600 bg-blue-50/70 text-blue-950'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Walk-In Rate
              </button>
              <button
                type="button"
                onClick={() => setIsMember(true)}
                className={`rounded-xl border-2 py-2.5 text-xs font-bold transition ${
                  isMember
                    ? 'border-amber-500 bg-amber-50/80 text-amber-950'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                With Membership Card
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold text-slate-800 mb-1.5">Plan Package</label>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {settings.plans.map((p) => {
                const price = isMember ? p.member : p.nonMember;
                const active = selectedPlanType === p.type;
                return (
                  <button
                    key={p.type}
                    type="button"
                    onClick={() => setSelectedPlanType(p.type)}
                    className={`flex flex-col items-start rounded-xl border-2 p-3.5 text-left transition tabular-nums ${
                      active
                        ? 'border-blue-600 bg-blue-50/60'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-800">{p.label}</span>
                    <span className="mt-1 text-lg font-extrabold text-blue-700">{formatPeso(price)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <div>
              <label htmlFor="plan-start-date" className="block text-xs font-semibold text-slate-700">
                Start Date
              </label>
              <input
                id="plan-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="plan-end-date" className="block text-xs font-semibold text-slate-700">
                Valid Until
              </label>
              <input
                id="plan-end-date"
                type="text"
                readOnly
                value={computedEnd}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-sm font-bold text-slate-800"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!selectedStudent}
            className="w-full rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.25)] hover:bg-blue-700 tabular-nums disabled:opacity-50"
          >
            Charge {formatPeso(planPrice)}
          </button>
        </form>
          ) : (
            <form onSubmit={handleStartMembershipSale} className="space-y-5">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900">Issue Membership Card</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  One-time {formatPeso(settings.membershipCardPrice)} lifetime card unlocking member rates for a registered student.
                </p>
              </div>

          <StudentSearchPicker
            id="member-full-name"
            label="Registered Student"
            placeholder="Search registered student (name, SC no., phone, email)..."
            customers={customers}
            planSubs={planSubs}
            selected={selectedStudent}
            onSelect={(s) => {
              setSelectedStudent(s);
              setMemberCardNo(s.memberCardNo || '');
            }}
            onClear={() => {
              setSelectedStudent(null);
              setMemberCardNo('');
            }}
            limit={10}
          />

          <div>
            <label htmlFor="new-card-code" className="block text-xs font-semibold text-slate-700">
              Card Number / Code
            </label>
            <input
              id="new-card-code"
              type="text"
              required
              value={memberCardNo}
              onChange={(e) => setMemberCardNo(e.target.value)}
              placeholder="e.g. SC-2026-001"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900 placeholder:text-slate-400"
            />
          </div>

          <button
            type="submit"
            disabled={!selectedStudent || !memberCardNo.trim()}
            className="w-full rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.25)] hover:bg-blue-700 tabular-nums disabled:opacity-50"
          >
            Activate Card ({formatPeso(settings.membershipCardPrice)})
          </button>
        </form>
          )}
        </div>
      )}

      {/* Tab 2: Directory of Plans & Members (with 1-Tap Time In) */}
      {tab === 'directory' && (
        <div className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Fuzzy search name, SC no., phone, or card #..."
              aria-label="Search directory"
              className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-4 py-2 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>

          {directoryError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900">
              {directoryError}
            </div>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            {/* Study Plan Subscriptions */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)]">
              <h2 className="text-base font-bold text-slate-900 mb-3">
                Study Plans ({filteredPlanSubs.length})
              </h2>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {filteredPlanSubs.map((p) => {
                    const active = isPlanActiveOnDate(p, todayYmd);
                    const rowKey = `plan-${p.id}`;
                    return (
                      <div key={p.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{p.customerName}</div>
                          <div className="text-xs text-slate-600 tabular-nums">
                            {p.planType.replace('_', '-')} · {p.startDate} to {p.endDate}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                              active
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {active ? 'Active' : 'Expired'}
                          </span>
                          {active && onCheckedIn && (
                            <button
                              type="button"
                              disabled={checkingInId === rowKey}
                              onClick={() =>
                                handleQuickTimeInFromDirectory({
                                  key: rowKey,
                                  customerId: p.customerId,
                                  customerName: p.customerName,
                                  isMember: Boolean(p.isMember),
                                  planSubId: p.id,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              <Clock className="h-3 w-3" />
                              <span>Time In</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Lifetime Members List */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.04)]">
              <h2 className="text-base font-bold text-slate-900 mb-3">
                Lifetime Members ({filteredMembers.length})
              </h2>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {filteredMembers.map((c) => {
                    const rowKey = `member-${c.id}`;
                    const activePlan = planSubs.find(
                      (p) => p.customerId === c.id && isPlanActiveOnDate(p, todayYmd)
                    );
                    return (
                      <div key={c.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{c.name}</div>
                          <div className="text-xs text-slate-600 tabular-nums">
                            {[c.studentNo, c.memberCardNo || 'No Card ID', c.phone]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                            <CheckCircle2 className="h-3 w-3" /> Member
                          </span>
                          {onCheckedIn && (
                            <button
                              type="button"
                              disabled={checkingInId === rowKey}
                              onClick={() =>
                                handleQuickTimeInFromDirectory({
                                  key: rowKey,
                                  customerId: c.id,
                                  customerName: c.name,
                                  isMember: true,
                                  memberCardNo: c.memberCardNo,
                                  planSubId: activePlan ? activePlan.id : null,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              <Clock className="h-3 w-3" />
                              <span>Time In</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingCheckout && (
        <PaymentModal
          title={pendingCheckout.title}
          customerName={pendingCheckout.customerName}
          isMember={pendingCheckout.isMember}
          lines={pendingCheckout.lines}
          qrPhImageUrl={settings.qrPhImageUrl}
          onCancel={() => setPendingCheckout(null)}
          onConfirm={handleConfirmPayment}
        />
      )}
    </div>
  );
};
