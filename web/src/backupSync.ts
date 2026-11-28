import {
  DEFAULT_SETTINGS,
  OfflineDatabaseState,
  OutboxMutation,
  downloadTextFile,
  loadOfflineState,
  readStorageItem,
  removeStorageItem,
  saveOfflineState,
  setOutboxQueue,
  writeStorageItem,
} from './offlineStore';

export const BACKUP_META_KEY = 'sc_pos_backup_meta_v1';
export const BACKUP_HISTORY_KEY = 'sc_pos_backup_history_v1';
export const SAFETY_SNAPSHOTS_KEY = 'sc_pos_safety_snapshots_v1';

const MAX_HISTORY_ENTRIES = 50;
const MAX_SAFETY_SNAPSHOTS = 3;
const NEAR_DUP_WINDOW_SEC = 3;

export interface BackupItemCounts {
  sales: number;
  customers: number;
  planSubs: number;
  visits: number;
  expenses: number;
  shifts: number;
  products: number;
}

export interface BackupEnvelope {
  app: 'study-corner-pos';
  schemaVersion: 2;
  exportedAt: string;
  counts: BackupItemCounts;
  state: OfflineDatabaseState;
  outbox: OutboxMutation[];
}

export interface BackupMeta {
  lastBackupAt: string | null;
  lastBackupFileName: string | null;
}

export type BackupHistoryAction =
  | 'downloaded'
  | 'safety_copy'
  | 'combined'
  | 'replaced'
  | 'restored_safety'
  | 'cleaned_duplicates';

export type SafetyCopyReason =
  | 'Before combine'
  | 'Before replace'
  | 'Before restoring safety copy'
  | 'Before duplicate cleanup';

export interface BackupHistoryEntry {
  id: string;
  action: BackupHistoryAction;
  timestamp: string;
  summary: string;
  fileName?: string;
  snapshotId?: string;
  counts?: BackupItemCounts;
  addedCounts?: BackupItemCounts;
  skippedCount?: number;
}

export interface SafetySnapshot {
  id: string;
  createdAt: string;
  reason: SafetyCopyReason;
  counts: BackupItemCounts;
  payload: BackupEnvelope;
}

export interface CombinePreview {
  addedCounts: BackupItemCounts;
  totalAdded: number;
  totalSkipped: number;
  outboxAdded: number;
}

export interface ValidatedBackup {
  fileName: string;
  exportedAt: string | null;
  state: OfflineDatabaseState;
  outbox: OutboxMutation[];
  counts: BackupItemCounts;
  totalItems: number;
  previewCombine: CombinePreview;
}

export interface ExportBackupResult {
  fileName: string;
  exportedAt: string;
  counts: BackupItemCounts;
  envelope: BackupEnvelope;
  historyEntry: BackupHistoryEntry;
}

export interface DuplicateScanResult {
  duplicateCounts: BackupItemCounts;
  totalDuplicates: number;
  summary: string;
}

