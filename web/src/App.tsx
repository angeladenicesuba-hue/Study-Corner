import React, { useEffect, useRef, useState } from 'react';
import {
  Sun,
  Users,
  DoorOpen,
  Utensils,
  BookOpen,
  Settings,
  AlertTriangle,
  HelpCircle,
  Download,
  X,
} from 'lucide-react';
import { InventoryData, SaleRecord } from '@shared/types';
import { hoursForDate, isClosingSoon } from '@shared/billing';
import { api, BootstrapData, SheetStatus, SyncStatus } from './api';
import { timeAgo } from './views/SheetView';
import { AppVersionInfo, checkForAppUpdate } from './updater';
import { StudySubTab, StudyView } from './views/StudyView';
import { FoodPosView } from './views/FoodPosView';
import { LedgerView } from './views/LedgerView';
import { RoomView } from './views/RoomView';
import { SettingsView } from './views/SettingsView';
import { ReceiptModal } from './components/ReceiptModal';
import { TutorialModal, hasSeenTutorial } from './components/TutorialModal';
import { QuickActions } from './components/QuickActions';
import { UndoToast } from './components/UndoToast';
import { TodayView } from './views/TodayView';
import { fireIntent, onIntent, peekIntent, takeIntent } from './intent';
import { Intent, loadPlace, MainSection, savePlace, shortcutFor, swipeTarget } from './nav';

type SectionId = MainSection | 'settings';

/** Screens where an intent's work happens. */
const INTENT_SECTION: Partial<Record<Intent['kind'], MainSection>> = {
  timeIn: 'study',
  newBooking: 'room',
  sell: 'food',
  expense: 'ledger',
};

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

/** A swipe that starts here belongs to the control, not to tab switching. */
function blocksSwipe(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  if (el.closest('input, textarea, select, [role="dialog"], [role="alertdialog"], [data-no-swipe]')) return true;
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    const o = getComputedStyle(n).overflowX;
    if ((o === 'auto' || o === 'scroll') && n.scrollWidth > n.clientWidth) return true;
  }
  return false;
}

function getInitialLocation(): { section: SectionId; subTab: StudySubTab } {
  const params = new URLSearchParams(window.location.search);
  const s = params.get('section');
  if (!s) {
    const place = loadPlace(window.localStorage);
    return { section: place.section, subTab: place.studyTab };
  }
  if (s === 'plans') {
    return { section: 'study', subTab: 'plans' };
  }
  if (s === 'registrations') {
    return { section: 'study', subTab: 'registrations' };
  }
  if (s === 'time_in' || s === 'whos_in') {
    return { section: 'study', subTab: 'whos_in' };
  }
  if (s === 'today' || s === 'food' || s === 'room' || s === 'ledger' || s === 'settings' || s === 'study') {
    return { section: s, subTab: 'whos_in' };
  }
  return { section: 'today', subTab: 'whos_in' };
}

