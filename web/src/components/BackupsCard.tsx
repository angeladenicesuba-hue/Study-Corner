import React, { useEffect, useState } from 'react';
import { Archive, Download, RotateCcw, ShieldCheck } from 'lucide-react';
import { formatManila } from '@shared/billing';
import { api, BackupFile } from '../api';
import { ConfirmDialog, ConfirmRequest } from './ConfirmDialog';

function kind(name: string): string {
  if (name.endsWith('-auto.sqlite')) return 'Daily';
  if (name.endsWith('-shift-close.sqlite')) return 'Shift close';
  if (name.endsWith('-before-restore.sqlite')) return 'Before restore';
  return 'Manual';
}

function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Device backups: list, back up now, copy to Downloads, restore. */
export const BackupsCard: React.FC<{ onRestored: () => void }> = ({ onRestored }) => {
  const [backups, setBackups] = useState<BackupFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    api.listBackups().then(setBackups, (e) => setError(String(e.message ?? e)));
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const askRestore = (b: BackupFile) =>
    setConfirm({
      title: 'Restore this backup?',
      message: (
        <>
          This device goes back to {formatManila(b.savedAt, true)}. A copy of the data as it is now is saved
          first. Changes already on the Google Sheet come back on the next sync.
        </>
      ),
      confirmLabel: 'Restore',
      typeToConfirm: 'RESTORE',
      onConfirm: async () => {
        const res = await api.restoreBackup(b.name);
        setBackups(res.backups);
        setMessage('Restored. The data from before is saved as a "Before restore" backup.');
        onRestored();
      },
    });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Backups</h2>
          <p className="text-xs text-slate-600">
            Saved on this device once a day and after every shift close. The newest 14 are kept.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              setBackups(await api.backupNow());
              setMessage('Backup saved.');
            })
          }
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <Archive className="h-4 w-4" />
          <span>Back up now</span>
        </button>
      </div>

      {message && (
        <p role="status" className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
          <ShieldCheck className="h-4 w-4" />
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
          {error}
        </p>
      )}

      {backups === null ? (
        <p className="text-xs text-slate-600">Loading…</p>
      ) : backups.length === 0 ? (
        <p className="text-xs text-slate-600">No backups yet. The first one is made within the hour.</p>
      ) : (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {backups.map((b) => (
            <li key={b.name} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 text-xs tabular-nums">
                <div className="font-bold text-slate-900">{formatManila(b.savedAt, true)}</div>
                <div className="text-slate-600">
                  {kind(b.name)} · {size(b.bytes)}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const res = await api.exportBackup(b.name);
                      setMessage(`Copied to ${res.path}`);
                    })
                  }
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Copy to Downloads</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => askRestore(b)}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:border-red-300 hover:bg-red-50 hover:text-red-800 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Restore</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};
