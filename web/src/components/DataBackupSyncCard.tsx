import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  GitMerge,
  HardDriveDownload,
  History,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  BackupHistoryAction,
  BackupHistoryEntry,
  ValidatedBackup,
  formatItemCountsSummary,
  getBackupItemCounts,
} from '../backupSync';
import { loadOfflineState } from '../offlineStore';

interface DataBackupSyncCardProps {
  onRefresh: () => void | Promise<void>;
  onNotify: (message: string) => void;
}

const ACTION_BADGE_STYLES: Record<
  BackupHistoryAction,
  { label: string; className: string; icon: React.ReactNode }
> = {
  downloaded: {
    label: 'Downloaded',
    className: 'bg-blue-100 text-blue-900',
    icon: <Download className="h-3 w-3" />,
  },
  safety_copy: {
    label: 'Safety copy',
    className: 'bg-emerald-50 border border-emerald-200 text-emerald-950',
    icon: <ShieldCheck className="h-3 w-3" />,
  },
  combined: {
    label: 'Combined',
    className: 'bg-blue-100 text-blue-900',
    icon: <GitMerge className="h-3 w-3" />,
  },
  replaced: {
    label: 'Replaced',
    className: 'bg-amber-100 text-amber-950',
    icon: <RefreshCw className="h-3 w-3" />,
  },
  restored_safety: {
    label: 'Restored',
    className: 'bg-emerald-50 border border-emerald-200 text-emerald-950',
    icon: <RotateCcw className="h-3 w-3" />,
  },
  cleaned_duplicates: {
    label: 'Cleaned',
    className: 'bg-emerald-50 border border-emerald-200 text-emerald-950',
    icon: <Sparkles className="h-3 w-3" />,
  },
};

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const DataBackupSyncCard: React.FC<DataBackupSyncCardProps> = ({
  onRefresh,
  onNotify,
}) => {
  const [, setSyncTick] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [importError, setImportError] = useState('');
  const [pendingImport, setPendingImport] = useState<ValidatedBackup | null>(null);
  const [syncMode, setSyncMode] = useState<'combine' | 'replace'>('combine');
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [confirmResetHistory, setConfirmResetHistory] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const meta = api.getBackupMeta();
  const history = api.getBackupHistory();
  const localCounts = getBackupItemCounts(loadOfflineState());
  const duplicateScan = api.scanDataDuplicates();

  const bumpTick = () => setSyncTick((t) => t + 1);

  useEffect(() => {
    let active = true;
    api.syncSnapshotFromHubIfOnline().then((synced) => {
      if (active && synced) bumpTick();
    });
    return () => {
      active = false;
    };
  }, []);

  const handleExport = async () => {
    setImportError('');
    setExporting(true);
    try {
      const res = await api.exportDataBackup();
      bumpTick();
      onNotify(`Backup exported (${res.fileName}).`);
    } catch (err: any) {
      setImportError(err?.message || 'Could not export backup file.');
    } finally {
      setExporting(false);
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError('');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') {
          throw new Error('Could not read the selected file.');
        }
        const validated = await api.prepareDataBackupImport(reader.result, file.name);
        setSyncMode('combine');
        setPendingImport(validated);
        bumpTick();
      } catch (err: any) {
        setImportError(err?.message || 'Could not validate backup file.');
      }
    };
    reader.onerror = () => {
      setImportError('Failed to read the selected file.');
    };
    reader.readAsText(file);
  };

  const handleConfirmSync = async () => {
    if (!pendingImport) return;
    setApplying(true);
    setImportError('');
    try {
      const result = await api.applyDataBackup(pendingImport, syncMode);
      setPendingImport(null);
      setConfirmRestoreId(null);
      setConfirmCleanup(false);
      bumpTick();
      await onRefresh();
      onNotify(result.summary);
    } catch (err: any) {
      setImportError(err?.message || 'Could not apply imported backup.');
    } finally {
      setApplying(false);
    }
  };

  const handleConfirmRestoreSafety = async (snapshotId: string) => {
    setApplying(true);
    setImportError('');
    try {
      const result = await api.restoreDataSafetyCopy(snapshotId);
      setConfirmRestoreId(null);
      setConfirmCleanup(false);
      bumpTick();
      await onRefresh();
      onNotify(result.summary);
    } catch (err: any) {
      setImportError(err?.message || 'Could not restore safety copy.');
    } finally {
      setApplying(false);
    }
  };

  const handleConfirmCleanupDuplicates = async () => {
    setApplying(true);
    setImportError('');
    try {
      const result = await api.cleanupDataDuplicates();
      setConfirmCleanup(false);
      bumpTick();
      await onRefresh();
      onNotify(result.summary);
    } catch (err: any) {
      setImportError(err?.message || 'Could not clean up duplicate records.');
    } finally {
      setApplying(false);
    }
  };

  const handleDownloadSafety = (snapshotId: string) => {
    try {
      const fileName = api.downloadDataSafetyCopy(snapshotId);
      onNotify(`Safety copy downloaded (${fileName}).`);
    } catch (err: any) {
      setImportError(err?.message || 'Safety copy is no longer available.');
    }
  };

  const visibleHistory: BackupHistoryEntry[] = showAllHistory ? history : history.slice(0, 6);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(15,23,42,0.04)] space-y-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Data Backup & Device Sync</h2>
        <p className="text-xs text-slate-600">
          Export all local app data into a dated JSON file or sync a backup from another device. Every import saves a safety copy first.
        </p>
      </div>

      {/* Last Backup Status + Local Record Counts */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
            <Clock className="h-3.5 w-3.5 text-blue-600" />
            <span>Last backup:</span>
            <span className="font-bold text-slate-900 tabular-nums">
              {meta.lastBackupAt ? formatTimestamp(meta.lastBackupAt) : 'No backup downloaded yet'}
            </span>
          </div>
          {meta.lastBackupFileName && (
            <span className="font-mono text-[11px] text-slate-600">{meta.lastBackupFileName}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-700 tabular-nums">
          <span>
            Sales: <strong className="text-slate-900">{localCounts.sales}</strong>
          </span>
          <span>
            Customers: <strong className="text-slate-900">{localCounts.customers}</strong>
          </span>
          <span>
            Plans: <strong className="text-slate-900">{localCounts.planSubs}</strong>
          </span>
          <span>
            Visits: <strong className="text-slate-900">{localCounts.visits}</strong>
          </span>
          <span>
            Expenses: <strong className="text-slate-900">{localCounts.expenses}</strong>
          </span>
          <span>
            Shifts: <strong className="text-slate-900">{localCounts.shifts}</strong>
          </span>
          <span>
            Menu: <strong className="text-slate-900">{localCounts.products}</strong>
          </span>
        </div>
      </div>

      {/* Primary Actions */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={exporting || applying}
          onClick={handleExport}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <HardDriveDownload className="h-4 w-4" />
          <span>{exporting ? 'Exporting...' : 'Export Backup (.json)'}</span>
        </button>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50">
          <Upload className="h-3.5 w-3.5" />
          <span>Import & Sync (.json)</span>
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleFileSelected}
            disabled={applying}
            className="hidden"
          />
        </label>
      </div>

      {/* Existing Duplicate Cleanup Bar */}
      {duplicateScan.totalDuplicates > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold tabular-nums">
                Found {duplicateScan.totalDuplicates} duplicate{' '}
                {duplicateScan.totalDuplicates === 1 ? 'record' : 'records'} on this device
              </div>
              <div className="text-[11px] opacity-90 tabular-nums">{duplicateScan.summary}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {confirmCleanup ? (
              <>
                <button
                  type="button"
                  disabled={applying}
                  onClick={handleConfirmCleanupDuplicates}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {applying ? 'Cleaning...' : 'Confirm Remove'}
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setConfirmCleanup(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={applying}
                onClick={() => setConfirmCleanup(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Remove Duplicates</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
          <div className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
            <span>No duplicate records detected on this device.</span>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={async () => {
              await api.syncSnapshotFromHubIfOnline();
              bumpTick();
            }}
            className="text-[11px] font-bold text-blue-600 hover:underline"
          >
            Re-scan
          </button>
        </div>
      )}

      {importError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
        >
          <span>{importError}</span>
          <button
            type="button"
            onClick={() => setImportError('')}
            aria-label="Dismiss error"
            className="rounded p-0.5 hover:opacity-75"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Backup History Log */}
      <div className="border-t border-slate-100 pt-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <History className="h-4 w-4 text-blue-600" />
            <span>Backup History</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
              {history.length} {history.length === 1 ? 'entry' : 'entries'}
            </span>
            {(history.length > 0 || Boolean(meta.lastBackupAt)) && (
              confirmResetHistory ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => {
                      api.clearBackupHistory();
                      setConfirmResetHistory(false);
                      setConfirmRestoreId(null);
                      setShowAllHistory(false);
                      bumpTick();
                      onNotify('Backup history cleared.');
                    }}
                    className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => setConfirmResetHistory(false)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setConfirmResetHistory(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3 text-red-600 dark:text-red-400" />
                  <span>Reset History</span>
                </button>
              )
            )}
          </div>
        </div>

        {history.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
            No backup activity yet. Exports, automatic safety copies, and device sync events will be recorded here.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {visibleHistory.map((entry) => {
              const badge = ACTION_BADGE_STYLES[entry.action];
              const canRestoreSafety =
                entry.action === 'safety_copy' &&
                Boolean(entry.snapshotId) &&
                api.hasSafetySnapshot(entry.snapshotId!);
              const isConfirmingThis = confirmRestoreId === entry.id;

              return (
                <div key={entry.id} className="px-3.5 py-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold ${badge.className}`}
                    >
                      {badge.icon}
                      <span>{badge.label}</span>
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                      {formatTimestamp(entry.timestamp)}
                    </span>
                  </div>

                  <p className="text-slate-800 leading-relaxed">{entry.summary}</p>

                  {canRestoreSafety && entry.snapshotId && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {isConfirmingThis ? (
                        <>
                          <span className="text-[11px] font-bold text-slate-700">
                            Restore this snapshot?
                          </span>
                          <button
                            type="button"
                            disabled={applying}
                            onClick={() => handleConfirmRestoreSafety(entry.snapshotId!)}
                            className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            {applying ? 'Restoring...' : 'Confirm Restore'}
                          </button>
                          <button
                            type="button"
                            disabled={applying}
                            onClick={() => setConfirmRestoreId(null)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={applying}
                            onClick={() => setConfirmRestoreId(entry.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            disabled={applying}
                            onClick={() => handleDownloadSafety(entry.snapshotId!)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Download className="h-3 w-3" />
                            <span>Download</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {history.length > 6 && (
          <button
            type="button"
            onClick={() => setShowAllHistory((v) => !v)}
            className="text-xs font-bold text-blue-600 hover:underline"
          >
            {showAllHistory ? 'Show recent 6 entries' : `Show all (${history.length})`}
          </button>
        )}
      </div>

      {/* Sync Mode Choice Modal */}
      {pendingImport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs"
        >
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div>
                <h3 id="sync-modal-title" className="text-base font-bold text-slate-900">
                  Import & Device Sync
                </h3>
                <p className="mt-0.5 text-xs text-slate-600 break-all">
                  {pendingImport.fileName}
                  {pendingImport.exportedAt
                    ? ` · Exported ${formatTimestamp(pendingImport.exportedAt)}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={applying}
                onClick={() => setPendingImport(null)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="font-bold text-slate-900">File Contents ({pendingImport.totalItems} items)</div>
                <div className="text-slate-700 tabular-nums">
                  {formatItemCountsSummary(pendingImport.counts)}
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-950">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
                <span>
                  An automatic <strong>Safety copy</strong> of your current local data will be saved before applying changes.
                </span>
              </div>

              <div className="space-y-2.5">
                <div className="font-bold uppercase tracking-wider text-[11px] text-slate-500">
                  Choose Sync Mode
                </div>

                {/* Mode 1: Combine */}
                <button
                  type="button"
                  onClick={() => setSyncMode('combine')}
                  className={`w-full rounded-xl border p-3.5 text-left transition space-y-1.5 ${
                    syncMode === 'combine'
                      ? 'border-blue-600 bg-blue-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <GitMerge className="h-4 w-4 text-blue-600" />
                      <span>Combine (Merge New Items)</span>
                    </div>
                    <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-950">
                      Recommended
                    </span>
                  </div>
                  <p className="text-slate-700">
                    Merges new records from this file with your existing local data, strictly skipping duplicate records (even with different device IDs) and keeping this device&apos;s settings.
                  </p>
                  <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 tabular-nums">
                    {pendingImport.previewCombine.totalAdded > 0 ? (
                      <>
                        Will add <strong>{pendingImport.previewCombine.totalAdded}</strong> new{' '}
                        {pendingImport.previewCombine.totalAdded === 1 ? 'item' : 'items'} (
                        {formatItemCountsSummary(pendingImport.previewCombine.addedCounts)})
                        {pendingImport.previewCombine.totalSkipped > 0
                          ? ` · skip ${pendingImport.previewCombine.totalSkipped} duplicate${pendingImport.previewCombine.totalSkipped === 1 ? '' : 's'}`
                          : ''}
                      </>
                    ) : (
                      <>
                        No new items found — all {pendingImport.previewCombine.totalSkipped} records already exist locally.
                      </>
                    )}
                  </div>
                </button>

                {/* Mode 2: Replace */}
                <button
                  type="button"
                  onClick={() => setSyncMode('replace')}
                  className={`w-full rounded-xl border p-3.5 text-left transition space-y-1.5 ${
                    syncMode === 'replace'
                      ? 'border-red-500 bg-red-50 dark:border-red-500 dark:bg-red-950/30'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                    <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
                    <span>Replace All Data</span>
                  </div>
                  <p className="text-slate-700">
                    Overwrites all current local data and shop settings on this device with the imported file.
                  </p>
                  {syncMode === 'replace' && (
                    <div className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200">
                      Current data will be overwritten (recoverable via the automatic Safety copy).
                    </div>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                disabled={applying}
                onClick={() => setPendingImport(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={handleConfirmSync}
                className={`rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                  syncMode === 'replace'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {applying
                  ? 'Applying...'
                  : syncMode === 'combine'
                  ? 'Combine Data'
                  : 'Replace All Local Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