export const App: React.FC = () => {
  const [initialLoc] = useState(getInitialLocation);
  const [section, setSection] = useState<SectionId>(initialLoc.section);
  const [studySubTab, setStudySubTab] = useState<StudySubTab>(initialLoc.subTab);
  const [data, setData] = useState<BootstrapData | null>(null);
  const [staffName, setStaffName] = useState<string>(() => loadPlace(window.localStorage).staffName);
  const [lastSale, setLastSale] = useState<SaleRecord | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [sheet, setSheet] = useState<SheetStatus | null>(null);
  const [inventory, setInventory] = useState<InventoryData | null>(null);
  const [settingsTab, setSettingsTab] = useState<'sheet' | undefined>(undefined);
  const [showTutorial, setShowTutorial] = useState<boolean>(() => !hasSeenTutorial());
  const [availableUpdate, setAvailableUpdate] = useState<AppVersionInfo | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState<boolean>(false);
  const [deviceStudio, setDeviceStudio] = useState<boolean>(() => {
    return new URLSearchParams(window.location.search).get('preview') === 'devices';
  });

  useEffect(() => {
    if (section !== 'settings') savePlace(window.localStorage, { section, studyTab: studySubTab, staffName });
  }, [section, studySubTab, staffName]);

  // Quick actions, Today cards and shortcuts ask for work; switch to its tab, the tab does the rest.
  useEffect(
    () =>
      onIntent(() => {
        const p = peekIntent();
        if (!p) return;
        if (p.kind === 'section') {
          takeIntent();
          setSection(p.section);
        } else if (p.kind === 'help') {
          takeIntent();
          setShowTutorial(true);
        } else {
          if (p.kind === 'timeIn') setStudySubTab('whos_in');
          setSection(INTENT_SECTION[p.kind] ?? 'today');
        }
      }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const intent = shortcutFor(e.key, isTyping(e.target));
      if (!intent) return;
      e.preventDefault();
      fireIntent(intent);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const swipe = useRef<{ x: number; y: number; blocked: boolean } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    swipe.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, blocked: blocksSwipe(e.target) } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const next = swipeTarget(section, t.clientX - start.x, t.clientY - start.y, start.blocked);
    if (next) setSection(next);
  };

  const loadBootstrap = async () => {
    const res = await api.getBootstrap().catch(() => null);
    if (res) setData(res);
    api.syncStatus().then(setSync, () => {});
    api.sheetStatus().then(setSheet, () => {});
    loadInventory();
  };

  const loadInventory = () => api.listInventory().then(setInventory, () => {});

  useEffect(() => {
    loadBootstrap();
    checkForAppUpdate().then((res) => {
      if (res.hasUpdate && res.remote) {
        setAvailableUpdate(res.remote);
      }
    });

    // Rust owns the data; poll so changes pulled from the sheet show up.
    const timer = setInterval(loadBootstrap, 30000);
    return () => clearInterval(timer);
  }, []);

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="text-center">
          <div className="text-base font-bold text-slate-900">Loading Study Corner POS...</div>
          <p className="mt-1 text-xs text-slate-600">Preparing local database</p>
        </div>
      </div>
    );
  }

  if (deviceStudio) {
    return (
      <div className="min-h-screen bg-slate-950 text-white p-6 space-y-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-lg font-bold">Study Corner — Responsive Device Preview</h1>
            <p className="text-xs text-slate-300">
              Desktop uses top navigation • Tablet & Phone use fixed bottom navigation
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(['study', 'food', 'room', 'ledger', 'settings'] as SectionId[]).map((sec) => (
              <button
                key={sec}
                onClick={() => setSection(sec)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                  section === sec ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                }`}
              >
                {sec === 'food' ? 'Food POS' : sec}
              </button>
            ))}
            <button
              onClick={() => setDeviceStudio(false)}
              className="ml-2 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <X className="h-4 w-4" /> Exit Preview
            </button>
          </div>
        </div>

        <div className="mx-auto max-w-7xl space-y-10">
          <div className="grid gap-8 lg:grid-cols-12 items-start">
            <div className="lg:col-span-5 flex flex-col items-center">
              <div className="mb-2 text-xs font-bold text-blue-300">Phone (375 × 740)</div>
              <div className="overflow-hidden rounded-[32px] border-[8px] border-slate-800 bg-slate-900 shadow-xl">
                <iframe title="Phone Preview" src={`/?section=${section}`} className="h-[740px] w-[375px] bg-white" />
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col items-center">
              <div className="mb-2 text-xs font-bold text-emerald-300">Tablet (768 × 740)</div>
              <div className="overflow-hidden rounded-[24px] border-[8px] border-slate-800 bg-slate-900 shadow-xl w-full max-w-[768px]">
                <iframe title="Tablet Preview" src={`/?section=${section}`} className="h-[740px] w-full bg-white" />
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center">
            <div className="mb-2 text-xs font-bold text-amber-300">Desktop (1280 × 720)</div>
            <div className="w-full overflow-hidden rounded-2xl border-[8px] border-slate-800 bg-slate-900 shadow-xl">
              <iframe title="Desktop Preview" src={`/?section=${section}`} className="h-[720px] w-full bg-white" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: SectionId;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'today',
      label: 'Today',
      icon: <Sun className="h-4 w-4" />,
    },
    {
      id: 'study',
      label: 'Study',
      icon: <Users className="h-4 w-4" />,
      badge: data.activeVisits.length,
    },
    {
      id: 'food',
      label: 'Food POS',
      icon: <Utensils className="h-4 w-4" />,
      badge: inventory?.materials.filter((m) => m.status !== 'ok').length,
    },
    {
      id: 'room',
      label: 'Room',
      icon: <DoorOpen className="h-4 w-4" />,
    },
    {
      id: 'ledger',
      label: 'Ledger',
      icon: <BookOpen className="h-4 w-4" />,
    },
  ];

  const closeHour = hoursForDate(data.settings, new Date()).close;
  const closingSoon = isClosingSoon(new Date(), closeHour);

  return (
    <div className="min-h-screen bg-slate-50 pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-12">
      {/* Clean, Calm Top Bar */}
      <header className="sticky top-0 z-30 bg-nav shadow-[0_2px_10px_rgba(45,22,6,0.18)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:gap-4 px-3 sm:px-4 py-3">
          {/* Brand & Sync Status */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <img
              src="/logo.webp"
              alt="Study Corner Logo"
              className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-xl bg-[#FBF3EC] object-contain p-0.5"
            />
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate font-display text-lg sm:text-2xl font-semibold tracking-tight text-[#FBF3EC]">
                {data.settings.shopName}
              </span>
              {sync && (
                <span
                  title={
                    sync.sheetConfigured
                      ? `Last synced: ${sync.lastSyncAt ?? 'never'}`
                      : 'Not connected to sheet'
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2 sm:px-3 py-1 text-xs sm:text-sm font-medium text-[#FBF3EC]"
                >
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      !sync.sheetConfigured || sync.pendingCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                  />
                  <span className="hidden sm:inline lg:hidden 2xl:inline">
                    {!sync.sheetConfigured
                      ? 'Not connected to sheet'
                      : sync.pendingCount > 0
                        ? `${sync.pendingCount} pending`
                        : 'Synced'}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-1.5" aria-label="Main Navigation">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`relative flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                    active
                      ? 'bg-[#F2F2F0] text-[#8B3A00]'
                      : 'text-[#FBF3EC]/85 hover:bg-white/10 hover:text-[#FBF3EC]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`ml-0.5 rounded-full px-1.5 py-0.2 text-xs font-bold tabular-nums ${
                        active ? 'bg-[#8B3A00] text-[#FBF3EC]' : 'bg-[#FBF3EC] text-[#8B3A00]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Staff Indicator + Quick Guide + Top-Right Settings */}
          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="staff-name-input" className="hidden md:inline lg:hidden 2xl:inline text-sm font-medium text-[#FBF3EC]/80">
              Staff:
            </label>
            <input
              id="staff-name-input"
              type="text"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              aria-label="Staff Name"
              className="h-9 w-24 sm:w-28 rounded-xl border border-white/25 bg-white/10 px-2.5 sm:px-3 text-xs sm:text-sm font-semibold text-[#FBF3EC] focus:border-[#FBF3EC] focus:bg-white/15 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowTutorial(true)}
              title="Open Quick Guide"
              aria-label="Open Quick Guide"
              className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-[#FBF3EC] hover:bg-white/20 transition"
            >
              <HelpCircle className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSettingsTab(undefined);
                setSection(section === 'settings' ? 'study' : 'settings');
              }}
              title="Settings"
              aria-label="Settings"
              aria-pressed={section === 'settings'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition ${
                section === 'settings'
                  ? 'border-[#F2F2F0] bg-[#F2F2F0] text-[#8B3A00]'
                  : 'border-white/20 bg-white/10 text-[#FBF3EC] hover:bg-white/20'
              }`}
            >
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* In-App APK Update Banner (shown only when a newer build is on GitHub Releases) */}
      {availableUpdate && !dismissedUpdate && (
        <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-950">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              New Study Corner POS update available (Build #{availableUpdate.buildNumber}).
            </span>
            <div className="flex items-center gap-2">
              <a
                href={availableUpdate.apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-xs font-bold text-white hover:bg-blue-700"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Update APK</span>
              </a>
              <button
                type="button"
                onClick={() => setDismissedUpdate(true)}
                aria-label="Dismiss update banner"
                className="rounded-lg p-1 text-emerald-800 hover:bg-emerald-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stale sheet sync banner */}
      {sheet?.stale && (
        <div role="status" className="border-b border-slate-200 bg-slate-100 px-4 py-2 text-xs text-slate-800">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold">Last synced {timeAgo(sheet.lastSyncAt)}. Check the sheet connection.</span>
            <button
              type="button"
              onClick={() => {
                setSettingsTab('sheet');
                setSection('settings');
              }}
              className="min-h-8 font-bold text-blue-700 underline"
            >
              Open Sheet
            </button>
          </div>
        </div>
      )}

      {/* 8:45 PM Closing Reminder Banner */}
      {closingSoon && data.activeVisits.length > 0 && (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-xs font-bold text-amber-950">
          <AlertTriangle className="mr-1.5 inline h-4 w-4 text-amber-700" />
          Shop closes at {closeHour > 12 ? closeHour - 12 : closeHour}:00 {closeHour >= 12 ? 'PM' : 'AM'} — {data.activeVisits.length} active session(s) still checked in.
        </div>
      )}

      {/* Main Content Area */}
      <main className="mx-auto max-w-6xl px-4 pt-6" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div key={section} className="sc-enter">
        {section === 'today' && (
          <TodayView visits={data.activeVisits} staffName={staffName} onGo={(s) => setSection(s)} />
        )}

        {section === 'study' && (
          <StudyView
            subTab={studySubTab}
            onSubTabChange={setStudySubTab}
            visits={data.activeVisits}
            products={data.products}
            settings={data.settings}
            customers={data.customers}
            planSubs={data.planSubs}
            staffName={staffName}
            onRefresh={loadBootstrap}
            duplicateCount={sheet?.duplicateCount ?? 0}
            sheet={sheet}
            onOpenSheetSettings={() => {
              setSettingsTab('sheet');
              setSection('settings');
            }}
            onSaleCompleted={(sale) => {
              setLastSale(sale);
              loadBootstrap();
            }}
          />
        )}

        {section === 'food' && (
          <FoodPosView
            products={data.products}
            settings={data.settings}
            staffName={staffName}
            activeVisits={data.activeVisits}
            inventory={inventory}
            onInventoryChanged={loadInventory}
            onSaleCompleted={(sale) => {
              setLastSale(sale);
              loadBootstrap();
            }}
            onTabUpdated={loadBootstrap}
          />
        )}

        {section === 'room' && (
          <RoomView
            settings={data.settings}
            staffName={staffName}
            onSaleCompleted={(sale) => {
              setLastSale(sale);
              loadBootstrap();
            }}
          />
        )}

        {section === 'ledger' && <LedgerView staffName={staffName} />}

        {section === 'settings' && (
          <SettingsView
            key={settingsTab ?? 'settings'}
            initialTab={settingsTab}
            onSheetStatus={setSheet}
            settings={data.settings}
            products={data.products}
            onRefresh={loadBootstrap}
            onOpenDeviceStudio={() => setDeviceStudio(true)}
            onOpenTutorial={() => setShowTutorial(true)}
          />
        )}
        </div>
      </main>

      {/* Tablet & Phone Fixed Bottom Navigation Bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 bg-nav px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_14px_rgba(45,22,6,0.2)] lg:hidden"
        aria-label="Mobile Navigation"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-1.5">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`relative flex flex-col items-center justify-center rounded-xl py-2.5 px-1.5 transition ${
                  active
                    ? 'bg-[#F2F2F0] text-[#8B3A00]'
                    : 'text-[#FBF3EC]/85 hover:bg-white/10 hover:text-[#FBF3EC]'
                }`}
              >
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`absolute right-1.5 top-1 rounded-full px-1.5 py-0.2 text-[11px] font-bold tabular-nums ${
                      active ? 'bg-[#8B3A00] text-[#FBF3EC]' : 'bg-[#FBF3EC] text-[#8B3A00]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
                <span className="[&>svg]:h-5 [&>svg]:w-5">{item.icon}</span>
                <span className="mt-1.5 text-xs font-semibold leading-none tracking-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <QuickActions onPick={fireIntent} />
      <UndoToast />

      {lastSale && (
        <ReceiptModal
          celebrate
          sale={lastSale}
          settings={data.settings}
          onClose={() => setLastSale(null)}
        />
      )}

      {showTutorial && (
        <TutorialModal
          settings={data.settings}
          onNavigate={(sec) => {
            if (sec === 'plans') {
              setSection('study');
              setStudySubTab('plans');
            } else if (sec === 'whos_in' || sec === 'time_in') {
              setSection('study');
              setStudySubTab('whos_in');
            } else {
              setSection(sec);
            }
          }}
          onClose={() => setShowTutorial(false)}
        />
      )}
    </div>
  );
};
