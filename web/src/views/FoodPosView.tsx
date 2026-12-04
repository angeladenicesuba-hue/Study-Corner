import React, { useEffect, useState } from 'react';
import {
  Beef,
  CheckCircle2,
  Citrus,
  Coffee,
  CupSoda,
  Drumstick,
  Egg,
  Leaf,
  Milk,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  Trash2,
  Utensils,
} from 'lucide-react';
import {
  AppSettings,
  InventoryData,
  PaymentInput,
  Product,
  SaleLine,
  SaleRecord,
  StockStatus,
  Visit,
} from '@shared/types';
import { formatPeso } from '@shared/billing';
import { api } from '../api';
import { offerUndo, useIntent } from '../intent';
import { PaymentModal } from '../components/PaymentModal';
import { OtherItemPad } from '../components/OtherItemPad';
import { StockView } from './StockView';

function getProductIcon(product: Product): React.ReactNode {
  const n = product.name.toLowerCase();
  const cls = 'h-5 w-5 shrink-0';
  if (n.includes('lemon') || n.includes('sprite') || n.includes('citrus')) return <Citrus className={cls} />;
  if (n.includes('matcha') || n.includes('tea')) return <Leaf className={cls} />;
  if (n.includes('strawberry') || n.includes('milk')) return <Milk className={cls} />;
  if (n.includes('milo') || n.includes('coke') || n.includes('royal')) return <CupSoda className={cls} />;
  if (n.includes('egg') || n.includes('pastil')) return <Egg className={cls} />;
  if (n.includes('beef') || n.includes('steak') || n.includes('pork')) return <Beef className={cls} />;
  if (n.includes('chicken')) return <Drumstick className={cls} />;
  switch (product.category) {
    case 'iced_coffee':
      return <Coffee className={cls} />;
    case 'non_coffee':
      return <CupSoda className={cls} />;
    case 'lunch_dinner':
      return <Utensils className={cls} />;
    case 'retail':
      return <Package className={cls} />;
    default:
      return <ShoppingBag className={cls} />;
  }
}

const CATEGORIES: Array<{ id: string; label: string; icon: React.ReactNode }> = [
  { id: 'all', label: 'All', icon: <ShoppingBag className="h-4 w-4" /> },
  { id: 'iced_coffee', label: 'Coffee', icon: <Coffee className="h-4 w-4" /> },
  { id: 'non_coffee', label: 'Non-Coffee', icon: <CupSoda className="h-4 w-4" /> },
  { id: 'lunch_dinner', label: 'Meals', icon: <Utensils className="h-4 w-4" /> },
  { id: 'retail', label: 'Retail', icon: <Package className="h-4 w-4" /> },
];

const STOCK_CHIP: Record<Exclude<StockStatus, 'ok'>, { label: string; cls: string }> = {
  low: { label: 'Low stock', cls: 'bg-amber-100 text-amber-900' },
  out: { label: 'Out of stock', cls: 'bg-red-100 text-red-800' },
};

interface CustomItem {
  key: string;
  label: string;
  amount: number;
}

interface FoodPosViewProps {
  products: Product[];
  settings: AppSettings;
  staffName: string;
  activeVisits?: Visit[];
  inventory: InventoryData | null;
  onInventoryChanged: () => void;
  onSaleCompleted: (sale: SaleRecord) => void;
  onTabUpdated?: () => void;
}

export const ProductThumb: React.FC<{ product: Product; size?: 'sm' | 'md' }> = ({ product, size = 'md' }) => {
  const box = size === 'sm' ? 'h-9 w-9 rounded-lg' : 'h-12 w-12 rounded-xl';
  return product.imageUrl ? (
    <img src={product.imageUrl} alt="" className={`${box} shrink-0 object-cover`} />
  ) : (
    <span className={`${box} flex shrink-0 items-center justify-center bg-slate-100 text-slate-700`} aria-hidden="true">
      {getProductIcon(product)}
    </span>
  );
};

