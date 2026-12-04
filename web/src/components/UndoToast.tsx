import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { onUndoOffer, UndoOffer } from '../intent';

export const UNDO_MS = 8000;

/** "Deleted Ben · Undo" for 8 seconds after a delete; a newer offer replaces the old one. */
export const UndoToast: React.FC = () => {
  const [offer, setOffer] = useState<(UndoOffer & { at: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => onUndoOffer((o) => { setOffer({ ...o, at: Date.now() }); setError(''); }), []);

  useEffect(() => {
    if (!offer) return;
    const t = setTimeout(() => setOffer(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [offer]);

  if (!offer) return null;
  return (
    <div
      role="status"
      className="sc-toast fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[60] flex justify-center px-3 lg:bottom-6"
    >
      <div className="flex w-full max-w-md items-center gap-3 rounded-2xl bg-slate-900 py-2 pl-4 pr-2 text-sm text-white shadow-[0_8px_24px_rgba(45,22,6,0.35)]">
        <span className="min-w-0 flex-1 break-words">{error || offer.message}</span>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await offer.undo();
              setOffer(null);
            } catch (e: any) {
              setError(e?.message || 'Could not undo.');
            } finally {
              setBusy(false);
            }
          }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#FBF3EC] px-3.5 py-2 font-bold text-[#8B3A00] disabled:opacity-60"
        >
          <RotateCcw className="h-4 w-4" /> {busy ? 'Undoing...' : 'Undo'}
        </button>
        <span className="sc-toast-timer" style={{ animationDuration: `${UNDO_MS}ms` }} aria-hidden />
      </div>
    </div>
  );
};
