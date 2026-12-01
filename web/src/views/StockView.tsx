import React, { useEffect, useState } from 'react';
import { PackagePlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { InventoryData, Material, Product, StockStatus } from '@shared/types';
import { api } from '../api';
import { ConfirmDialog, ConfirmRequest } from '../components/ConfirmDialog';

const UNITS = ['pcs', 'pack', 'ml', 'L', 'g', 'kg'];
const METHODS = [
  { id: 'cash', label: 'Cash drawer' },
  { id: 'qrph', label: 'QR Ph' },
  { id: 'card', label: 'Card' },
  { id: 'bank', label: 'Bank' },
] as const;

const STATUS: Record<StockStatus, { label: string; cls: string }> = {
  ok: { label: 'In stock', cls: 'bg-emerald-100 text-emerald-800' },
  low: { label: 'Running low', cls: 'bg-amber-100 text-amber-900' },
  out: { label: 'Out', cls: 'bg-red-100 text-red-800' },
};

const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const label = 'block text-xs font-semibold text-slate-700';

type Panel = { kind: 'restock' | 'count' | 'edit'; id: string } | { kind: 'new' } | null;

interface StockViewProps {
  inventory: InventoryData | null;
  products: Product[];
  staffName: string;
  onChanged: () => void;
}

export const StockView: React.FC<StockViewProps> = ({ inventory, products, staffName, onChanged }) => {
  const [filter, setFilter] = useState<'all' | 'attention'>('all');
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  if (!inventory) {
    return <p className="py-10 text-center text-sm text-slate-600">Loading stock…</p>;
  }
  const { materials, usage } = inventory;
  const attention = materials.filter((m) => m.status !== 'ok');
  const shown = filter === 'attention' ? attention : materials;
  const usedIn = (m: Material) =>
    usage
      .filter((u) => u.materialId === m.id)
      .map((u) => products.find((p) => p.id === u.productId)?.name)
      .filter(Boolean)
      .join(', ');

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
      setPanel(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-3">
      <section className="space-y-3 lg:col-span-2" aria-labelledby="stock-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="stock-title" className="font-display text-xl font-semibold text-slate-900">
            Materials
          </h2>
          <div className="flex items-center gap-1.5">
            {(['all', 'attention'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  filter === f ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {f === 'all' ? `All (${materials.length})` : `Running low (${attention.length})`}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPanel({ kind: 'new' })}
              className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" /> Material
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {error}
          </p>
        )}

        {panel?.kind === 'new' && (
          <MaterialForm onCancel={() => setPanel(null)} onSave={(input) => run(() => api.saveMaterial(input))} />
        )}

        {shown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 py-10 text-center text-sm text-slate-600">
            {filter === 'attention' ? 'Nothing is running low.' : 'No materials yet. Add cups, milk, noodles…'}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {shown.map((m) => {
              const open = panel && panel.kind !== 'new' && panel.id === m.id ? panel.kind : null;
              const st = STATUS[m.status];
              const used = usedIn(m);
              return (
                <li key={m.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-bold text-slate-900">{m.name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-600">
                        Low at {m.lowAt} {m.unit}
                        {used ? ` · Used in ${used}` : ' · Not linked to a product'}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className={`text-xl font-extrabold ${m.stock <= 0 ? 'text-red-700' : 'text-slate-900'}`}>
                        {m.stock}
                      </span>
                      <span className="ml-1 text-xs font-semibold text-slate-600">{m.unit}</span>
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setPanel(open === 'restock' ? null : { kind: 'restock', id: m.id })}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
                      >
                        <PackagePlus className="h-3.5 w-3.5" /> Restock
                      </button>
                      <button
                        type="button"
                        onClick={() => setPanel(open === 'count' ? null : { kind: 'count', id: m.id })}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                      >
                        Count
                      </button>
                      <button
                        type="button"
                        onClick={() => setPanel(open === 'edit' ? null : { kind: 'edit', id: m.id })}
                        aria-label={`Edit ${m.name}`}
                        className="rounded-lg border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {open === 'restock' && (
                    <RestockForm
                      material={m}
                      onCancel={() => setPanel(null)}
                      onSave={(qty, cost, method) =>
                        run(() => api.restockMaterial({ materialId: m.id, qty, cost, method, staffName }))
                      }
                    />
                  )}
                  {open === 'count' && (
                    <CountForm
                      material={m}
                      onCancel={() => setPanel(null)}
                      onSave={(counted) => run(() => api.countMaterial(m.id, counted, 'Shelf count', staffName))}
                    />
                  )}
                  {open === 'edit' && (
                    <MaterialForm
                      material={m}
                      onCancel={() => setPanel(null)}
                      onSave={(input) => run(() => api.saveMaterial({ ...input, id: m.id }))}
                      onRemove={() =>
                        setConfirm({
                          title: `Remove ${m.name}?`,
                          message: 'Menu items stop using it and its stock history is hidden.',
                          confirmLabel: 'Remove material',
                          onConfirm: () => run(() => api.removeMaterial(m.id)),
                        })
                      }
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ProductUsage inventory={inventory} products={products} onSaved={onChanged} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};

const MaterialForm: React.FC<{
  material?: Material;
  onSave: (input: { name: string; unit: string; lowAt: number }) => void;
  onCancel: () => void;
  onRemove?: () => void;
}> = ({ material, onSave, onCancel, onRemove }) => {
  const [name, setName] = useState(material?.name ?? '');
  const [unit, setUnit] = useState(material?.unit ?? 'pcs');
  const [lowAt, setLowAt] = useState(String(material?.lowAt ?? 5));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, unit, lowAt: Number(lowAt) || 0 });
      }}
      className="mt-3 grid gap-3 rounded-2xl bg-slate-50 p-3 sm:grid-cols-[1fr_7rem_8rem]"
    >
      <div>
        <label className={label} htmlFor="mat-name">Material</label>
        <input id="mat-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cup 12oz" className={field} />
      </div>
      <div>
        <label className={label} htmlFor="mat-unit">Unit</label>
        <select id="mat-unit" value={unit} onChange={(e) => setUnit(e.target.value)} className={field}>
          {[...new Set([unit, ...UNITS])].map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
      </div>
      <div>
        <label className={label} htmlFor="mat-low">Running low at</label>
        <input id="mat-low" inputMode="numeric" value={lowAt} onChange={(e) => setLowAt(e.target.value.replace(/\D/g, ''))} className={field} />
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <button type="submit" className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700">
          Save
        </button>
        <button type="button" onClick={onCancel} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">
          Cancel
        </button>
        {onRemove && (
          <button type="button" onClick={onRemove} className="ml-auto inline-flex items-center gap-1 text-xs font-bold text-red-700 hover:underline">
            <Trash2 className="h-3.5 w-3.5" /> Remove material
          </button>
        )}
      </div>
    </form>
  );
};

const RestockForm: React.FC<{
  material: Material;
  onSave: (qty: number, cost: number | undefined, method: (typeof METHODS)[number]['id']) => void;
  onCancel: () => void;
}> = ({ material, onSave, onCancel }) => {
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [method, setMethod] = useState<(typeof METHODS)[number]['id']>('cash');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(Number(qty), cost ? Number(cost) : undefined, method);
      }}
      className="mt-3 grid gap-3 rounded-2xl bg-slate-50 p-3 sm:grid-cols-3"
    >
      <div>
        <label className={label} htmlFor="rs-qty">Add ({material.unit})</label>
        <input id="rs-qty" required autoFocus inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} className={field} />
      </div>
      <div>
        <label className={label} htmlFor="rs-cost">Cost ₱ <span className="font-normal text-slate-500">(optional)</span></label>
        <input id="rs-cost" inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value.replace(/\D/g, ''))} className={field} />
      </div>
      <div>
        <label className={label} htmlFor="rs-method">Paid from</label>
        <select id="rs-method" value={method} disabled={!cost} onChange={(e) => setMethod(e.target.value as typeof method)} className={`${field} disabled:opacity-50`}>
          {METHODS.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
      </div>
      <p className="text-xs text-slate-600 sm:col-span-3">A cost is saved as a “Stock purchase” expense in the Ledger.</p>
      <div className="flex gap-2 sm:col-span-3">
        <button type="submit" disabled={!Number(qty)} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-40">
          Add {qty || 0} {material.unit}
        </button>
        <button type="button" onClick={onCancel} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">
          Cancel
        </button>
      </div>
    </form>
  );
};