export const FoodPosView: React.FC<FoodPosViewProps> = ({
  products,
  settings,
  staffName,
  activeVisits = [],
  inventory,
  onInventoryChanged,
  onSaleCompleted,
  onTabUpdated,
}) => {
  const [mode, setMode] = useState<'sell' | 'stock'>('sell');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [customerName, setCustomerName] = useState<string>('Walk-in Customer');
  const [targetVisitId, setTargetVisitId] = useState<string>('walk_in');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [customItems, setCustomItems] = useState<CustomItem[]>([]);
  const [showPad, setShowPad] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [addingToTab, setAddingToTab] = useState(false);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');

  const productStatus = inventory?.productStatus ?? {};
  const attentionCount = inventory?.materials.filter((m) => m.status !== 'ok').length ?? 0;
  const selectedVisit = targetVisitId === 'walk_in' ? null : activeVisits.find((v) => v.id === targetVisitId) || null;

  const visibleProducts = products
    .filter((p) => activeCategory === 'all' || p.category === activeCategory)
    .sort((a, b) => Number(b.active) - Number(a.active));

  const addToCart = (id: string, delta: number) => {
    setCart((prev) => {
      const next = { ...prev };
      const qty = (next[id] || 0) + delta;
      if (qty <= 0) delete next[id];
      else next[id] = qty;
      return next;
    });
  };

  const productLines = Object.entries(cart).flatMap(([id, qty]): Array<SaleLine & { key: string }> => {
    const prod = products.find((p) => p.id === id);
    return prod
      ? [{ key: id, type: 'food', item: prod.name, qty, unitPrice: prod.price, amount: prod.price * qty, productId: id }]
      : [];
  });
  const otherLines = customItems.map(
    (c): SaleLine & { key: string } => ({ key: c.key, type: 'other', item: c.label, qty: 1, unitPrice: c.amount, amount: c.amount })
  );
  const cartLines = [...productLines, ...otherLines];
  const cartTotal = cartLines.reduce((s, l) => s + l.amount, 0);
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  const showOrderBar = mode === 'sell' && cartLines.length > 0;
  useEffect(() => {
    // Lifts the quick-actions button above the order bar (see .sc-fab in index.css).
    document.documentElement.dataset.orderBar = showOrderBar ? '1' : '';
    return () => {
      document.documentElement.dataset.orderBar = '';
    };
  }, [showOrderBar]);

  const clearCart = () => {
    setCart({});
    setCustomItems([]);
  };

  /** The Clear button: emptying a long order by mistake is one tap to undo. */
  const clearCartWithUndo = () => {
    const [keptCart, keptItems] = [cart, customItems];
    clearCart();
    offerUndo({
      message: 'Order cleared.',
      undo: () => {
        setCart(keptCart);
        setCustomItems(keptItems);
      },
    });
  };

  useIntent('sell', () => setMode('sell'));

  const handleConfirmPayment = async (payments: PaymentInput[], discount: number) => {
    const sale = await api.recordSale({
      staffName,
      customerName: customerName.trim() || 'Walk-in Customer',
      isMember: false,
      lines: cartLines.map(({ key: _key, ...line }) => line),
      discount,
      payments,
    });
    clearCart();
    setCustomerName('Walk-in Customer');
    setShowPayModal(false);
    onSaleCompleted(sale);
    onInventoryChanged();
  };

  const handlePrimaryOrderAction = async () => {
    if (cartLines.length === 0) return;
    if (!selectedVisit) {
      setShowPayModal(true);
      return;
    }
    setAddingToTab(true);
    setError('');
    try {
      for (const [id, qty] of Object.entries(cart)) {
        await api.addFoodToVisit(selectedVisit.id, id, qty);
      }
      for (const c of customItems) {
        await api.addCustomItemToVisit(selectedVisit.id, c.label, c.amount);
      }
      setBanner(`Added ${formatPeso(cartTotal)} to ${selectedVisit.customerName}'s tab.`);
      clearCart();
      setTargetVisitId('walk_in');
      onTabUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAddingToTab(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-2xl border border-slate-200 bg-white p-1" role="tablist" aria-label="Food POS mode">
        {(['sell', 'stock'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
              mode === m ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {m === 'sell' ? <ShoppingBag className="h-4 w-4" /> : <Package className="h-4 w-4" />}
            {m === 'sell' ? 'Sell' : 'Stock'}
            {m === 'stock' && attentionCount > 0 && (
              <span
                className={`rounded-full px-1.5 text-xs tabular-nums ${
                  mode === m ? 'bg-white text-blue-700' : 'bg-amber-100 text-amber-900'
                }`}
              >
                {attentionCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {mode === 'stock' ? (
        <StockView inventory={inventory} products={products} staffName={staffName} onChanged={onInventoryChanged} />
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id)}
                  aria-pressed={activeCategory === cat.id}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    activeCategory === cat.id
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {cat.icon}
                  <span>{cat.label}</span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {visibleProducts.map((p) => {
                const qtyInCart = cart[p.id] || 0;
                const unavailable = !p.active;
                const stock = productStatus[p.id];
                const chip = stock && stock !== 'ok' ? STOCK_CHIP[stock] : null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={unavailable}
                    onClick={() => addToCart(p.id, 1)}
                    aria-label={`${p.name}, ${formatPeso(p.price)}${unavailable ? ', unavailable' : ''}${chip ? `, ${chip.label}` : ''}`}
                    className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 text-left transition ${
                      unavailable
                        ? 'cursor-not-allowed border-dashed border-slate-200 bg-slate-50 opacity-60'
                        : qtyInCart > 0
                          ? 'border-blue-600 bg-blue-50 shadow-[0_2px_6px_rgba(139,58,0,0.14)]'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-2.5">
                      <ProductThumb product={p} />
                      <div className="min-w-0 break-words text-sm font-bold leading-snug text-slate-900">{p.name}</div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 tabular-nums">
                      <span className="text-base font-extrabold text-blue-700">{formatPeso(p.price)}</span>
                      {unavailable ? (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                          Unavailable
                        </span>
                      ) : qtyInCart > 0 ? (
                        <span className="rounded-full bg-blue-600 px-2 py-0.5 text-xs font-bold text-white">×{qtyInCart}</span>
                      ) : chip ? (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${chip.cls}`}>{chip.label}</span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowPad(true)}
                className="flex min-h-[7.5rem] flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-slate-300 p-3.5 text-slate-700 transition hover:border-blue-600 hover:text-blue-700"
              >
                <Plus className="h-6 w-6" />
                <span className="text-sm font-bold">Other item</span>
                <span className="text-xs text-slate-600">Any amount</span>
              </button>
            </div>
          </div>

          <div id="current-order" className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_8px_rgba(45,22,6,0.05)]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="font-display text-lg font-semibold text-slate-900">Current Order</h2>
              {cartLines.length > 0 && (
                <button
                  type="button"
                  onClick={clearCartWithUndo}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Clear
                </button>
              )}
            </div>

            {banner && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{banner}</span>
                </span>
                <button type="button" onClick={() => setBanner('')} className="font-bold underline">
                  OK
                </button>
              </div>
            )}

            <div className="mt-3 space-y-2">
              {activeVisits.length > 0 && (
                <>
                  <label htmlFor="food-order-target" className="block text-xs font-semibold text-slate-700">
                    Order For
                  </label>
                  <select
                    id="food-order-target"
                    value={selectedVisit ? selectedVisit.id : 'walk_in'}
                    onChange={(e) => setTargetVisitId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900"
                  >
                    <option value="walk_in">Walk-in Customer (Pay Now)</option>
                    {activeVisits.map((v) => (
                      <option key={v.id} value={v.id}>
                        Add to Tab: {v.customerName}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {!selectedVisit && (
                <input
                  id="food-customer-input"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  aria-label="Walk-in Customer Name"
                  placeholder="Walk-in Customer"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900"
                />
              )}
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {cartLines.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-600">Tap items or Other item to build an order.</div>
              ) : (
                cartLines.map((line) => (
                  <div key={line.key} className="flex items-center justify-between py-2.5">
                    <div className="min-w-0 pr-2">
                      <div className="truncate text-sm font-bold text-slate-900">{line.item}</div>
                      <div className="text-xs tabular-nums text-slate-600">
                        {line.type === 'other' ? 'Other item' : formatPeso(line.unitPrice)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 tabular-nums">
                      {line.type === 'other' ? (
                        <button
                          type="button"
                          onClick={() => setCustomItems((items) => items.filter((c) => c.key !== line.key))}
                          aria-label={`Remove ${line.item}`}
                          className="rounded-lg border border-slate-300 p-1 text-slate-700 hover:bg-slate-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => addToCart(line.key, -1)}
                            aria-label={`Decrease ${line.item}`}
                            className="rounded-lg border border-slate-300 p-1 text-slate-700 hover:bg-slate-100"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center text-sm font-bold text-slate-900">{line.qty}</span>
                          <button
                            type="button"
                            onClick={() => addToCart(line.key, 1)}
                            aria-label={`Increase ${line.item}`}
                            className="rounded-lg border border-slate-300 p-1 text-slate-700 hover:bg-slate-100"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      <span className="w-16 text-right text-sm font-bold text-slate-900">{formatPeso(line.amount)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            {error && (
              <p role="alert" className="mt-3 text-xs font-semibold text-red-700">
                {error}
              </p>
            )}

            <div className="mt-5 space-y-3 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between tabular-nums">
                <span className="text-sm font-bold text-slate-700">Total</span>
                <span className="text-xl font-extrabold text-blue-700">{formatPeso(cartTotal)}</span>
              </div>
              <button
                type="button"
                disabled={cartLines.length === 0 || addingToTab}
                onClick={handlePrimaryOrderAction}
                className="w-full rounded-xl bg-blue-600 py-3 text-sm font-bold text-white shadow-[0_2px_6px_rgba(139,58,0,0.25)] hover:bg-blue-700 disabled:opacity-40"
              >
                {selectedVisit
                  ? addingToTab
                    ? 'Adding to Tab...'
                    : `Add to ${selectedVisit.customerName}'s Tab (${formatPeso(cartTotal)})`
                  : `Charge ${formatPeso(cartTotal)}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {mode === 'sell' && cartLines.length > 0 && <div className="h-20 lg:hidden" aria-hidden />}
      {mode === 'sell' && cartLines.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 px-3 lg:hidden">
          <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-slate-900 p-2 pl-4 text-white shadow-[0_6px_20px_rgba(45,22,6,0.35)]">
            <div className="min-w-0 flex-1 tabular-nums">
              <p className="text-xs text-white/75">{cartCount} {cartCount === 1 ? 'item' : 'items'}{selectedVisit ? ` for ${selectedVisit.customerName}` : ''}</p>
              <p className="text-lg font-extrabold leading-tight">{formatPeso(cartTotal)}</p>
            </div>
            <button
              type="button"
              onClick={() => document.getElementById('current-order')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="shrink-0 rounded-xl bg-[#FBF3EC] px-4 py-3 text-sm font-bold text-[#8B3A00]"
            >
              Review order
            </button>
          </div>
        </div>
      )}

      {showPad && (
        <OtherItemPad
          targetLabel={selectedVisit ? `${selectedVisit.customerName}'s order` : 'this order'}
          onAdd={(label, amount) =>
            setCustomItems((items) => [...items, { key: `other-${Date.now()}-${items.length}`, label, amount }])
          }
          onClose={() => setShowPad(false)}
        />
      )}

      {showPayModal && (
        <PaymentModal
          title="Food & Drinks Checkout"
          customerName={customerName}
          isMember={false}
          lines={cartLines.map(({ key: _key, ...line }) => line)}
          qrPhImageUrl={settings.qrPhImageUrl}
          onCancel={() => setShowPayModal(false)}
          onConfirm={handleConfirmPayment}
        />
      )}
    </div>
  );
};
