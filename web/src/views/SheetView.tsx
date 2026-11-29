import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  RefreshCw,
  Unlock,
  Users,
} from 'lucide-react';
import scriptText from '../../../apps-script/Code.gs?raw';
import { api, SheetPreview, SheetStatus } from '../api';
import { DuplicatesView } from './DuplicatesView';

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hr ago`;
  return `${Math.round(hrs / 24)} days ago`;
}

const card =
  'mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-[0_2px_8px_rgba(15,23,42,0.04)] space-y-5';
const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-200';
const primaryBtn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50';
const ghostBtn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50';

const Err: React.FC<{ msg: string }> = ({ msg }) =>
  msg ? (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800">
      {msg}
    </div>
  ) : null;

const validPin = (p: string) => /^\d{4,8}$/.test(p);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const CopyButton: React.FC<{ text: string; label: string }> = ({ text, label }) => {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  return (
    <button
      type="button"
      className={ghostBtn}
      onClick={async () => {
        setState((await copyText(text)) ? 'done' : 'failed');
        setTimeout(() => setState('idle'), 2500);
      }}
    >
      {state === 'done' ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4" />}
      {state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy. Select and copy by hand.' : label}
    </button>
  );
};

function makeToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const limit = 256 - (256 % chars.length);
  let out = '';
  while (out.length < 40) {
    for (const b of crypto.getRandomValues(new Uint8Array(64))) {
      if (b < limit && out.length < 40) out += chars[b % chars.length];
    }
  }
  return out;
}

/* ---------------- PIN screens ---------------- */

const SetPin: React.FC<{ onDone: (s: SheetStatus) => void }> = ({ onDone }) => {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validPin(pin)) return setError('Use 4 to 8 digits.');
    if (pin !== again) return setError('The two PINs do not match.');
    try {
      onDone(await api.sheetSetPin(pin));
    } catch (err: any) {
      setError(err.message);
    }
  };
  return (
    <form onSubmit={submit} className={card}>
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">Set a PIN for the sheet screen</h2>
        <p className="mt-0.5 text-sm text-slate-600">
          The sheet link and your shop data are behind this PIN. Pick 4 to 8 digits that only the owner and
          trusted staff know.
        </p>
      </div>
      <div>
        <label htmlFor="new-pin" className="block text-sm font-bold text-slate-800">PIN (4-8 digits)</label>
        <input id="new-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8}
          value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className={inputCls} />
      </div>
      <div>
        <label htmlFor="new-pin2" className="block text-sm font-bold text-slate-800">Enter the PIN again</label>
        <input id="new-pin2" type="password" inputMode="numeric" autoComplete="off" maxLength={8}
          value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))} className={inputCls} />
      </div>
      <Err msg={error} />
      <button type="submit" className={`${primaryBtn} w-full`}>Save PIN</button>
    </form>
  );
};

const Unlock_: React.FC<{ onDone: (s: SheetStatus) => void }> = ({ onDone }) => {
  const [pin, setPin] = useState('');
  const [forgot, setForgot] = useState(false);
  const [token, setToken] = useState('');
  const [newPin, setNewPin] = useState('');
  const [error, setError] = useState('');

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      onDone(await api.sheetUnlock(pin));
    } catch (err: any) {
      setPin('');
      setError(err.message || 'Wrong PIN');
    }
  };
  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validPin(newPin)) return setError('Use 4 to 8 digits for the new PIN.');
    try {
      onDone(await api.sheetResetPin(token, newPin));
    } catch (err: any) {
      setError(err.message || 'That token was not accepted.');
    }
  };

  if (forgot) {
    return (
      <form onSubmit={reset} className={card}>
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Reset the PIN</h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Type the secret token you saved when you connected the sheet (it is the SYNC_TOKEN in Apps
            Script), then choose a new PIN.
          </p>
        </div>
        <div>
          <label htmlFor="reset-token" className="block text-sm font-bold text-slate-800">Secret token</label>
          <input id="reset-token" type="password" autoComplete="off" value={token}
            onChange={(e) => setToken(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label htmlFor="reset-pin" className="block text-sm font-bold text-slate-800">New PIN (4-8 digits)</label>
          <input id="reset-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8}
            value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))} className={inputCls} />
        </div>
        <Err msg={error} />
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="submit" className={`${primaryBtn} flex-1`}>Reset PIN</button>
          <button type="button" className={ghostBtn} onClick={() => { setForgot(false); setError(''); }}>Back</button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={unlock} className={card}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
          <Lock className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">Sheet screen is locked</h2>
          <p className="text-sm text-slate-600">Enter the PIN to continue.</p>
        </div>
      </div>
      <div>
        <label htmlFor="unlock-pin" className="block text-sm font-bold text-slate-800">PIN</label>
        <input id="unlock-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} autoFocus
          value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setError(''); }}
          className={`${inputCls} text-center text-2xl tracking-[0.4em]`} />
      </div>
      <Err msg={error} />
      <button type="submit" disabled={pin.length < 4} className={`${primaryBtn} w-full`}>
        <Unlock className="h-4 w-4" /> Unlock
      </button>
      <button type="button" onClick={() => { setForgot(true); setError(''); }}
        className="min-h-11 w-full rounded-xl text-sm font-semibold text-blue-700 underline hover:bg-slate-50">
        Forgot PIN?
      </button>
    </form>
  );
};

/* ---------------- Connect wizard ---------------- */

const STEP_TITLES = [
  'Open the script editor',
  'Paste the Study Corner script',
  'Make a secret token',
  'Add the form trigger',
  'Publish the script',
  'Connect',
];

const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <strong className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-900">{children}</strong>
);

const Wizard: React.FC<{
  switching: boolean;
  onDone: (s: SheetStatus) => void;
  onCancel?: () => void;
}> = ({ switching, onDone, onCancel }) => {
  const [step, setStep] = useState(0);
  const [token, setToken] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = STEP_TITLES.length - 1;

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await api.sheetConnect(url.trim(), token.trim()));
    } catch (err: any) {
      setError(err?.message || 'Could not connect.');
    } finally {
      setBusy(false);
    }
  };

  const body: React.ReactNode[] = [
    <ol key="1" className="list-decimal space-y-2 pl-5 text-base text-slate-800">
      <li>Open the Google Sheet that your registration Form saves to.</li>
      <li>In its menu, click <Kbd>Extensions</Kbd> then <Kbd>Apps Script</Kbd>. A new tab opens with a file called <Kbd>Code.gs</Kbd>.</li>
      <li>Keep the Sheet private. Do not share it with "Anyone with the link".</li>
    </ol>,
    <div key="2" className="space-y-3">
      <ol className="list-decimal space-y-2 pl-5 text-base text-slate-800">
        <li>Press the button below to copy the Study Corner script.</li>
        <li>In Apps Script, select everything in <Kbd>Code.gs</Kbd> and delete it.</li>
        <li>Paste the script, then click the disk icon to <Kbd>Save</Kbd>.</li>
      </ol>
      <CopyButton text={scriptText} label="Copy script" />
    </div>,
    <div key="3" className="space-y-3">
      <ol className="list-decimal space-y-2 pl-5 text-base text-slate-800">
        <li>Press <Kbd>Generate token</Kbd>, then <Kbd>Copy</Kbd>.</li>
        <li>In Apps Script click the gear icon (<Kbd>Project Settings</Kbd>), scroll to <Kbd>Script Properties</Kbd>, and click <Kbd>Add script property</Kbd>.</li>
        <li>Property: <Kbd>SYNC_TOKEN</Kbd>. Value: paste the token. Click <Kbd>Save script properties</Kbd>.</li>
      </ol>
      <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <span>Keep this token secret. Anyone who has it can read and change your sheet. Never post it in chat, email, or a screenshot.</span>
      </div>
      {token ? (
        <div className="space-y-2">
          <label htmlFor="token-view" className="block text-sm font-bold text-slate-800">Your token</label>
          <input id="token-view" readOnly value={token} onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-3 font-mono text-sm text-slate-900" />
          <div className="flex flex-wrap gap-2">
            <CopyButton text={token} label="Copy" />
            <button type="button" className={ghostBtn} onClick={() => setToken(makeToken())}>Make a new one</button>
          </div>
        </div>
      ) : (
        <button type="button" className={primaryBtn} onClick={() => setToken(makeToken())}>Generate token</button>
      )}
    </div>,
    <ol key="4" className="list-decimal space-y-2 pl-5 text-base text-slate-800">
      <li>In Apps Script click the clock icon (<Kbd>Triggers</Kbd>) on the left, then <Kbd>Add Trigger</Kbd>.</li>
      <li>Function: <Kbd>onFormSubmit</Kbd>. Event source: <Kbd>From spreadsheet</Kbd>. Event type: <Kbd>On form submit</Kbd>. Click <Kbd>Save</Kbd>.</li>
      <li>Google asks you to allow access. Choose your account, click <Kbd>Advanced</Kbd>, then <Kbd>Go to project (unsafe)</Kbd>, then <Kbd>Allow</Kbd>. This is your own script, so the warning is normal.</li>
    </ol>,
    <ol key="5" className="list-decimal space-y-2 pl-5 text-base text-slate-800">
      <li>Click <Kbd>Deploy</Kbd> then <Kbd>New deployment</Kbd>. Click the gear next to "Select type" and choose <Kbd>Web app</Kbd>.</li>
      <li>Execute as: <Kbd>Me</Kbd>. Who has access: <Kbd>Anyone</Kbd>. (Anyone only means the link can be reached. Every request is still refused without your token.)</li>
      <li>Click <Kbd>Deploy</Kbd> and copy the <Kbd>Web app URL</Kbd>. It ends in <Kbd>/exec</Kbd>.</li>
    </ol>,
    <form key="6" onSubmit={connect} className="space-y-4">
      {switching && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>All the data on this device will be uploaded to this new sheet.</span>
        </div>
      )}
      <div>
        <label htmlFor="sheet-url" className="block text-sm font-bold text-slate-800">Web app URL</label>
        <input id="sheet-url" type="url" required autoComplete="off" value={url}
          onChange={(e) => setUrl(e.target.value)} placeholder="https://script.google.com/macros/s/.../exec"
          className={inputCls} />
      </div>
      <div>
        <label htmlFor="sheet-token" className="block text-sm font-bold text-slate-800">Secret token</label>
        <input id="sheet-token" type="password" required autoComplete="off" value={token}
          onChange={(e) => setToken(e.target.value)} className={inputCls} />
        <p className="mt-1 text-xs text-slate-600">Filled in from step 3. It is never shown again after you connect.</p>
      </div>
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800">
          <p>{error}</p>
          <p className="mt-1 font-normal">
            Check the token in step 3, or the deployment in step 5, then try again.
            <button type="button" className="ml-2 underline" onClick={() => setStep(2)}>Go to step 3</button>
            <button type="button" className="ml-2 underline" onClick={() => setStep(4)}>Go to step 5</button>
          </p>
        </div>
      )}
      <button type="submit" disabled={busy || !url || !token} className={`${primaryBtn} w-full`}>
        {busy ? 'Testing...' : 'Test & connect'}
      </button>
    </form>,
  ];

  return (
    <div className={card}>
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">
          {switching ? 'Connect a different sheet' : 'Connect your Google Sheet'}
        </h2>
        <p className="mt-0.5 text-sm text-slate-600">About 10 minutes. You need the Google account that owns the Sheet.</p>
      </div>

      <div>
        <div className="flex items-center justify-between text-xs font-bold text-slate-700">
          <span>Step {step + 1} of {STEP_TITLES.length}</span>
          <span>{STEP_TITLES[step]}</span>
        </div>
        <div className="mt-2 flex gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={STEP_TITLES.length}
          aria-valuenow={step + 1} aria-label={`Step ${step + 1} of ${STEP_TITLES.length}`}>
          {STEP_TITLES.map((_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i <= step ? 'bg-blue-600' : 'bg-slate-200'}`} />
          ))}
        </div>
      </div>

      <h3 className="text-lg font-bold text-slate-900">{step + 1}. {STEP_TITLES[step]}</h3>
      <div>{body[step]}</div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
        <button type="button" className={ghostBtn}
          onClick={() => (step === 0 ? onCancel?.() : setStep(step - 1))}
          disabled={step === 0 && !onCancel}>
          <ArrowLeft className="h-4 w-4" /> {step === 0 && onCancel ? 'Cancel' : 'Back'}
        </button>
        {step < last && (
          <button type="button" className={primaryBtn} onClick={() => setStep(step + 1)}
            disabled={step === 2 && !token}>
            Next <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
};

/* ---------------- Connected panel ---------------- */

const PREVIEW_TABS = ['Students', 'Visits', 'Sales', 'Expenses', 'Form Responses 1'];

const Connected: React.FC<{
  status: SheetStatus;
  onStatus: (s: SheetStatus) => void;
  onSwitch: () => void;
}> = ({ status, onStatus, onSwitch }) => {
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(PREVIEW_TABS[0]);
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    let live = true;
    setLoadingPreview(true);
    setPreview(null);
    api.sheetPreview(tab).then(
      (p) => live && (setPreview(p), setLoadingPreview(false)),
      (e) => live && (setError(e.message), setLoadingPreview(false))
    );
    return () => { live = false; };
  }, [tab]);

  const run = async (fn: () => Promise<SheetStatus>) => {
    setError('');
    try {
      onStatus(await fn());
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" /> Connected to your sheet
            </h2>
            <p className="mt-0.5 break-all text-xs text-slate-600">{status.url}</p>
          </div>
          <button type="button" className={ghostBtn} onClick={() => run(api.sheetLock)}>
            <Lock className="h-4 w-4" /> Lock
          </button>
        </div>

        <dl className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-semibold text-slate-600">Last synced</dt>
            <dd className="mt-1 text-sm font-bold text-slate-900">{timeAgo(status.lastSyncAt)}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-semibold text-slate-600">Waiting to upload</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-slate-900">{status.pendingCount}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-semibold text-slate-600">To review</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-slate-900">{status.duplicateCount}</dd>
          </div>
        </dl>

        {status.lastError && (
          <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950">
            <strong>Last sync problem:</strong> {status.lastError}
          </div>
        )}
        <Err msg={error} />

        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={syncing} className={primaryBtn}
            onClick={async () => { setSyncing(true); await run(api.syncNow); setSyncing(false); }}>
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} /> {syncing ? 'Syncing...' : 'Sync now'}
          </button>
          <button type="button" className={ghostBtn} onClick={onSwitch}>Connect a different sheet</button>
          {confirmDisconnect ? (
            <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700"
              onClick={() => { setConfirmDisconnect(false); run(api.sheetDisconnect); }}>
              Yes, disconnect
            </button>
          ) : (
            <button type="button" className={ghostBtn} onClick={() => setConfirmDisconnect(true)}>Disconnect</button>
          )}
        </div>
        {confirmDisconnect && (
          <p className="text-xs text-slate-600">
            Disconnecting stops syncing. Data on this device stays. <button type="button" className="underline" onClick={() => setConfirmDisconnect(false)}>Cancel</button>
          </p>
        )}
      </div>

      <div className={card}>
        <h2 className="text-lg font-bold text-slate-900">Sheet preview</h2>
        <div role="tablist" aria-label="Sheet tab" className="flex flex-wrap gap-1.5">
          {PREVIEW_TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={`min-h-11 rounded-lg px-3.5 py-2 text-sm font-bold ${
                tab === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}>
              {t}
            </button>
          ))}
        </div>
        {loadingPreview && <p className="text-sm text-slate-600">Loading...</p>}
        {preview && preview.rows.length === 0 && <p className="text-sm text-slate-600">This tab has no rows yet.</p>}
        {preview && preview.rows.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200" tabIndex={0} aria-label={`${tab} rows`}>
            <table className="w-full min-w-max text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-700">
                <tr>{preview.headers.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-bold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((r, i) => (
                  <tr key={i}>{r.map((c, j) => <td key={j} className="whitespace-nowrap px-3 py-2 text-slate-900">{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

/* ---------------- Section ---------------- */

export const SheetView: React.FC<{ onStatus?: (s: SheetStatus) => void }> = ({ onStatus }) => {
  const [status, setStatusRaw] = useState<SheetStatus | null>(null);
  const [error, setError] = useState('');
  const [switching, setSwitching] = useState(false);
  const [showDupes, setShowDupes] = useState(false);

  const setStatus = (s: SheetStatus) => {
    setStatusRaw(s);
    onStatus?.(s);
  };
  const refresh = () => api.sheetStatus().then(setStatus, (e) => setError(e.message));

  useEffect(() => {
    refresh();
  }, []);

  if (error) return <div className="mx-auto max-w-2xl"><Err msg={error} /></div>;
  if (!status) return <p className="text-center text-sm text-slate-600">Loading...</p>;

  if (showDupes) {
    return <DuplicatesView onBack={() => setShowDupes(false)} onChanged={refresh} />;
  }

  const dupesButton = (
    <button type="button" onClick={() => setShowDupes(true)}
      className="mx-auto flex min-h-11 w-full max-w-2xl items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
      <span className="inline-flex items-center gap-2"><Users className="h-4 w-4" /> Possible duplicates</span>
      <span className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${status.duplicateCount > 0 ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600'}`}>
        {status.duplicateCount}
      </span>
    </button>
  );

  let main: React.ReactNode;
  if (!status.hasPin) main = <SetPin onDone={setStatus} />;
  else if (!status.unlocked) main = <Unlock_ onDone={setStatus} />;
  else if (!status.configured || switching)
    main = (
      <Wizard
        switching={status.configured}
        onCancel={status.configured ? () => setSwitching(false) : undefined}
        onDone={(s) => { setSwitching(false); setStatus(s); }}
      />
    );
  else main = <Connected status={status} onStatus={setStatus} onSwitch={() => setSwitching(true)} />;

  return (
    <div className="space-y-4">
      {main}
      {dupesButton}
    </div>
  );
};