const CountForm: React.FC<{ material: Material; onSave: (counted: number) => void; onCancel: () => void }> = ({
  material,
  onSave,
  onCancel,
}) => {
  const [counted, setCounted] = useState(String(Math.max(0, material.stock)));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(Number(counted) || 0);
      }}
      className="mt-3 flex flex-wrap items-end gap-3 rounded-2xl bg-slate-50 p-3"
    >
      <div>
        <label className={label} htmlFor="ct-qty">On the shelf now ({material.unit})</label>
        <input id="ct-qty" autoFocus inputMode="numeric" value={counted} onChange={(e) => setCounted(e.target.value.replace(/\D/g, ''))} className={`${field} w-36`} />
      </div>
      <button type="submit" className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700">
        Set stock
      </button>
      <button type="button" onClick={onCancel} className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100">
        Cancel
      </button>
    </form>
  );
};

const ProductUsage: React.FC<{ inventory: InventoryData; products: Product[]; onSaved: () => void }> = ({
  inventory,
  products,
  onSaved,
}) => {
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [rows, setRows] = useState<Array<{ materialId: string; qty: string }>>([]);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(
      inventory.usage
        .filter((u) => u.productId === productId)
        .map((u) => ({ materialId: u.materialId, qty: String(u.qty) }))
    );
    setSaved('');
  }, [productId, inventory.usage]);

  const unitOf = (id: string) => inventory.materials.find((m) => m.id === id)?.unit ?? '';
  const free = inventory.materials.filter((m) => !rows.some((r) => r.materialId === m.id));

  const save = async () => {
    setError('');
    try {
      await api.setProductMaterials(
        productId,
        rows.filter((r) => r.materialId && Number(r.qty) > 0).map((r) => ({ materialId: r.materialId, qty: Number(r.qty) }))
      );
      setSaved('Saved. Each sale now takes these from stock.');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="usage-title">
      <h2 id="usage-title" className="font-display text-lg font-semibold text-slate-900">
        What each item uses
      </h2>
      <p className="mt-0.5 text-xs text-slate-600">Selling one takes these amounts from stock.</p>
      <label className={`${label} mt-3`} htmlFor="usage-product">Menu item</label>
      <select id="usage-product" value={productId} onChange={(e) => setProductId(e.target.value)} className={field}>
        {products.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>

      <ul className="mt-3 space-y-2">
        {rows.map((r, idx) => (
          <li key={idx} className="flex items-center gap-2">
            <select
              aria-label="Material"
              value={r.materialId}
              onChange={(e) => setRows((rs) => rs.map((x, i) => (i === idx ? { ...x, materialId: e.target.value } : x)))}
              className={`${field} flex-1`}
            >
              {inventory.materials
                .filter((m) => m.id === r.materialId || !rows.some((x) => x.materialId === m.id))
                .map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
            </select>
            <input
              aria-label="Amount used"
              inputMode="numeric"
              value={r.qty}
              onChange={(e) => setRows((rs) => rs.map((x, i) => (i === idx ? { ...x, qty: e.target.value.replace(/\D/g, '') } : x)))}
              className={`${field} w-20 text-right`}
            />
            <span className="w-8 text-xs text-slate-600">{unitOf(r.materialId)}</span>
            <button
              type="button"
              aria-label="Remove material from item"
              onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      {rows.length === 0 && <p className="mt-3 text-xs text-slate-600">Uses no materials yet.</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={free.length === 0}
          onClick={() => setRows((rs) => [...rs, { materialId: free[0].id, qty: '1' }])}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" /> Add material
        </button>
        <button type="button" onClick={save} disabled={!productId} className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-40">
          Save
        </button>
      </div>
      {saved && <p className="mt-2 text-xs font-semibold text-emerald-800">{saved}</p>}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{error}</p>}
    </section>
  );
};
