import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { api, DuplicateAction, DuplicateItem, StudentHit } from '../api';

const FIELDS: Array<[keyof DuplicateItem['fields'], string]> = [
  ['fullName', 'Name'],
  ['mobile', 'Mobile'],
  ['email', 'Email'],
  ['school', 'School'],
  ['memberCardNo', 'Card No.'],
];

function candidateValue(c: StudentHit, key: keyof DuplicateItem['fields']): string {
  switch (key) {
    case 'fullName':
      return c.name;
    case 'mobile':
      return c.phone ?? '';
    case 'email':
      return c.email ?? '';
    case 'school':
      return c.school ?? '';
    case 'memberCardNo':
      return c.memberCardNo ?? '';
  }
}

const norm = (s: string) => s.trim().toLowerCase();

interface Props {
  onBack?: () => void;
  onChanged?: () => void;
}

export const DuplicatesView: React.FC<Props> = ({ onBack, onChanged }) => {
  const [items, setItems] = useState<DuplicateItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listDuplicates().then(setItems, (e) => setError(e.message));
  }, []);

  const resolve = async (id: string, action: DuplicateAction, studentId?: string) => {
    setBusy(true);
    setError('');
    try {
      setItems(await api.resolveDuplicate(id, action, studentId));
      onChanged?.();
    } catch (e: any) {
      setError(e?.message || 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-start gap-3">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Possible duplicates</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            These sign-ups look like students we already have. Check each one and choose what to do.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
          {error}
        </div>
      )}

      {items === null && !error && <p className="text-sm text-slate-600">Loading...</p>}

      {items?.length === 0 && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm font-semibold text-emerald-950">
          <CheckCircle2 className="h-5 w-5 text-emerald-700" />
          Nothing to review. All sign-ups are matched.
        </div>
      )}

      {items?.map((item) => (
        <section
          key={item.id}
          aria-label={`Possible duplicate: ${item.fields.fullName}`}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-[0_2px_8px_rgba(15,23,42,0.04)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900">{item.fields.fullName || 'No name'}</h3>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
              {item.source === 'form' ? 'From the Form' : 'Added on a device'}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-3.5">
              <div className="mb-2 text-xs font-bold uppercase tracking-wide text-blue-900">New entry</div>
              <dl className="space-y-1 text-sm">
                {FIELDS.map(([k, label]) => (
                  <div key={k} className="flex gap-2">
                    <dt className="w-16 shrink-0 text-slate-600">{label}</dt>
                    <dd className="min-w-0 break-words font-semibold text-slate-900">{item.fields[k] || '-'}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="space-y-3">
              {item.candidates.map((c) => (
                <div key={c.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Existing student
                    </span>
                    {c.studentNo && (
                      <span className="text-xs font-semibold tabular-nums text-slate-600">{c.studentNo}</span>
                    )}
                  </div>
                  <dl className="space-y-1 text-sm">
                    {FIELDS.map(([k, label]) => {
                      const v = candidateValue(c, k);
                      const same = v !== '' && norm(v) === norm(item.fields[k]);
                      return (
                        <div key={k} className="flex gap-2">
                          <dt className="w-16 shrink-0 text-slate-600">{label}</dt>
                          <dd
                            className={`min-w-0 break-words font-semibold ${
                              same ? 'text-emerald-800' : 'text-slate-900'
                            }`}
                          >
                            {v || '-'}
                            {same && <span className="sr-only"> (same)</span>}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => resolve(item.id, 'link', c.id)}
                    className="mt-3 min-h-11 w-full rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50"
                  >
                    Same person: link to this student
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              disabled={busy}
              onClick={() => resolve(item.id, 'new')}
              className="min-h-11 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50"
            >
              Different person: keep as new
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => resolve(item.id, 'dismiss')}
              className="min-h-11 flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50"
            >
              Dismiss
            </button>
          </div>
        </section>
      ))}
    </div>
  );
};
