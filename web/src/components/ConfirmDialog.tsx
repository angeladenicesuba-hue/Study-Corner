import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

export interface ConfirmRequest {
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  /** When set, staff must type this word before the button unlocks. */
  typeToConfirm?: string;
  onConfirm: () => Promise<unknown> | unknown;
}

interface ConfirmDialogProps {
  request: ConfirmRequest | null;
  onClose: () => void;
}

/** Asks before something that cannot be undone. Shows the error and stays open if it fails. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ request, onClose }) => {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Callers pass onClose inline; reading it through a ref keeps a re-render from resetting the dialog.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    setTyped('');
    setError('');
    setBusy(false);
    if (!request) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request]);

  if (!request) return null;
  const word = request.typeToConfirm;
  const unlocked = !word || typed.trim().toUpperCase() === word.toUpperCase();

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await request.onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/40 p-4 sm:items-center"
      onClick={onClose}
      role="presentation"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-[0_8px_30px_rgba(45,22,6,0.18)]"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 rounded-full bg-red-100 p-2 text-red-700">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="confirm-title" className="font-display text-lg font-semibold text-slate-900">
              {request.title}
            </h2>
            <div id="confirm-message" className="mt-1 text-sm text-slate-700">
              {request.message}
            </div>
          </div>
        </div>

        {word && (
          <label className="mt-4 block text-xs font-semibold text-slate-700">
            Type <span className="font-mono font-bold text-slate-900">{word}</span> to confirm
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </label>
        )}

        {error && (
          <p role="alert" className="mt-3 text-xs font-semibold text-red-700">
            {error}
          </p>
        )}

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            className="rounded-2xl border border-slate-300 bg-white py-3 text-sm font-bold text-slate-800 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!unlocked || busy}
            onClick={confirm}
            className="rounded-2xl bg-red-600 py-3 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-40"
          >
            {busy ? 'Working…' : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
