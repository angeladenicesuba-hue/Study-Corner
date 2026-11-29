import React, { useState } from 'react';
import { Users, CreditCard, AlertTriangle, ClipboardList } from 'lucide-react';
import { AppSettings, Customer, PlanSub, Product, SaleRecord, Visit } from '@shared/types';
import { SheetStatus } from '../api';
import { WhosInView } from './WhosInView';
import { PlansView } from './PlansView';
import { DuplicatesView } from './DuplicatesView';
import { StudentsView } from './StudentsView';

export type StudySubTab = 'whos_in' | 'plans' | 'registrations';

interface StudyViewProps {
  subTab: StudySubTab;
  onSubTabChange: (tab: StudySubTab) => void;
  visits: Visit[];
  products: Product[];
  settings: AppSettings;
  customers: Customer[];
  planSubs: PlanSub[];
  staffName: string;
  onRefresh: () => void;
  onSaleCompleted: (sale: SaleRecord) => void;
  duplicateCount?: number;
  sheet?: SheetStatus | null;
  onOpenSheetSettings?: () => void;
}

export const StudyView: React.FC<StudyViewProps> = ({
  subTab,
  onSubTabChange,
  visits,
  products,
  settings,
  customers,
  planSubs,
  staffName,
  onRefresh,
  onSaleCompleted,
  duplicateCount = 0,
  sheet,
  onOpenSheetSettings,
}) => {
  const [showDupes, setShowDupes] = useState(false);
  const tabs: Array<{
    id: StudySubTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'whos_in',
      label: "Who's In",
      icon: <Users className="h-4 w-4" />,
      badge: visits.length,
    },
    {
      id: 'plans',
      label: 'Plans & Members',
      icon: <CreditCard className="h-4 w-4" />,
    },
    {
      id: 'registrations',
      label: 'Registrations',
      icon: <ClipboardList className="h-4 w-4" />,
      badge: customers.length,
    },
  ];

  if (showDupes) {
    return <DuplicatesView onBack={() => setShowDupes(false)} onChanged={onRefresh} />;
  }

  return (
    <div className="space-y-5">
      {duplicateCount > 0 && (
        <button
          type="button"
          onClick={() => setShowDupes(true)}
          className="mx-auto flex min-h-11 w-full max-w-lg items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-left text-sm font-bold text-amber-950 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-700"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
          <span>
            {duplicateCount} possible duplicate{duplicateCount === 1 ? '' : 's'} to review
          </span>
        </button>
      )}
      {/* Centered 3-Tab Sub-Navigation Bar */}
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label="Study Desk Sections"
          className="inline-flex flex-wrap items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-[0_1px_3px_rgba(45,22,6,0.04)]"
        >
          {tabs.map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSubTabChange(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs sm:text-sm font-bold transition ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`ml-0.5 rounded-full px-1.5 py-0.2 text-xs font-bold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : tab.badge > 0
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Sub-View */}
      {subTab === 'whos_in' && (
        <WhosInView
          visits={visits}
          products={products}
          settings={settings}
          customers={customers}
          planSubs={planSubs}
          staffName={staffName}
          onRefresh={onRefresh}
          onSaleCompleted={onSaleCompleted}
          hideHeader
        />
      )}

      {subTab === 'plans' && (
        <PlansView
          settings={settings}
          customers={customers}
          planSubs={planSubs}
          staffName={staffName}
          onSaleCompleted={onSaleCompleted}
          onCheckedIn={() => {
            onRefresh();
            onSubTabChange('whos_in');
          }}
        />
      )}

      {subTab === 'registrations' && (
        <StudentsView
          customers={customers}
          planSubs={planSubs}
          sheet={sheet}
          onRefresh={onRefresh}
          onOpenSheetSettings={onOpenSheetSettings}
          onCheckedIn={() => {
            onRefresh();
            onSubTabChange('whos_in');
          }}
        />
      )}
    </div>
  );
};