export interface BackupSyncResult {
  mode: 'combine' | 'replace' | 'restore_safety' | 'cleanup_duplicates';
  state: OfflineDatabaseState;
  safetySnapshot: SafetySnapshot;
  historyEntry: BackupHistoryEntry;
  summary: string;
  addedCounts?: BackupItemCounts;
  totalAdded?: number;
  totalSkipped?: number;
  removedCounts?: BackupItemCounts;
  totalRemoved?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createEntryId(prefix: string, now: Date): string {
  return `${prefix}_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function parseEpochSec(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return Math.floor(ms / 1000);
}

function normalizeTimestampSec(iso?: string | null): string {
  const sec = parseEpochSec(iso);
  return sec !== null ? String(sec) : normText(iso);
}

function normalizeIsoDatePart(iso?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isNaN(ms)) {
    return new Date(ms).toISOString().slice(0, 10);
  }
  return String(iso).slice(0, 10);
}

function nextNumericId(usedIds: Set<number>): number {
  let maxId = 0;
  for (const id of usedIds) {
    if (Number.isFinite(id) && id > maxId) {
      maxId = id;
    }
  }
  return maxId + 1;
}

function allocateUniqueId(preferredId: unknown, usedIds: Set<number>): number {
  if (typeof preferredId === 'number' && Number.isInteger(preferredId) && preferredId > 0 && !usedIds.has(preferredId)) {
    usedIds.add(preferredId);
    return preferredId;
  }
  const fresh = nextNumericId(usedIds);
  usedIds.add(fresh);
  return fresh;
}

function allocateUniqueReceiptNo(
  preferredReceiptNo: string,
  createdAt: string,
  saleId: number,
  usedReceiptNos: Set<string>
): string {
  const trimmed = (preferredReceiptNo || '').trim();
  if (trimmed && !usedReceiptNos.has(normText(trimmed))) {
    usedReceiptNos.add(normText(trimmed));
    return trimmed;
  }
  const datePart = normalizeIsoDatePart(createdAt).replace(/-/g, '') || formatLocalDateStamp().replace(/-/g, '');
  let seq = Math.max(1, saleId);
  let candidate = `SC-${datePart}-${String(seq).padStart(5, '0')}`;
  while (usedReceiptNos.has(normText(candidate))) {
    seq++;
    candidate = `SC-${datePart}-${String(seq).padStart(5, '0')}`;
  }
  usedReceiptNos.add(normText(candidate));
  return candidate;
}

// --- CANONICAL FINGERPRINT KEYS ---

function productKey(p: OfflineDatabaseState['products'][number]): string {
  return `${normText(p.name)}|${normText(p.category)}`;
}

function customerCardKey(c: OfflineDatabaseState['customers'][number]): string {
  return normText(c.memberCardNo);
}

function customerContentKey(c: OfflineDatabaseState['customers'][number]): string {
  return `${normText(c.name)}|${normText(c.phone)}|${c.isMember ? 1 : 0}`;
}

function planSubKey(ps: OfflineDatabaseState['planSubs'][number]): string {
  return `${normText(ps.customerName)}|${normText(ps.planType)}|${normText(ps.startDate)}|${normText(ps.endDate)}|${Number(ps.price || 0)}`;
}

function visitBaseKey(v: OfflineDatabaseState['visits'][number]): string {
  return `${normText(v.customerName)}|${normText(v.memberCardNo)}`;
}

function visitExactKey(v: OfflineDatabaseState['visits'][number]): string {
  return `${visitBaseKey(v)}|${normalizeTimestampSec(v.timeIn)}`;
}

function saleLinesSig(s: OfflineDatabaseState['sales'][number]): string {
  return (s.lines || [])
    .map((l) => `${normText(l.type)}:${normText(l.item)}:${Number(l.qty || 0)}:${Number(l.amount || 0)}`)
    .sort()
    .join(',');
}

function salePaymentsSig(s: OfflineDatabaseState['sales'][number]): string {
  return (s.payments || [])
    .map((p) => `${normText(p.method)}:${Number(p.amount || 0)}:${normText(p.refNo)}`)
    .sort()
    .join(',');
}

function saleNearBaseKey(s: OfflineDatabaseState['sales'][number]): string {
  return `${normText(s.customerName)}|${Number(s.total || 0)}|${Number(s.subtotal || 0)}|${Number(s.discount || 0)}|${saleLinesSig(s)}|${salePaymentsSig(s)}`;
}

function saleExactKey(s: OfflineDatabaseState['sales'][number]): string {
  return `${normalizeTimestampSec(s.createdAt)}|${saleNearBaseKey(s)}`;
}

function saleReceiptIdentityKey(s: OfflineDatabaseState['sales'][number]): string {
  const receipt = normText(s.receiptNo);
  if (!receipt) return '';
  return `${receipt}|${normText(s.customerName)}|${Number(s.total || 0)}|${normalizeIsoDatePart(s.createdAt)}`;
}

function expenseBaseKey(e: OfflineDatabaseState['expenses'][number]): string {
  return `${normText(e.category)}|${Number(e.amount || 0)}|${normText(e.method)}|${normText(e.note)}|${normText(e.staffName)}`;
}

function expenseExactKey(e: OfflineDatabaseState['expenses'][number]): string {
  return `${normalizeTimestampSec(e.createdAt)}|${expenseBaseKey(e)}`;
}

function shiftExactKey(sh: OfflineDatabaseState['shifts'][number]): string {
  return `${normalizeTimestampSec(sh.openedAt)}|${normText(sh.openedBy)}|${Number(sh.openingCash || 0)}`;
}

function hasNearTimestampMatch(
  baseKey: string,
  epochSec: number | null,
  nearBuckets: Map<string, number[]>
): boolean {
  if (epochSec === null) return false;
  const times = nearBuckets.get(baseKey);
  if (!times) return false;
  return times.some((t) => Math.abs(t - epochSec) <= NEAR_DUP_WINDOW_SEC);
}

function recordNearTimestamp(
  baseKey: string,
  epochSec: number | null,
  nearBuckets: Map<string, number[]>
): void {
  if (epochSec === null) return;
  const arr = nearBuckets.get(baseKey);
  if (arr) {
    arr.push(epochSec);
  } else {
    nearBuckets.set(baseKey, [epochSec]);
  }
}

export function formatLocalDateStamp(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getBackupItemCounts(state: OfflineDatabaseState): BackupItemCounts {
  return {
    sales: Array.isArray(state.sales) ? state.sales.length : 0,
    customers: Array.isArray(state.customers) ? state.customers.length : 0,
    planSubs: Array.isArray(state.planSubs) ? state.planSubs.length : 0,
    visits: Array.isArray(state.visits) ? state.visits.length : 0,
    expenses: Array.isArray(state.expenses) ? state.expenses.length : 0,
    shifts: Array.isArray(state.shifts) ? state.shifts.length : 0,
    products: Array.isArray(state.products) ? state.products.length : 0,
  };
}

export function sumBackupItemCounts(counts: BackupItemCounts): number {
  return (
    counts.sales +
    counts.customers +
    counts.planSubs +
    counts.visits +
    counts.expenses +
    counts.shifts +
    counts.products
  );
}

export function formatItemCountsSummary(counts: BackupItemCounts): string {
  const parts: string[] = [];
  const push = (count: number, singular: string, plural: string) => {
    if (count > 0) parts.push(`${count} ${count === 1 ? singular : plural}`);
  };
  push(counts.sales, 'sale', 'sales');
  push(counts.customers, 'customer', 'customers');
  push(counts.planSubs, 'plan', 'plans');
  push(counts.visits, 'visit', 'visits');
  push(counts.expenses, 'expense', 'expenses');
  push(counts.shifts, 'shift', 'shifts');
  push(counts.products, 'menu item', 'menu items');
  return parts.length > 0 ? parts.join(', ') : '0 items';
}

export function getBackupMeta(): BackupMeta {
  const raw = readStorageItem(BACKUP_META_KEY);
  if (!raw) return { lastBackupAt: null, lastBackupFileName: null };
  try {
    const parsed = JSON.parse(raw) as Partial<BackupMeta>;
    return {
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
      lastBackupFileName: typeof parsed.lastBackupFileName === 'string' ? parsed.lastBackupFileName : null,
    };
  } catch {
    return { lastBackupAt: null, lastBackupFileName: null };
  }
}

function saveBackupMeta(meta: BackupMeta): void {
  writeStorageItem(BACKUP_META_KEY, JSON.stringify(meta));
}

export function getBackupHistory(): BackupHistoryEntry[] {
  const raw = readStorageItem(BACKUP_HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BackupHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function prependBackupHistory(entry: BackupHistoryEntry): BackupHistoryEntry[] {
  const next = [entry, ...getBackupHistory()].slice(0, MAX_HISTORY_ENTRIES);
  writeStorageItem(BACKUP_HISTORY_KEY, JSON.stringify(next));
  return next;
}

export function getSafetySnapshots(): SafetySnapshot[] {
  const raw = readStorageItem(SAFETY_SNAPSHOTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SafetySnapshot[]) : [];
  } catch {
    return [];
  }
}

export function hasSafetySnapshot(snapshotId: string): boolean {
  return getSafetySnapshots().some((s) => s.id === snapshotId);
}

export function resetBackupSyncStorage(): void {
  removeStorageItem(BACKUP_META_KEY);
  removeStorageItem(BACKUP_HISTORY_KEY);
  removeStorageItem(SAFETY_SNAPSHOTS_KEY);
}

export function clearBackupHistory(): void {
  resetBackupSyncStorage();
}

function buildEnvelope(
  state: OfflineDatabaseState,
  _outbox: OutboxMutation[],
  exportedAt: string
): BackupEnvelope {
  const clonedState = cloneData(state);
  return {
    app: 'study-corner-pos',
    schemaVersion: 2,
    exportedAt,
    counts: getBackupItemCounts(clonedState),
    state: clonedState,
    // Materialized records live in `state`; exporting queued mutations would replay & duplicate them on import
    outbox: [],
  };
}

function normalizeStateForStorage(
  rawState: Record<string, unknown>,
  fallbackDevice?: OfflineDatabaseState
): OfflineDatabaseState {
  const base = fallbackDevice ?? loadOfflineState();
  const rawSettings = isPlainObject(rawState.settings) ? rawState.settings : {};

  const normalizeCollection = <T>(val: unknown): T[] => (Array.isArray(val) ? cloneData(val as T[]) : []);

  const visits = normalizeCollection<OfflineDatabaseState['visits'][number]>(rawState.visits).map((v) => ({
    ...v,
    foodItems: Array.isArray(v.foodItems) ? v.foodItems : [],
  }));

  const sales = normalizeCollection<OfflineDatabaseState['sales'][number]>(rawState.sales).map((s) => ({
    ...s,
    lines: Array.isArray(s.lines) ? s.lines : [],
    payments: Array.isArray(s.payments) ? s.payments : [],
  }));

  return {
    version: typeof rawState.version === 'number' ? rawState.version : 1,
    lastUpdatedAt:
      typeof rawState.lastUpdatedAt === 'string' ? rawState.lastUpdatedAt : new Date().toISOString(),
    lastServerSyncAt: typeof rawState.lastServerSyncAt === 'string' ? rawState.lastServerSyncAt : null,
    settings: {
      ...DEFAULT_SETTINGS,
      ...rawSettings,
      tiers: Array.isArray(rawSettings.tiers) ? cloneData(rawSettings.tiers) : [...DEFAULT_SETTINGS.tiers],
      plans: Array.isArray(rawSettings.plans) ? cloneData(rawSettings.plans) : [...DEFAULT_SETTINGS.plans],
    },
    products: normalizeCollection(rawState.products),
    customers: normalizeCollection(rawState.customers),
    planSubs: normalizeCollection(rawState.planSubs),
    visits,
    sales,
    expenses: normalizeCollection(rawState.expenses),
    shifts: normalizeCollection(rawState.shifts),
    lanIps: Array.isArray(rawState.lanIps) ? cloneData(rawState.lanIps as string[]) : [...base.lanIps],
    port: typeof rawState.port === 'number' ? rawState.port : base.port,
    dataDir: typeof rawState.dataDir === 'string' ? rawState.dataDir : base.dataDir,
  };
}

function deduplicateState(rawState: OfflineDatabaseState): {
  cleanedState: OfflineDatabaseState;
  removedCounts: BackupItemCounts;
  totalRemoved: number;
} {
  const state = cloneData(rawState);

  // 1. Products (prefer active, then lowest id)
  const prodSorted = [...state.products].sort((a, b) =>
    a.active !== b.active ? (b.active ? 1 : 0) - (a.active ? 1 : 0) : (a.id || 0) - (b.id || 0)
  );
  const seenProdKeys = new Set<string>();
  const usedProdIds = new Set<number>();
  const cleanedProducts: OfflineDatabaseState['products'] = [];
  for (const p of prodSorted) {
    const key = productKey(p);
    if (seenProdKeys.has(key)) continue;
    seenProdKeys.add(key);
    const id = allocateUniqueId(p.id, usedProdIds);
    cleanedProducts.push({ ...p, id });
  }
  cleanedProducts.sort((a, b) => (a.id || 0) - (b.id || 0));

  // 2. Customers (prefer member + card no, then lowest id) & track id remapping
  const custSorted = [...state.customers].sort((a, b) => {
    if ((b.isMember ? 1 : 0) !== (a.isMember ? 1 : 0)) return (b.isMember ? 1 : 0) - (a.isMember ? 1 : 0);
    const cardDiff = (b.memberCardNo ? 1 : 0) - (a.memberCardNo ? 1 : 0);
    if (cardDiff !== 0) return cardDiff;
    return (a.id || 0) - (b.id || 0);
  });
  const seenCustCards = new Map<string, number>();
  const seenCustContents = new Map<string, number>();
  const usedCustIds = new Set<number>();
  const customerIdRemap = new Map<number, number>();
  const cleanedCustomers: OfflineDatabaseState['customers'] = [];

  for (const c of custSorted) {
    const cardKey = customerCardKey(c);
    const contentKey = customerContentKey(c);
    const existingId =
      (cardKey ? seenCustCards.get(cardKey) : undefined) ?? seenCustContents.get(contentKey);
    if (existingId !== undefined) {
      if (typeof c.id === 'number') customerIdRemap.set(c.id, existingId);
      continue;
    }
    const id = allocateUniqueId(c.id, usedCustIds);
    if (typeof c.id === 'number') customerIdRemap.set(c.id, id);
    if (cardKey) seenCustCards.set(cardKey, id);
    seenCustContents.set(contentKey, id);
    cleanedCustomers.push({ ...c, id });
  }
  cleanedCustomers.sort((a, b) => (b.id || 0) - (a.id || 0));

  // 3. PlanSubs (prefer active, then lowest id) & track id remapping
  const planSorted = [...state.planSubs].sort((a, b) =>
    (b.active ? 1 : 0) !== (a.active ? 1 : 0) ? (b.active ? 1 : 0) - (a.active ? 1 : 0) : (a.id || 0) - (b.id || 0)
  );
  const seenPlanKeys = new Map<string, number>();
  const usedPlanIds = new Set<number>();
  const planIdRemap = new Map<number, number>();
  const cleanedPlanSubs: OfflineDatabaseState['planSubs'] = [];

  for (const ps of planSorted) {
    const remappedCustId =
      typeof ps.customerId === 'number' && customerIdRemap.has(ps.customerId)
        ? customerIdRemap.get(ps.customerId)!
        : ps.customerId;
    const normalizedPs = { ...ps, customerId: remappedCustId };
    const key = planSubKey(normalizedPs);
    const existingId = seenPlanKeys.get(key);
    if (existingId !== undefined) {
      if (typeof ps.id === 'number') planIdRemap.set(ps.id, existingId);
      continue;
    }
    const id = allocateUniqueId(ps.id, usedPlanIds);
    if (typeof ps.id === 'number') planIdRemap.set(ps.id, id);
    seenPlanKeys.set(key, id);
    cleanedPlanSubs.push({ ...normalizedPs, id });
  }
  cleanedPlanSubs.sort((a, b) => (b.id || 0) - (a.id || 0));

  // 4. Visits (prefer checked_out > cancelled > active, more foodItems, lowest id)
  const visitStatusRank = (status: string) => (status === 'checked_out' ? 0 : status === 'cancelled' ? 1 : 2);
  const visitSorted = [...state.visits].sort((a, b) => {
    const rDiff = visitStatusRank(a.status) - visitStatusRank(b.status);
    if (rDiff !== 0) return rDiff;
    const foodDiff = (b.foodItems?.length || 0) - (a.foodItems?.length || 0);
    if (foodDiff !== 0) return foodDiff;
    return (a.id || 0) - (b.id || 0);
  });
  const seenVisitExact = new Set<string>();
  const visitNearBuckets = new Map<string, number[]>();
  const usedVisitIds = new Set<number>();
  const cleanedVisits: OfflineDatabaseState['visits'] = [];

  for (const v of visitSorted) {
    const remappedCustId =
      v.customerId && customerIdRemap.has(v.customerId) ? customerIdRemap.get(v.customerId)! : v.customerId;
    const remappedPlanId =
      v.planSubId && planIdRemap.has(v.planSubId) ? planIdRemap.get(v.planSubId)! : v.planSubId;
    const normalizedV = { ...v, customerId: remappedCustId, planSubId: remappedPlanId };

    const exact = visitExactKey(normalizedV);
    const base = visitBaseKey(normalizedV);
    const epoch = parseEpochSec(normalizedV.timeIn);
    if (seenVisitExact.has(exact) || hasNearTimestampMatch(base, epoch, visitNearBuckets)) {
      continue;
    }
    seenVisitExact.add(exact);
    recordNearTimestamp(base, epoch, visitNearBuckets);
    const id = allocateUniqueId(v.id, usedVisitIds);
    const foodItems = (v.foodItems || []).map((f, idx) => ({ ...f, id: f.id || idx + 1, visitId: id }));
    cleanedVisits.push({ ...normalizedV, id, foodItems });
  }
  cleanedVisits.sort((a, b) => (a.timeIn || '').localeCompare(b.timeIn || ''));

  // 5. Sales (prefer paid over void, lowest id)
  const saleSorted = [...state.sales].sort((a, b) => {
    const stDiff = (a.status === 'paid' ? 0 : 1) - (b.status === 'paid' ? 0 : 1);
    if (stDiff !== 0) return stDiff;
    return (a.id || 0) - (b.id || 0);
  });
  const seenSaleExact = new Set<string>();
  const seenSaleReceiptIdentity = new Set<string>();
  const saleNearBuckets = new Map<string, number[]>();
  const usedSaleIds = new Set<number>();
  const usedReceiptNos = new Set<string>();
  const cleanedSales: OfflineDatabaseState['sales'] = [];

  for (const s of saleSorted) {
    const exact = saleExactKey(s);
    const recIdKey = saleReceiptIdentityKey(s);
    const nearBase = saleNearBaseKey(s);
    const epoch = parseEpochSec(s.createdAt);

    if (
      seenSaleExact.has(exact) ||
      (recIdKey && seenSaleReceiptIdentity.has(recIdKey)) ||
      hasNearTimestampMatch(nearBase, epoch, saleNearBuckets)
    ) {
      continue;
    }
    seenSaleExact.add(exact);
    if (recIdKey) seenSaleReceiptIdentity.add(recIdKey);
    recordNearTimestamp(nearBase, epoch, saleNearBuckets);

    const id = allocateUniqueId(s.id, usedSaleIds);
    const receiptNo = allocateUniqueReceiptNo(s.receiptNo, s.createdAt, id, usedReceiptNos);
    cleanedSales.push({ ...s, id, receiptNo });
  }
  cleanedSales.sort((a, b) => {
    const byDate = (b.createdAt || '').localeCompare(a.createdAt || '');
    return byDate !== 0 ? byDate : (b.id || 0) - (a.id || 0);
  });

  // 6. Expenses (lowest id first)
  const expSorted = [...state.expenses].sort((a, b) => (a.id || 0) - (b.id || 0));
  const seenExpExact = new Set<string>();
  const expNearBuckets = new Map<string, number[]>();
  const usedExpIds = new Set<number>();
  const cleanedExpenses: OfflineDatabaseState['expenses'] = [];

  for (const e of expSorted) {
    const exact = expenseExactKey(e);
    const base = expenseBaseKey(e);
    const epoch = parseEpochSec(e.createdAt);
    if (seenExpExact.has(exact) || hasNearTimestampMatch(base, epoch, expNearBuckets)) {
      continue;
    }
    seenExpExact.add(exact);
    recordNearTimestamp(base, epoch, expNearBuckets);
    const id = allocateUniqueId(e.id, usedExpIds);
    cleanedExpenses.push({ ...e, id });
  }
  cleanedExpenses.sort((a, b) => {
    const byDate = (b.createdAt || '').localeCompare(a.createdAt || '');
    return byDate !== 0 ? byDate : (b.id || 0) - (a.id || 0);
  });

  // 7. Shifts (prefer closed shift with reconciled values, then lowest id)
  const shiftSorted = [...state.shifts].sort((a, b) => {
    const clDiff = (a.closedAt ? 0 : 1) - (b.closedAt ? 0 : 1);
    if (clDiff !== 0) return clDiff;
    return (a.id || 0) - (b.id || 0);
  });
  const seenShiftKeys = new Set<string>();
  const usedShiftIds = new Set<number>();
  const cleanedShifts: OfflineDatabaseState['shifts'] = [];

  for (const sh of shiftSorted) {
    const key = shiftExactKey(sh);
    if (seenShiftKeys.has(key)) continue;
    seenShiftKeys.add(key);
    const id = allocateUniqueId(sh.id, usedShiftIds);
    cleanedShifts.push({ ...sh, id });
  }
  cleanedShifts.sort((a, b) => (a.openedAt || '').localeCompare(b.openedAt || ''));

  const removedCounts: BackupItemCounts = {
    sales: state.sales.length - cleanedSales.length,
    customers: state.customers.length - cleanedCustomers.length,
    planSubs: state.planSubs.length - cleanedPlanSubs.length,
    visits: state.visits.length - cleanedVisits.length,
    expenses: state.expenses.length - cleanedExpenses.length,
    shifts: state.shifts.length - cleanedShifts.length,
    products: state.products.length - cleanedProducts.length,
  };

  const cleanedState: OfflineDatabaseState = {
    ...state,
    products: cleanedProducts,
    customers: cleanedCustomers,
    planSubs: cleanedPlanSubs,
    visits: cleanedVisits,
    sales: cleanedSales,
    expenses: cleanedExpenses,
    shifts: cleanedShifts,
  };

  return {
    cleanedState,
    removedCounts,
    totalRemoved: sumBackupItemCounts(removedCounts),
  };
}

function computeCombinePlan(
  currentState: OfflineDatabaseState,
  importedState: OfflineDatabaseState
): {
  mergedState: OfflineDatabaseState;
  preview: CombinePreview;
} {
  let totalSkipped = 0;

  // 1. Products (dedup by name + category; keep existing ids unique)
  const mergedProducts = cloneData(currentState.products);
  const usedProdIds = new Set<number>(mergedProducts.map((p) => p.id).filter((id) => Number.isInteger(id) && id > 0));
  const seenProdKeys = new Set<string>(mergedProducts.map(productKey));
  let productsAdded = 0;

  for (const p of importedState.products) {
    const key = productKey(p);
    if (seenProdKeys.has(key)) {
      totalSkipped++;
      continue;
    }
    seenProdKeys.add(key);
    const id = allocateUniqueId(p.id, usedProdIds);
    mergedProducts.push({ ...cloneData(p), id });
    productsAdded++;
  }

  // 2. Customers (dedup by memberCardNo OR normalized name+phone+isMember; track ID remapping)
  const mergedCustomers = cloneData(currentState.customers);
  const usedCustIds = new Set<number>(mergedCustomers.map((c) => c.id).filter((id) => Number.isInteger(id) && id > 0));
  const seenCustCards = new Map<string, number>();
  const seenCustContents = new Map<string, number>();
  for (const c of mergedCustomers) {
    const card = customerCardKey(c);
    if (card && !seenCustCards.has(card)) seenCustCards.set(card, c.id);
    const content = customerContentKey(c);
    if (!seenCustContents.has(content)) seenCustContents.set(content, c.id);
  }
  const customerIdMap = new Map<number, number>();
  let customersAdded = 0;

  for (const c of importedState.customers) {
    const card = customerCardKey(c);
    const content = customerContentKey(c);
    const matchId = (card ? seenCustCards.get(card) : undefined) ?? seenCustContents.get(content);
    if (matchId !== undefined) {
      if (typeof c.id === 'number') customerIdMap.set(c.id, matchId);
      totalSkipped++;
      continue;
    }
    const id = allocateUniqueId(c.id, usedCustIds);
    if (typeof c.id === 'number') customerIdMap.set(c.id, id);
    if (card) seenCustCards.set(card, id);
    seenCustContents.set(content, id);
    mergedCustomers.push({ ...cloneData(c), id });
    customersAdded++;
  }

  // 3. PlanSubs (dedup by customerName+planType+startDate+endDate+price; track ID remapping)
  const mergedPlanSubs = cloneData(currentState.planSubs);
  const usedPlanIds = new Set<number>(mergedPlanSubs.map((ps) => ps.id).filter((id) => Number.isInteger(id) && id > 0));
  const seenPlanKeys = new Map<string, number>();
  for (const ps of mergedPlanSubs) {
    const k = planSubKey(ps);
    if (!seenPlanKeys.has(k)) seenPlanKeys.set(k, ps.id);
  }
  const planIdMap = new Map<number, number>();
  let planSubsAdded = 0;

  for (const ps of importedState.planSubs) {
    const resolvedCustomerId =
      typeof ps.customerId === 'number' && customerIdMap.has(ps.customerId)
        ? customerIdMap.get(ps.customerId)!
        : ps.customerId;
    const candidate = { ...cloneData(ps), customerId: resolvedCustomerId };
    const key = planSubKey(candidate);
    const matchId = seenPlanKeys.get(key);
    if (matchId !== undefined) {
      if (typeof ps.id === 'number') planIdMap.set(ps.id, matchId);
      totalSkipped++;
      continue;
    }
    const id = allocateUniqueId(ps.id, usedPlanIds);
    if (typeof ps.id === 'number') planIdMap.set(ps.id, id);
    seenPlanKeys.set(key, id);
    mergedPlanSubs.push({ ...candidate, id });
    planSubsAdded++;
  }

  // 4. Visits (dedup by customerName+memberCardNo + timeIn exact or within 3s)
  const mergedVisits = cloneData(currentState.visits);
  const usedVisitIds = new Set<number>(mergedVisits.map((v) => v.id).filter((id) => Number.isInteger(id) && id > 0));
  const seenVisitExact = new Set<string>();
  const visitNearBuckets = new Map<string, number[]>();
  for (const v of mergedVisits) {
    seenVisitExact.add(visitExactKey(v));
    recordNearTimestamp(visitBaseKey(v), parseEpochSec(v.timeIn), visitNearBuckets);
  }
  let visitsAdded = 0;

  for (const v of importedState.visits) {
    const resolvedCustId =
      v.customerId && customerIdMap.has(v.customerId) ? customerIdMap.get(v.customerId)! : v.customerId;
    const resolvedPlanId =
      v.planSubId && planIdMap.has(v.planSubId) ? planIdMap.get(v.planSubId)! : v.planSubId;
    const candidate = {
      ...cloneData(v),
      customerId: resolvedCustId,
      planSubId: resolvedPlanId,
    };

    const exact = visitExactKey(candidate);
    const base = visitBaseKey(candidate);
    const epoch = parseEpochSec(candidate.timeIn);
    if (seenVisitExact.has(exact) || hasNearTimestampMatch(base, epoch, visitNearBuckets)) {
      totalSkipped++;
      continue;
    }
    seenVisitExact.add(exact);
    recordNearTimestamp(base, epoch, visitNearBuckets);

    const id = allocateUniqueId(v.id, usedVisitIds);
    const foodItems = (candidate.foodItems || []).map((f, idx) => ({
      ...f,
      id: f.id || idx + 1,
      visitId: id,
    }));
    mergedVisits.push({ ...candidate, id, foodItems });
    visitsAdded++;
  }

  // 5. Sales (dedup by content+timestamp [<=3s] OR receiptNo+customer+total+date)
  const mergedSales = cloneData(currentState.sales);
  const usedSaleIds = new Set<number>(mergedSales.map((s) => s.id).filter((id) => Number.isInteger(id) && id > 0));
  const usedReceiptNos = new Set<string>(
    mergedSales.map((s) => normText(s.receiptNo)).filter((r) => Boolean(r))
  );
  const seenSaleExact = new Set<string>();
  const seenSaleReceiptIdentity = new Set<string>();
  const saleNearBuckets = new Map<string, number[]>();

  for (const s of mergedSales) {
    seenSaleExact.add(saleExactKey(s));
    const recId = saleReceiptIdentityKey(s);
    if (recId) seenSaleReceiptIdentity.add(recId);
    recordNearTimestamp(saleNearBaseKey(s), parseEpochSec(s.createdAt), saleNearBuckets);
  }
  let salesAdded = 0;

  for (const s of importedState.sales) {
    const exact = saleExactKey(s);
    const recIdKey = saleReceiptIdentityKey(s);
    const nearBase = saleNearBaseKey(s);
    const epoch = parseEpochSec(s.createdAt);

    if (
      seenSaleExact.has(exact) ||
      (recIdKey && seenSaleReceiptIdentity.has(recIdKey)) ||
      hasNearTimestampMatch(nearBase, epoch, saleNearBuckets)
    ) {
      totalSkipped++;
      continue;
    }

    seenSaleExact.add(exact);
    if (recIdKey) seenSaleReceiptIdentity.add(recIdKey);
    recordNearTimestamp(nearBase, epoch, saleNearBuckets);

    const id = allocateUniqueId(s.id, usedSaleIds);
    const receiptNo = allocateUniqueReceiptNo(s.receiptNo, s.createdAt, id, usedReceiptNos);
    mergedSales.push({ ...cloneData(s), id, receiptNo });
    salesAdded++;
  }

  mergedSales.sort((a, b) => {
    const byDate = (b.createdAt || '').localeCompare(a.createdAt || '');
    return byDate !== 0 ? byDate : (b.id || 0) - (a.id || 0);
  });

  // 6. Expenses (dedup by category+amount+method+note+staffName + createdAt exact or within 3s)
  const mergedExpenses = cloneData(currentState.expenses);
  const usedExpIds = new Set<number>(mergedExpenses.map((e) => e.id).filter((id) => Number.isInteger(id) && id > 0));
  const seenExpExact = new Set<string>();
  const expNearBuckets = new Map<string, number[]>();
  for (const e of mergedExpenses) {
    seenExpExact.add(expenseExactKey(e));
    recordNearTimestamp(expenseBaseKey(e), parseEpochSec(e.createdAt), expNearBuckets);
  }
  let expensesAdded = 0;

  for (const e of importedState.expenses) {
    const exact = expenseExactKey(e);
    const base = expenseBaseKey(e);
    const epoch = parseEpochSec(e.createdAt);
    if (seenExpExact.has(exact) || hasNearTimestampMatch(base, epoch, expNearBuckets)) {
      totalSkipped++;
      continue;
    }
    seenExpExact.add(exact);
    recordNearTimestamp(base, epoch, expNearBuckets);
    const id = allocateUniqueId(e.id, usedExpIds);
    mergedExpenses.push({ ...cloneData(e), id });
    expensesAdded++;
  }

  mergedExpenses.sort((a, b) => {
    const byDate = (b.createdAt || '').localeCompare(a.createdAt || '');
    return byDate !== 0 ? byDate : (b.id || 0) - (a.id || 0);
  });

  // 7. Shifts (dedup by openedAt+openedBy+openingCash)
  const mergedShifts = cloneData(currentState.shifts);
  const usedShiftIds = new Set<number>(mergedShifts.map((sh) => sh.id).filter((id) => Number.isInteger(id) && id > 0));
  const seenShiftKeys = new Set<string>(mergedShifts.map(shiftExactKey));
  let shiftsAdded = 0;

  for (const sh of importedState.shifts) {
    const key = shiftExactKey(sh);
    if (seenShiftKeys.has(key)) {
      totalSkipped++;
      continue;
    }
    seenShiftKeys.add(key);
    const id = allocateUniqueId(sh.id, usedShiftIds);
    mergedShifts.push({ ...cloneData(sh), id });
    shiftsAdded++;
  }

  const addedCounts: BackupItemCounts = {
    sales: salesAdded,
    customers: customersAdded,
    planSubs: planSubsAdded,
    visits: visitsAdded,
    expenses: expensesAdded,
    shifts: shiftsAdded,
    products: productsAdded,
  };

  const mergedState: OfflineDatabaseState = {
    ...cloneData(currentState),
    products: mergedProducts,
    customers: mergedCustomers,
    planSubs: mergedPlanSubs,
    visits: mergedVisits,
    sales: mergedSales,
    expenses: mergedExpenses,
    shifts: mergedShifts,
  };

  return {
    mergedState,
    preview: {
      addedCounts,
      totalAdded: sumBackupItemCounts(addedCounts),
      totalSkipped,
      outboxAdded: 0,
    },
  };
}

export function exportLocalBackupJson(options?: {
  triggerDownload?: boolean;
  now?: Date;
}): ExportBackupResult {
  const now = options?.now ?? new Date();
  const exportedAt = now.toISOString();
  const state = loadOfflineState();
  const envelope = buildEnvelope(state, [], exportedAt);
  const fileName = `study-corner-backup-${formatLocalDateStamp(now)}.json`;

  if (options?.triggerDownload !== false) {
    downloadTextFile(fileName, JSON.stringify(envelope, null, 2), 'application/json;charset=utf-8;');
  }

  saveBackupMeta({
    lastBackupAt: exportedAt,
    lastBackupFileName: fileName,
  });

  const historyEntry: BackupHistoryEntry = {
    id: createEntryId('log', now),
    action: 'downloaded',
    timestamp: exportedAt,
    fileName,
    counts: envelope.counts,
    summary: `${fileName} · ${formatItemCountsSummary(envelope.counts)}`,
  };
  prependBackupHistory(historyEntry);

  return {
    fileName,
    exportedAt,
    counts: envelope.counts,
    envelope,
    historyEntry,
  };
}

export function validateBackupJson(jsonText: string, fileName = 'backup.json'): ValidatedBackup {
  if (!jsonText || !jsonText.trim()) {
    throw new Error('The selected file is empty. Please choose a valid Study Corner .json backup.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('This file is not valid JSON. Please select a Study Corner .json backup file.');
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Invalid backup structure. Expected a Study Corner JSON object.');
  }

  const rawState = 'state' in parsed && parsed.state !== undefined ? parsed.state : parsed;
  if (!isPlainObject(rawState)) {
    throw new Error('Invalid backup file: missing app data state.');
  }

  if (!isPlainObject(rawState.settings)) {
    throw new Error('Invalid Study Corner backup file: missing shop settings.');
  }

  if (
    typeof rawState.settings.shopName !== 'string' ||
    !rawState.settings.shopName.trim() ||
    (!Array.isArray(rawState.settings.tiers) && !Array.isArray(rawState.settings.plans))
  ) {
    throw new Error('Invalid Study Corner backup file: unrecognized shop settings format.');
  }

  if (!Array.isArray(rawState.products)) {
    throw new Error('Invalid Study Corner backup file: missing menu products list.');
  }

  const collectionKeys = ['products', 'customers', 'planSubs', 'visits', 'sales', 'expenses', 'shifts'] as const;
  for (const key of collectionKeys) {
    const val = rawState[key];
    if (val !== undefined) {
      if (!Array.isArray(val) || val.some((entry) => !isPlainObject(entry))) {
        throw new Error(`Invalid Study Corner backup: "${key}" contains corrupted or non-object records.`);
      }
    }
  }

  if (parsed.outbox !== undefined && (!Array.isArray(parsed.outbox) || parsed.outbox.some((o) => !isPlainObject(o)))) {
    throw new Error('Invalid Study Corner backup: "outbox" queue has an invalid format.');
  }

  const currentState = loadOfflineState();
  const normalizedState = normalizeStateForStorage(rawState, currentState);

  const counts = getBackupItemCounts(normalizedState);
  const previewCombine = computeCombinePlan(currentState, normalizedState).preview;

  const exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;

  return {
    fileName,
    exportedAt,
    state: normalizedState,
    // Materialized state already holds all records; never carry queued outbox mutations across devices
    outbox: [],
    counts,
    totalItems: sumBackupItemCounts(counts),
    previewCombine,
  };
}

export function createSafetySnapshot(reason: SafetyCopyReason, now: Date = new Date()): SafetySnapshot {
  const createdAt = now.toISOString();
  const currentState = loadOfflineState();
  const payload = buildEnvelope(currentState, [], createdAt);

  const snapshot: SafetySnapshot = {
    id: createEntryId('snap', now),
    createdAt,
    reason,
    counts: payload.counts,
    payload,
  };

  let nextSnapshots = [snapshot, ...getSafetySnapshots()].slice(0, MAX_SAFETY_SNAPSHOTS);
  let saved = false;

  while (nextSnapshots.length > 0 && !saved) {
    try {
      writeStorageItem(SAFETY_SNAPSHOTS_KEY, JSON.stringify(nextSnapshots), { throwOnQuota: true });
      saved = true;
    } catch {
      if (nextSnapshots.length > 1) {
        nextSnapshots = nextSnapshots.slice(0, nextSnapshots.length - 1);
      } else {
        const qr = nextSnapshots[0].payload.state.settings.qrPhImageUrl;
        if (typeof qr === 'string' && qr.length > 50_000) {
          nextSnapshots[0].payload.state.settings.qrPhImageUrl = DEFAULT_SETTINGS.qrPhImageUrl;
          try {
            writeStorageItem(SAFETY_SNAPSHOTS_KEY, JSON.stringify(nextSnapshots), { throwOnQuota: true });
            saved = true;
            break;
          } catch {
            // fall through
          }
        }
        break;
      }
    }
  }

  prependBackupHistory({
    id: createEntryId('log', new Date(now.getTime() + 1)),
    action: 'safety_copy',
    timestamp: createdAt,
    snapshotId: saved ? snapshot.id : undefined,
    counts: snapshot.counts,
    summary: `${reason} · ${formatItemCountsSummary(snapshot.counts)}`,
  });

  return snapshot;
}

export function combineBackupData(validated: ValidatedBackup, now: Date = new Date()): BackupSyncResult {
  const safetySnapshot = createSafetySnapshot('Before combine', now);

  const currentState = loadOfflineState();
  const { mergedState, preview } = computeCombinePlan(currentState, validated.state);

  saveOfflineState(mergedState);

  const { addedCounts, totalAdded, totalSkipped } = preview;
  const dupNote =
    totalSkipped > 0 ? ` · skipped ${totalSkipped} duplicate${totalSkipped === 1 ? '' : 's'}` : '';
  const summary =
    totalAdded > 0
      ? `Added ${totalAdded} new ${totalAdded === 1 ? 'item' : 'items'} (${formatItemCountsSummary(addedCounts)})${dupNote} from ${validated.fileName}`
      : `No new items added${totalSkipped > 0 ? ` (skipped ${totalSkipped} duplicate${totalSkipped === 1 ? '' : 's'})` : ''} from ${validated.fileName}`;

  const timestamp = new Date(now.getTime() + 2).toISOString();
  const historyEntry: BackupHistoryEntry = {
    id: createEntryId('log', new Date(now.getTime() + 2)),
    action: 'combined',
    timestamp,
    fileName: validated.fileName,
    addedCounts,
    skippedCount: totalSkipped,
    counts: getBackupItemCounts(mergedState),
    summary,
  };
  prependBackupHistory(historyEntry);

  return {
    mode: 'combine',
    state: mergedState,
    safetySnapshot,
    historyEntry,
    summary,
    addedCounts,
    totalAdded,
    totalSkipped,
  };
}

export function replaceBackupData(validated: ValidatedBackup, now: Date = new Date()): BackupSyncResult {
  const safetySnapshot = createSafetySnapshot('Before replace', now);

  const currentState = loadOfflineState();
  const nextState = normalizeStateForStorage(
    validated.state as unknown as Record<string, unknown>,
    currentState
  );
  saveOfflineState(nextState);
  // Clear queued mutations so stale local actions never replay over the replaced state
  setOutboxQueue([]);

  const counts = getBackupItemCounts(nextState);
  const summary = `Replaced local data with ${validated.fileName} (${formatItemCountsSummary(counts)})`;

  const timestamp = new Date(now.getTime() + 2).toISOString();
  const historyEntry: BackupHistoryEntry = {
    id: createEntryId('log', new Date(now.getTime() + 2)),
    action: 'replaced',
    timestamp,
    fileName: validated.fileName,
    counts,
    summary,
  };
  prependBackupHistory(historyEntry);

  return {
    mode: 'replace',
    state: nextState,
    safetySnapshot,
    historyEntry,
    summary,
  };
}

export function restoreSafetySnapshot(snapshotId: string, now: Date = new Date()): BackupSyncResult {
  const target = getSafetySnapshots().find((s) => s.id === snapshotId);
  if (!target) {
    throw new Error('Safety copy is no longer stored on this device.');
  }

  const safetySnapshot = createSafetySnapshot('Before restoring safety copy', now);
  const currentState = loadOfflineState();
  const restoredState = normalizeStateForStorage(
    target.payload.state as unknown as Record<string, unknown>,
    currentState
  );
  saveOfflineState(restoredState);
  // Clear queued mutations so stale local actions never replay over the restored snapshot
  setOutboxQueue([]);

  const counts = getBackupItemCounts(restoredState);
  const summary = `Restored safety copy (${target.reason}) · ${formatItemCountsSummary(counts)}`;
  const timestamp = new Date(now.getTime() + 2).toISOString();

  const historyEntry: BackupHistoryEntry = {
    id: createEntryId('log', new Date(now.getTime() + 2)),
    action: 'restored_safety',
    timestamp,
    snapshotId: target.id,
    counts,
    summary,
  };
  prependBackupHistory(historyEntry);

  return {
    mode: 'restore_safety',
    state: restoredState,
    safetySnapshot,
    historyEntry,
    summary,
  };
}

export function scanLocalDuplicates(): DuplicateScanResult {
  const { removedCounts, totalRemoved } = deduplicateState(loadOfflineState());
  return {
    duplicateCounts: removedCounts,
    totalDuplicates: totalRemoved,
    summary: formatItemCountsSummary(removedCounts),
  };
}

export function cleanupLocalDuplicates(now: Date = new Date()): BackupSyncResult {
  const safetySnapshot = createSafetySnapshot('Before duplicate cleanup', now);
  const currentState = loadOfflineState();
  const { cleanedState, removedCounts, totalRemoved } = deduplicateState(currentState);

  saveOfflineState(cleanedState);

  const summary =
    totalRemoved > 0
      ? `Removed ${totalRemoved} duplicate ${totalRemoved === 1 ? 'item' : 'items'} (${formatItemCountsSummary(removedCounts)})`
      : 'Duplicate scan complete · no duplicates found';

  const timestamp = new Date(now.getTime() + 2).toISOString();
  const historyEntry: BackupHistoryEntry = {
    id: createEntryId('log', new Date(now.getTime() + 2)),
    action: 'cleaned_duplicates',
    timestamp,
    counts: removedCounts,
    summary,
  };
  prependBackupHistory(historyEntry);

  return {
    mode: 'cleanup_duplicates',
    state: cleanedState,
    safetySnapshot,
    historyEntry,
    summary,
    removedCounts,
    totalRemoved,
  };
}

export function downloadSafetySnapshot(snapshotId: string): string {
  const target = getSafetySnapshots().find((s) => s.id === snapshotId);
  if (!target) {
    throw new Error('Safety copy is no longer stored on this device.');
  }
  const fileName = `study-corner-safety-${formatLocalDateStamp(new Date(target.createdAt))}.json`;
  downloadTextFile(fileName, JSON.stringify(target.payload, null, 2), 'application/json;charset=utf-8;');
  return fileName;
}
