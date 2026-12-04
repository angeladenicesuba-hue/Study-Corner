import React, { useEffect, useState } from 'react';
import {
  QrCode,
  Upload,
  Save,
  Plus,
  Smartphone,
  Utensils,
  CheckCircle2,
  MonitorSmartphone,
  Sun,
  Moon,
  HelpCircle,
  RefreshCw,
  Download,
  Sheet,
  Trash2,
  ImagePlus,
} from 'lucide-react';
import { AppSettings, Product } from '@shared/types';
import { DEFAULT_WEEKLY_HOURS } from '@shared/billing';
import { api, SheetStatus } from '../api';
import { BackupsCard } from '../components/BackupsCard';
import { ConfirmDialog, ConfirmRequest } from '../components/ConfirmDialog';
import { SheetView } from './SheetView';
import { ProductThumb } from './FoodPosView';
import { toProductThumbnail } from '../imageResize';
import { RoomRatesCard } from './RoomView';
import { checkForAppUpdate, CURRENT_APP_BUILD, UpdateCheckResult } from '../updater';
import {
  loadUiPreferences,
  saveUiPreferences,
  ThemeMode,
  UI_SCALE_OPTIONS,
  UiPreferences,
  UiScale,
} from '../uiPrefs';

interface SettingsViewProps {
  settings: AppSettings;
  products: Product[];
  onRefresh: () => void;
  onOpenDeviceStudio?: () => void;
  onOpenTutorial?: () => void;
  initialTab?: 'sheet';
  onSheetStatus?: (s: SheetStatus) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  iced_coffee: 'Coffee',
  non_coffee: 'Non-Coffee',
  lunch_dinner: 'Meals',
  retail: 'Retail',
  other: 'Other',
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOUR_OPTIONS = Array.from({ length: 25 }, (_, h) => h);
const formatHour = (h: number) => {
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${h % 24 < 12 ? 'AM' : 'PM'}`;
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  products,
  onRefresh,
  onOpenDeviceStudio,
  onOpenTutorial,
  initialTab,
  onSheetStatus,
}) => {
  const [tab, setTab] = useState<'menu_rates' | 'payments_display' | 'sync' | 'sheet'>(initialTab ?? 'menu_rates');
  const [uiPrefs, setUiPrefs] = useState<UiPreferences>(() => loadUiPreferences());
  const [formSettings, setFormSettings] = useState<AppSettings>(settings);
  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState<Product['category']>('iced_coffee');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [banner, setBanner] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);

  useEffect(() => {
    setFormSettings(settings);
  }, [settings]);

  const handleQrFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const updated = await api.uploadQrPh(reader.result);
        setFormSettings(updated);
        setBanner('QR Ph image updated across all checkouts.');
        onRefresh();
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveRates = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await api.saveSettings({
      ...formSettings,
      roomRates: settings.roomRates,
      shortStayRules: [...formSettings.shortStayRules].sort((a, b) => a.upToMinutes - b.upToMinutes),
    });
    setFormSettings(updated);
    setBanner('Rates and membership pricing saved.');
    onRefresh();
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProdName.trim() || !newProdPrice) return;
    await api.saveProduct({
      name: newProdName.trim(),
      category: newProdCategory,
      price: Number(newProdPrice),
      active: 1,
    });
    setNewProdName('');
    setNewProdPrice('');
    setBanner('Menu item added.');
    onRefresh();
  };

  const handleToggleProduct = async (p: Product) => {
    await api.saveProduct({
      id: p.id,
      name: p.name,
      category: p.category,
      price: p.price,
      active: p.active ? 0 : 1,
    });
    onRefresh();
  };

  const handleProductPicture = async (p: Product, file: File | undefined) => {
    if (!file) return;
    try {
      const imageUrl = await toProductThumbnail(file);
      await api.saveProduct({ id: p.id, name: p.name, category: p.category, price: p.price, active: p.active, imageUrl });
      setBanner(`Picture saved for ${p.name}.`);
      onRefresh();
    } catch (err) {
      setBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearPicture = async (p: Product) => {
    await api.saveProduct({ id: p.id, name: p.name, category: p.category, price: p.price, active: p.active, imageUrl: '' });
    onRefresh();
  };

  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const handleRemoveProduct = (p: Product) =>
    setConfirm({
      title: `Remove ${p.name}?`,
      message: 'It leaves the menu on every device. Past receipts keep it.',
      confirmLabel: 'Remove item',
      onConfirm: async () => {
        await api.removeProduct(p.id);
        setBanner(`${p.name} removed from the menu.`);
        onRefresh();
      },
    });

  const handleUpdateProductPrice = async (p: Product, newPrice: number) => {
    if (isNaN(newPrice) || newPrice < 0) return;
    await api.saveProduct({
      id: p.id,
      name: p.name,
      category: p.category,
      price: newPrice,
      active: p.active,
    });
    onRefresh();
  };

  const handleThemeChange = (theme: ThemeMode) => {
    const next = saveUiPreferences({ ...uiPrefs, theme });
    setUiPrefs(next);
    setBanner(`Switched to ${theme === 'dark' ? 'Dark' : 'Light'} Mode.`);
  };

  const handleScaleChange = (scale: UiScale) => {
    const next = saveUiPreferences({ ...uiPrefs, scale });
    setUiPrefs(next);
    const label = UI_SCALE_OPTIONS.find((o) => o.id === scale)?.percent || '100%';
    setBanner(`UI & font size set to ${label}.`);
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation Tabs (Consolidated to 3) */}
      <div className="flex justify-center">
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => {
              setTab('menu_rates');
              setBanner('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
              tab === 'menu_rates' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Utensils className="h-3.5 w-3.5" />
            <span>Menu & Rates</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('payments_display');
              setBanner('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
              tab === 'payments_display' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>QR & Display</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('sheet');
              setBanner('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
              tab === 'sheet' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Sheet className="h-3.5 w-3.5" />
            <span>Sheet</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('sync');
              setBanner('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
              tab === 'sync' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span>Backups & App</span>
          </button>
        </div>
      </div>

      {banner && (
        <div className="mx-auto max-w-2xl flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-950">
          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          <span>{banner}</span>
        </div>
      )}

      {tab === 'sheet' && <SheetView onStatus={onSheetStatus} />}

      {/* Tab: QR & Display */}
      {tab === 'payments_display' && (
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-6">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Appearance & Readability</h2>
            <p className="text-xs text-slate-600">
              Choose Light or Dark Mode and adjust the UI & font size for your screen. Saved on this device.
            </p>
          </div>

          {/* Theme Mode */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Color Theme</div>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleThemeChange('light')}
                className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition ${
                  uiPrefs.theme === 'light'
                    ? 'border-blue-600 bg-blue-50 text-blue-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Sun className="h-4 w-4" />
                <span>Light Mode</span>
              </button>
              <button
                type="button"
                onClick={() => handleThemeChange('dark')}
                className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition ${
                  uiPrefs.theme === 'dark'
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Moon className="h-4 w-4" />
                <span>Dark Mode</span>
              </button>
            </div>
          </div>

          {/* UI & Font Scale */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">UI & Font Size</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {UI_SCALE_OPTIONS.map((opt) => {
                const active = uiPrefs.scale === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleScaleChange(opt.id)}
                    className={`rounded-xl border px-3 py-3 text-center transition ${
                      active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-sm font-bold">{opt.label}</div>
                    <div className={`text-xs ${active ? 'text-blue-100' : 'text-slate-500'}`}>{opt.percent}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tutorial Guide Replay */}
          {onOpenTutorial && (
            <div className="border-t border-slate-200 pt-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-900">Opening Tutorial Guide</div>
                <p className="text-xs text-slate-600">
                  Review the quick step-by-step instructions for Time In, Food POS, Plans, and Ledger.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenTutorial}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
              >
                <HelpCircle className="h-4 w-4 text-blue-600" />
                <span>Open Tutorial Guide</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 1: Food & Drinks Menu Editor */}
      {tab === 'menu_rates' && (
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Food & Drinks Menu</h2>
            <p className="text-xs text-slate-600">
              Add items, update prices inline, or hide unavailable items from the POS.
            </p>
          </div>

          <form onSubmit={handleAddProduct} className="flex flex-wrap items-end gap-2.5 border-b border-slate-100 pb-5">
            <div className="flex-1 min-w-[160px]">
              <label htmlFor="new-prod-name" className="block text-xs font-semibold text-slate-700">
                Item Name
              </label>
              <input
                id="new-prod-name"
                type="text"
                value={newProdName}
                onChange={(e) => setNewProdName(e.target.value)}
                placeholder="e.g. Pork Sisig w/ Egg"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="new-prod-cat" className="block text-xs font-semibold text-slate-700">
                Category
              </label>
              <select
                id="new-prod-cat"
                value={newProdCategory}
                onChange={(e) => setNewProdCategory(e.target.value as Product['category'])}
                className="mt-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option value="iced_coffee">Coffee</option>
                <option value="non_coffee">Non-Coffee</option>
                <option value="lunch_dinner">Meals</option>
                <option value="retail">Retail</option>
              </select>
            </div>
            <div>
              <label htmlFor="new-prod-price" className="block text-xs font-semibold text-slate-700">
                Price (₱)
              </label>
              <input
                id="new-prod-price"
                type="number"
                value={newProdPrice}
                onChange={(e) => setNewProdPrice(e.target.value)}
                placeholder="95"
                className="mt-1 w-24 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900 tabular-nums"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" /> Add Item
            </button>
          </form>

          <div className="divide-y divide-slate-100">
            {products.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className={`flex min-w-0 items-center gap-2.5 ${p.active ? '' : 'opacity-60'}`}>
                  <label className="group relative cursor-pointer" title="Change picture">
                    <ProductThumb product={p} size="sm" />
                    <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-slate-900/50 text-white opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                      <ImagePlus className="h-4 w-4" />
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      aria-label={`Picture for ${p.name}`}
                      onChange={(e) => {
                        handleProductPicture(p, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <div className="min-w-0">
                    <div className="break-words text-sm font-bold leading-snug text-slate-900">{p.name}</div>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {CATEGORY_LABELS[p.category] || p.category}
                      </span>
                      {p.imageUrl && (
                        <button
                          type="button"
                          onClick={() => handleClearPicture(p)}
                          className="text-[11px] font-semibold text-slate-600 hover:underline"
                        >
                          Remove picture
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 tabular-nums">
                  <label className="sr-only" htmlFor={`price-${p.id}`}>
                    Price for {p.name}
                  </label>
                  <input
                    id={`price-${p.id}`}
                    type="number"
                    defaultValue={p.price}
                    onBlur={(e) => handleUpdateProductPrice(p, Number(e.target.value))}
                    className="w-20 rounded-lg border border-slate-300 px-2.5 py-1 text-right font-bold text-slate-900"
                    title="Edit price (₱)"
                  />
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(p.active)}
                    onClick={() => handleToggleProduct(p)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                      p.active
                        ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                        : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                    }`}
                    title={p.active ? 'Tap to mark unavailable' : 'Tap to make available'}
                  >
                    {p.active ? 'Available' : 'Unavailable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveProduct(p)}
                    aria-label={`Remove ${p.name}`}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 2: Rates & Membership Pricing */}
      {tab === 'menu_rates' && (
        <form
          onSubmit={handleSaveRates}
          className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-6"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Rates & Membership Pricing</h2>
              <p className="text-xs text-slate-600">
                Adjust business hours, short stays, hourly tiers, study plans, and lifetime card fee.
              </p>
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Save className="h-4 w-4" /> Save Changes
            </button>
          </div>

          <div className="grid gap-6 md:grid-cols-2 tabular-nums">
            {/* Hourly Tiers */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Daily Hourly Tiers (₱)</h3>
              <div className="grid grid-cols-3 gap-2 text-xs font-semibold text-slate-600">
                <span>Tier</span>
                <span>Walk-In</span>
                <span className="text-amber-900">Member</span>
              </div>
              {formSettings.tiers.map((tier, idx) => (
                <div key={idx} className="grid grid-cols-3 items-center gap-2 text-xs">
                  <span className="font-bold text-slate-800">{tier.label}</span>
                  <input
                    type="number"
                    aria-label={`${tier.label} Walk-In rate`}
                    value={tier.nonMember}
                    onChange={(e) => {
                      const next = [...formSettings.tiers];
                      next[idx] = { ...tier, nonMember: Number(e.target.value) || 0 };
                      setFormSettings({ ...formSettings, tiers: next });
                    }}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900"
                  />
                  <input
                    type="number"
                    aria-label={`${tier.label} Member rate`}
                    value={tier.member}
                    onChange={(e) => {
                      const next = [...formSettings.tiers];
                      next[idx] = { ...tier, member: Number(e.target.value) || 0 };
                      setFormSettings({ ...formSettings, tiers: next });
                    }}
                    className="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-2.5 py-1.5 font-bold text-amber-950"
                  />
                </div>
              ))}
            </div>

            {/* Study Plans & Lifetime Card */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Study Plans (₱)</h3>
              <div className="grid grid-cols-3 gap-2 text-xs font-semibold text-slate-600">
                <span>Package</span>
                <span>Walk-In</span>
                <span className="text-amber-900">Member</span>
              </div>
              {formSettings.plans.map((plan, idx) => (
                <div key={plan.type} className="grid grid-cols-3 items-center gap-2 text-xs">
                  <span className="font-bold text-slate-800">{plan.label}</span>
                  <input
                    type="number"
                    aria-label={`${plan.label} Walk-In rate`}
                    value={plan.nonMember}
                    onChange={(e) => {
                      const next = [...formSettings.plans];
                      next[idx] = { ...plan, nonMember: Number(e.target.value) || 0 };
                      setFormSettings({ ...formSettings, plans: next });
                    }}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900"
                  />
                  <input
                    type="number"
                    aria-label={`${plan.label} Member rate`}
                    value={plan.member}
                    onChange={(e) => {
                      const next = [...formSettings.plans];
                      next[idx] = { ...plan, member: Number(e.target.value) || 0 };
                      setFormSettings({ ...formSettings, plans: next });
                    }}
                    className="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-2.5 py-1.5 font-bold text-amber-950"
                  />
                </div>
              ))}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <label htmlFor="lifetime-card-fee" className="font-bold text-slate-800">
                  Lifetime Membership Card Fee (₱)
                </label>
                <input
                  id="lifetime-card-fee"
                  type="number"
                  value={formSettings.membershipCardPrice}
                  onChange={(e) =>
                    setFormSettings({
                      ...formSettings,
                      membershipCardPrice: Number(e.target.value) || 0,
                    })
                  }
                  className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900"
                />
              </div>
            </div>
          </div>

          <div className="grid gap-6 md:grid-cols-2 tabular-nums border-t border-slate-100 pt-6">
            {/* Business Hours */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Business Hours</h3>
              <div className="grid grid-cols-3 gap-2 text-xs font-semibold text-slate-600">
                <span>Day</span>
                <span>Opens</span>
                <span>Closes</span>
              </div>
              {DAY_NAMES.map((day, idx) => {
                const hours = formSettings.weeklyHours?.[idx] ?? DEFAULT_WEEKLY_HOURS[idx];
                const setHours = (patch: Partial<{ open: number; close: number }>) => {
                  const next = DAY_NAMES.map((_, i) => formSettings.weeklyHours?.[i] ?? DEFAULT_WEEKLY_HOURS[i]);
                  next[idx] = { ...hours, ...patch };
                  setFormSettings({ ...formSettings, weeklyHours: next });
                };
                return (
                  <div key={day} className="grid grid-cols-3 items-center gap-2 text-xs">
                    <span className="font-bold text-slate-800">{day}</span>
                    <select
                      aria-label={`${day} opening time`}
                      value={hours.open}
                      onChange={(e) => setHours({ open: Number(e.target.value) })}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-bold text-slate-900"
                    >
                      {HOUR_OPTIONS.filter((h) => h < 24).map((h) => (
                        <option key={h} value={h}>{formatHour(h)}</option>
                      ))}
                    </select>
                    <select
                      aria-label={`${day} closing time`}
                      value={hours.close}
                      onChange={(e) => setHours({ close: Number(e.target.value) })}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-bold text-slate-900"
                    >
                      {HOUR_OPTIONS.filter((h) => h > hours.open).map((h) => (
                        <option key={h} value={h}>{formatHour(h)}</option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            {/* Short-stay Rules */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Short Stays (₱)</h3>
              <p className="text-xs text-slate-600">
                Flat price when a stay is up to the given minutes. Longer stays use the hourly tiers.
              </p>
              <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 text-xs font-semibold text-slate-600">
                <span>Up to (min)</span>
                <span>Walk-In</span>
                <span className="text-amber-900">Member</span>
                <span className="w-8" />
              </div>
              {(formSettings.shortStayRules ?? []).map((rule, idx) => {
                const setRule = (patch: Partial<typeof rule>) => {
                  const next = [...formSettings.shortStayRules];
                  next[idx] = { ...rule, ...patch };
                  setFormSettings({ ...formSettings, shortStayRules: next });
                };
                return (
                  <div key={idx} className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2 text-xs">
                    <input
                      type="number"
                      min={1}
                      aria-label={`Short stay ${idx + 1} up to minutes`}
                      value={rule.upToMinutes}
                      onChange={(e) => setRule({ upToMinutes: Number(e.target.value) || 0 })}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900"
                    />
                    <input
                      type="number"
                      min={0}
                      aria-label={`Short stay ${idx + 1} Walk-In rate`}
                      value={rule.nonMember}
                      onChange={(e) => setRule({ nonMember: Number(e.target.value) || 0 })}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900"
                    />
                    <input
                      type="number"
                      min={0}
                      aria-label={`Short stay ${idx + 1} Member rate`}
                      value={rule.member}
                      onChange={(e) => setRule({ member: Number(e.target.value) || 0 })}
                      className="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-2.5 py-1.5 font-bold text-amber-950"
                    />
                    <button
                      type="button"
                      aria-label={`Remove short stay ${idx + 1}`}
                      onClick={() =>
                        setFormSettings({
                          ...formSettings,
                          shortStayRules: formSettings.shortStayRules.filter((_, i) => i !== idx),
                        })
                      }
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  const rules = formSettings.shortStayRules ?? [];
                  const last = rules[rules.length - 1];
                  setFormSettings({
                    ...formSettings,
                    shortStayRules: [
                      ...rules,
                      { upToMinutes: (last?.upToMinutes ?? 0) + 15, nonMember: last?.nonMember ?? 0, member: last?.member ?? 0 },
                    ],
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Short Stay
              </button>
            </div>
          </div>
        </form>
      )}

      {tab === 'menu_rates' && <RoomRatesCard key={JSON.stringify(settings.roomRates)} settings={settings} onSaved={onRefresh} />}

      {/* Tab 3: QR Ph Image Uploader */}
      {tab === 'payments_display' && (
        <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Payment QR Ph Code</h2>
            <p className="text-xs text-slate-600">
              Displayed during checkout when customers pay via GCash, Maya, or banking apps.
            </p>
          </div>

          <div className="flex flex-col items-center gap-4 py-2">
            <img
              src={formSettings.qrPhImageUrl}
              alt="Current QR Ph"
              className="h-52 w-52 rounded-xl border border-slate-200 bg-slate-50 object-contain p-2"
            />
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.2)] hover:bg-blue-700">
              <Upload className="h-4 w-4" />
              <span>Upload New QR Image (PNG / JPG)</span>
              <input type="file" accept="image/*" onChange={handleQrFileChange} className="hidden" />
            </label>
          </div>
        </div>
      )}

      {/* Tab 4: App info & updates */}
      {tab === 'sync' && (
        <div className="mx-auto max-w-2xl space-y-5">
          <BackupsCard onRestored={onRefresh} />
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_8px_rgba(45,22,6,0.04)] space-y-5">
            <div>
              <h2 className="text-lg font-bold text-slate-900">App Version & Device Tools</h2>
              <p className="text-xs text-slate-600">
                Manage app updates.
              </p>
            </div>

            <div className="border-t border-slate-100 pt-4 space-y-3 text-xs tabular-nums">
              {/* App Version & In-App APK Updater */}
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-slate-700">
                    App Version:{' '}
                    <strong className="text-slate-900">
                      v{CURRENT_APP_BUILD.version}
                      {CURRENT_APP_BUILD.buildNumber > 0
                        ? ` (Build #${CURRENT_APP_BUILD.buildNumber})`
                        : ` (${CURRENT_APP_BUILD.commit})`}
                    </strong>
                  </div>
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={async () => {
                      setCheckingUpdate(true);
                      const res = await checkForAppUpdate();
                      setUpdateResult(res);
                      setCheckingUpdate(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                    <span>{checkingUpdate ? 'Checking...' : 'Check for Update'}</span>
                  </button>
                </div>

                {updateResult && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    {updateResult.error ? (
                      <span className="text-slate-600">
                        Could not check for updates ({updateResult.error}).
                      </span>
                    ) : updateResult.hasUpdate && updateResult.remote ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          Update ready: Build #{updateResult.remote.buildNumber}
                        </span>
                        <a
                          href={updateResult.remote.apkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Download & Update APK</span>
                        </a>
                      </div>
                    ) : (
                      <span className="font-semibold text-emerald-800">
                        You are on the latest release
                        {updateResult.remote?.buildNumber
                          ? ` (Latest Build #${updateResult.remote.buildNumber})`
                          : '.'}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onOpenDeviceStudio && (
                  <button
                    type="button"
                    onClick={onOpenDeviceStudio}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    <MonitorSmartphone className="h-4 w-4 text-blue-600" />
                    <span>Preview Responsive Layouts</span>
                  </button>
                )}

              </div>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};
