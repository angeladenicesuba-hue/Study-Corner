import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Unlock,
  Users,
  Wrench,
} from 'lucide-react';
import scriptText from '../../../apps-script/Code.gs?raw';
import { api, SheetPreview, SheetStatus } from '../api';
import { DuplicatesView } from './DuplicatesView';
import { FormTriggerBadge } from './StudentsView';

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
  'mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-5';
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

function parseStartRow(raw: string): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 2) {
    return { value: null, error: 'Start row must be a whole number of 2 or higher (row 1 is headers).' };
  }
  return { value: n };
}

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
  'Setup Form, tabs & trigger',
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
  const [startRowInput, setStartRowInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = STEP_TITLES.length - 1;

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseStartRow(startRowInput);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError('');
    try {
      onDone(await api.sheetConnect(url.trim(), token.trim(), parsed.value));
    } catch (err: any) {
      setError(err?.message || 'Could not connect.');
    } finally {
      setBusy(false);
    }
  };

  const body: React.ReactNode[] = [
    <div key="1" className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-800 space-y-1">
          <div className="font-bold text-slate-900">Option A: Existing Sheet + Form</div>
          <p>
            Open the Google Sheet your registration Form already saves to. Localized or renamed Form tabs
            (such as <Kbd>Mga Tugon sa Form 1</Kbd> or <Kbd>Form Responses 1</Kbd>) are detected automatically.
          </p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-sm text-slate-800 space-y-1">
          <div className="font-bold text-blue-950">Option B: Brand-new blank Sheet</div>
          <p>
            Create a blank Google Sheet first. You can auto-create the Registration Form, all POS tabs, and the
            form trigger in Step 4 (or right inside this app).
          </p>
        </div>
      </div>
      <ol className="list-decimal space-y-2 pl-5 text-base text-slate-800">
        <li>In your Google Sheet menu, click <Kbd>Extensions</Kbd> then <Kbd>Apps Script</Kbd>. A new tab opens with <Kbd>Code.gs</Kbd>.</li>
        <li>Keep the Sheet private. Do not share it with &ldquo;Anyone with the link&rdquo;.</li>
      </ol>
    </div>,
    <div key="2" className="space-y-3">
      <ol className="list-decimal space-y-2 pl-5 text-base text-slate-800">
        <li>Press the button below to copy the Study Corner script.</li>
        <li>In Apps Script, select everything in <Kbd>Code.gs</Kbd> and delete it.</li>
        <li>Paste the script, then click the disk icon to <Kbd>Save</Kbd>.</li>
      </ol>
      <CopyButton text={scriptText} label="Copy script" />
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
        <strong className="font-bold text-slate-900">Updating an existing script?</strong> After saving the new code,
        reload the Sheet and run one item from the <Kbd>Study Corner</Kbd> menu to approve permissions, then click{' '}
        <Kbd>Deploy</Kbd> &gt; <Kbd>Manage deployments</Kbd> &gt; <Kbd>Edit</Kbd> &gt; <Kbd>Version: New version</Kbd>{' '}
        &gt; <Kbd>Deploy</Kbd>.
      </div>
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
    <div key="4" className="space-y-3">
      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-sm text-slate-800 space-y-2">
        <div className="font-bold text-blue-950">Brand-new blank Sheet (automatic setup)</div>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>Reload your Google Sheet tab so the <Kbd>Study Corner</Kbd> menu appears.</li>
          <li>Click <Kbd>Study Corner</Kbd> &gt; <Kbd>Setup New Form &amp; All Tabs</Kbd>.</li>
          <li>When Google asks for access, pick your account, click <Kbd>Advanced</Kbd>, <Kbd>Go to project (unsafe)</Kbd>, and <Kbd>Allow</Kbd>.</li>
        </ol>
        <p className="text-xs text-blue-900">
          You can skip manual trigger creation — this sets up the Google Form, all POS tabs, and the <Kbd>onFormSubmit</Kbd> trigger automatically.
        </p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-800 space-y-2">
        <div className="font-bold text-slate-900">Existing Sheet + Form</div>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li>
            Reload your Google Sheet and click <Kbd>Study Corner</Kbd> &gt; <Kbd>Setup Tabs &amp; Trigger (Keep Existing Form)</Kbd>,{' '}
            <em>or</em> in Apps Script click the clock icon (<Kbd>Triggers</Kbd>) &gt; <Kbd>Add Trigger</Kbd> &gt;{' '}
            <Kbd>onFormSubmit</Kbd> &gt; <Kbd>From spreadsheet</Kbd> &gt; <Kbd>On form submit</Kbd> &gt; <Kbd>Save</Kbd>.
          </li>
          <li>Allow permissions when prompted (this is your own script, so the warning is normal).</li>
        </ol>
      </div>
    </div>,
    <div key="5" className="space-y-3">
      <ol className="list-decimal space-y-2 pl-5 text-base text-slate-800">
        <li>Click <Kbd>Deploy</Kbd> then <Kbd>New deployment</Kbd>. Click the gear next to &ldquo;Select type&rdquo; and choose <Kbd>Web app</Kbd>.</li>
        <li>Execute as: <Kbd>Me</Kbd>. Who has access: <Kbd>Anyone</Kbd>. (Anyone only means the link can be reached. Every request is still refused without your token.)</li>
        <li>Click <Kbd>Deploy</Kbd> and copy the <Kbd>Web app URL</Kbd>. It ends in <Kbd>/exec</Kbd>.</li>
      </ol>
      <p className="text-xs text-slate-600">
        Already have a Web app URL and just updated <Kbd>Code.gs</Kbd>? Use <Kbd>Deploy</Kbd> &gt; <Kbd>Manage deployments</Kbd>{' '}
        &gt; <Kbd>Edit</Kbd> &gt; <Kbd>Version: New version</Kbd> &gt; <Kbd>Deploy</Kbd> so the URL stays the same.
      </p>
    </div>,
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
      <div>
        <label htmlFor="sheet-start-row" className="block text-sm font-bold text-slate-800">
          Start importing from row <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <input
          id="sheet-start-row"
          type="number"
          min={2}
          step={1}
          inputMode="numeric"
          value={startRowInput}
          onChange={(e) => setStartRowInput(e.target.value)}
          placeholder="e.g. 603"
          className={inputCls}
        />
        <p className="mt-1 text-xs text-slate-600">
          Row 1 is headers. Enter 603 to skip older responses and start at row 603.
        </p>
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

const BASE_PREVIEW_TABS = ['Students', 'Visits', 'Sales', 'Expenses'];

const Connected: React.FC<{
  status: SheetStatus;
  onStatus: (s: SheetStatus) => void;
  onSwitch: () => void;
}> = ({ status, onStatus, onSwitch }) => {
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<string>('__FORM__');
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewTick, setPreviewTick] = useState(0);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  // Registration Form & Sync Settings controls
  const [startRowInput, setStartRowInput] = useState(() => String(status.formStartRow ?? 2));
  const [formTabOverride, setFormTabOverride] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingUpForm, setSettingUpForm] = useState<'create' | 'tabs' | null>(null);
  const [confirmCreateForm, setConfirmCreateForm] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [settingsSuccess, setSettingsSuccess] = useState('');

  useEffect(() => {
    setStartRowInput(String(status.formStartRow ?? 2));
  }, [status.formStartRow]);

  const previewTabs = useMemo(() => {
    const list: Array<{ id: string; label: string }> = [
      {
        id: '__FORM__',
        label: status.formTab ? `Form (${status.formTab})` : 'Registration Form',
      },
      ...BASE_PREVIEW_TABS.map((t) => ({ id: t, label: t })),
    ];
    const seen = new Set<string>(BASE_PREVIEW_TABS);
    if (status.formTab) seen.add(status.formTab);
    for (const t of status.tabs ?? []) {
      if (t && !seen.has(t)) {
        seen.add(t);
        list.push({ id: t, label: t });
      }
    }
    return list;
  }, [status.formTab, status.tabs]);

  useEffect(() => {
    if (!previewTabs.some((t) => t.id === tab)) {
      setTab(previewTabs[0]?.id ?? 'Students');
    }
  }, [previewTabs, tab]);

  useEffect(() => {
    let live = true;
    setPreviewError('');
    setLoadingPreview(true);
    setPreview(null);
    api.sheetPreview(tab).then(
      (p) => live && (setPreview(p), setLoadingPreview(false)),
      (e) => live && (setPreviewError(e.message), setLoadingPreview(false))
    );
    return () => { live = false; };
  }, [tab, previewTick]);

  const run = async (fn: () => Promise<SheetStatus>) => {
    setError('');
    try {
      const next = await fn();
      onStatus(next);
      setPreviewTick((t) => t + 1);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseStartRow(startRowInput);
    if (parsed.error) {
      setSettingsError(parsed.error);
      return;
    }
    const targetRow = parsed.value ?? 2;
    setSavingSettings(true);
    setSettingsError('');
    setSettingsSuccess('');
    try {
      const next = await api.sheetConfigure(targetRow, formTabOverride);
      onStatus(next);
      setPreviewTick((t) => t + 1);
      setSettingsSuccess(`Sync settings saved (importing from row ${next.formStartRow}).`);
    } catch (err: any) {
      setSettingsError(err?.message || 'Could not update sheet settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const runSetupForm = async (createForm: boolean, forceNew = false) => {
    const parsed = parseStartRow(startRowInput);
    if (!createForm && parsed.error) {
      setSettingsError(parsed.error);
      return;
    }
    setSettingUpForm(createForm ? 'create' : 'tabs');
    setConfirmCreateForm(false);
    setSettingsError('');
    setSettingsSuccess('');
    try {
      const next = await api.sheetSetupForm(
        createForm,
        createForm ? null : parsed.value,
        null,
        forceNew
      );
      onStatus(next);
      setPreviewTick((t) => t + 1);
      setSettingsSuccess(
        createForm
          ? 'Registration Form, tabs, and onFormSubmit trigger set up.'
          : 'Tabs and onFormSubmit trigger verified.'
      );
    } catch (err: any) {
      setSettingsError(err?.message || 'Could not set up Registration Form & tabs.');
    } finally {
      setSettingUpForm(null);
    }
  };

  const busy = syncing || savingSettings || settingUpForm !== null;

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
          <button type="button" disabled={busy} className={primaryBtn}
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

      {/* Registration Form & Sync Settings Card */}
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <FileText className="h-5 w-5 text-blue-600" />
              <span>Registration Form &amp; Sync Settings</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Manage which Form tab is imported, the starting row cutover, or auto-create a new Form.
            </p>
          </div>
          <FormTriggerBadge hasFormTrigger={status.hasFormTrigger} />
        </div>

        <dl className="grid gap-3 sm:grid-cols-3 text-center">
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-semibold text-slate-600">Detected Form Tab</dt>
            <dd className="mt-1 truncate text-sm font-bold text-slate-900" title={status.formTab || 'Not detected yet'}>
              {status.formTab || 'Not detected yet'}
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-semibold text-slate-600">Start Row Cutover</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-slate-900">
              Row {status.formStartRow ?? 2}
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <dt className="text-xs font-semibold text-slate-600">Current Cursor</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-slate-900">
              Row {status.formRowSeen ?? 1}
            </dd>
          </div>
        </dl>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
          <div className="text-xs font-bold text-slate-800">Registration Form Link</div>
          {status.formUrl ? (
            <div className="space-y-2.5">
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 break-all">
                {status.formUrl}
              </div>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={status.formUrl} label="Copy Form Link" />
                <a
                  href={status.formUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={primaryBtn}
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open Form</span>
                </a>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-600">
              No Google Form link is attached yet. Click <strong className="font-bold">Create New Registration Form &amp; Tabs</strong> below to create and link one automatically.
            </p>
          )}
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4 border-t border-slate-100 pt-4">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="cfg-start-row" className="block text-sm font-bold text-slate-800">
                Start importing from row
              </label>
              <input
                id="cfg-start-row"
                type="number"
                min={2}
                step={1}
                inputMode="numeric"
                value={startRowInput}
                onChange={(e) => setStartRowInput(e.target.value)}
                placeholder="e.g. 603"
                className={inputCls}
              />
              <p className="mt-1 text-xs text-slate-600">
                Row 1 is headers. Enter e.g. 603 to skip older responses and start at row 603.
              </p>
            </div>

            <div>
              <label htmlFor="cfg-form-tab" className="block text-sm font-bold text-slate-800">
                Form tab override
              </label>
              <select
                id="cfg-form-tab"
                value={formTabOverride}
                onChange={(e) => setFormTabOverride(e.target.value)}
                className={`${inputCls} bg-white`}
              >
                <option value="">
                  Auto-detect{status.formTab ? ` (${status.formTab})` : ''}
                </option>
                {Array.from(new Set(status.tabs ?? [])).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-600">
                Leave on Auto-detect for localized tabs like &ldquo;Mga Tugon sa Form 1&rdquo;.
              </p>
            </div>
          </div>

          <Err msg={settingsError} />
          {settingsSuccess && (
            <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-950">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              <span>{settingsSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={primaryBtn}>
              <SlidersHorizontal className="h-4 w-4" />
              <span>{savingSettings ? 'Saving...' : 'Save & Sync'}</span>
            </button>
          </div>
        </form>

        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {confirmCreateForm ? (
              <div className="w-full rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-amber-950">
                  A Registration Form is already linked ({status.formTab || 'current sheet'}). Create a brand-new Registration Form and switch to it?
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runSetupForm(true, true)}
                    className={primaryBtn}
                  >
                    <Plus className="h-4 w-4" />
                    <span>{settingUpForm === 'create' ? 'Creating Form...' : 'Yes, create new Form'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmCreateForm(false)}
                    className={ghostBtn}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (status.formUrl) {
                    setConfirmCreateForm(true);
                  } else {
                    runSetupForm(true);
                  }
                }}
                className={ghostBtn}
              >
                <Plus className="h-4 w-4" />
                <span>
                  {settingUpForm === 'create' ? 'Creating Form...' : 'Create New Registration Form & Tabs'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => runSetupForm(false)}
              className={ghostBtn}
            >
              <Wrench className="h-4 w-4" />
              <span>{settingUpForm === 'tabs' ? 'Setting up...' : 'Setup Tabs & Trigger'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sheet Preview Card */}
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-slate-900">Sheet preview</h2>
          {preview?.resolvedTab && (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              Tab: {preview.resolvedTab}
            </span>
          )}
        </div>
        <div role="tablist" aria-label="Sheet tab" className="flex flex-wrap gap-1.5">
          {previewTabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`min-h-11 rounded-lg px-3.5 py-2 text-sm font-bold ${
                tab === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}>
              {t.label}
            </button>
          ))}
        </div>
        <Err msg={previewError} />
        {loadingPreview && <p className="text-sm text-slate-600">Loading...</p>}
        {preview && preview.rows.length === 0 && <p className="text-sm text-slate-600">This tab has no rows yet.</p>}
        {preview && preview.rows.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200" tabIndex={0} aria-label={`${preview.resolvedTab || tab} rows`}>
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
