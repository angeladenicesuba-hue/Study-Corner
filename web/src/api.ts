import { invoke } from '@tauri-apps/api/core';
import {
  AppSettings,
  Customer,
  ExpenseRecord,
  InventoryData,
  Material,
  PaymentInput,
  PlanSub,
  Product,
  RoomBooking,
  RoomBookingInput,
  RoomQuote,
  SaleLine,
  SaleRecord,
  ShiftRecord,
  Visit,
} from '@shared/types';
import type { RoomPlan } from '@shared/roomSteps';

export interface BootstrapData {
  settings: AppSettings;
  products: Product[];
  activeVisits: Visit[];
  customers: Customer[];
  planSubs: PlanSub[];
  currentShift: ShiftRecord | null;
}

export interface LedgerResponse {
  period: string;
  grossSales: number;
  totalDiscounts: number;
  totalExpenses: number;
  netIncome: number;
  byCategory: { time: number; plan: number; membership: number; food: number; room: number; other: number };
  byPayment: { cash: number; card: number; qrph: number };
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  currentShift: ShiftRecord | null;
}

export interface SyncStatus {
  pendingCount: number;
  lastSyncAt: string | null;
  sheetConfigured: boolean;
}

export interface SheetStatus {
  configured: boolean;
  url: string | null;
  hasPin: boolean;
  unlocked: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  pendingCount: number;
  duplicateCount: number;
  stale: boolean;
  formTab: string | null;
  formUrl: string | null;
  formStartRow: number;
  formRowSeen: number;
  hasFormTrigger: boolean | null;
  tabs: string[];
}

export interface SheetPreview {
  headers: string[];
  rows: string[][];
  resolvedTab?: string;
}

export interface CustomerInput {
  id?: string;
  name: string;
  memberCardNo?: string | null;
  isMember?: boolean;
  phone?: string | null;
  email?: string;
  school?: string;
  suggestions?: string;
}

export interface StudentHit extends Customer {
  studentNo?: string | null;
  email?: string | null;
  school?: string | null;
}

export interface DuplicateItem {
  id: string;
  source: 'form' | 'device';
  fields: {
    fullName: string;
    mobile: string;
    email: string;
    school: string;
    memberCardNo: string;
  };
  candidates: StudentHit[];
}

export type DuplicateAction = 'link' | 'new' | 'dismiss';

export interface CheckoutPreview {
  visit: Visit;
  timeOutIso: string;
  minutesStayed: number;
  hoursBilled: number;
  tierLabel: string;
  timeCharge: number;
  lines: SaleLine[];
  subtotal: number;
}

export interface RoomSaleResult {
  booking: RoomBooking;
  sale: SaleRecord | null;
}

export type RoomHours = Record<string, { open: number; close: number }>;

export type TimeInInput = {
  customerId?: string | null;
  customerName: string;
  memberCardNo?: string | null;
  isMember?: boolean;
  planSubId?: string | null;
  notes?: string | null;
  allowOutsideHours?: boolean;
};

export type RecordSaleInput = {
  visitId?: string;
  timeOutIso?: string;
  staffName: string;
  customerName: string;
  isMember: boolean;
  minutesStayed?: number;
  lines: SaleLine[];
  discount?: number;
  payments: PaymentInput[];
  newMembership?: {
    customerId?: string;
    customerName: string;
    memberCardNo: string;
    phone?: string;
  };
  newPlan?: {
    customerId?: string;
    customerName: string;
    isMember: boolean;
    planType: 'weekly' | 'semi_month' | 'monthly';
    startDate: string;
    days: number;
    price: number;
  };
};

export interface BackupFile {
  name: string;
  bytes: number;
  savedAt: string;
}

// Rust commands reject with a plain string; wrap it so `err.message` works in the UI.
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export const api = {
  getBootstrap: () => call<BootstrapData>('get_bootstrap'),

  timeIn: (input: TimeInInput) => call<Visit>('time_in', { input }),

  addFoodToVisit: (visitId: string, productId: string, qty: number) =>
    call<Visit>('add_food_to_visit', { visitId, productId, qty }),

  removeFoodFromVisit: (visitId: string, itemId: string) =>
    call<Visit>('remove_food_from_visit', { visitId, itemId }),

  previewCheckout: (visitId: string) => call<CheckoutPreview>('preview_checkout', { visitId }),

  recordSale: (input: RecordSaleInput) => call<SaleRecord>('record_sale', { input }),

  addExpense: (input: {
    category: string;
    amount: number;
    method: 'cash' | 'card' | 'qrph' | 'bank';
    note: string;
    staffName: string;
  }) => call<ExpenseRecord>('add_expense', { input }),

  getLedger: (period?: string) => call<LedgerResponse>('get_ledger', { period }),

  openShift: (openedBy: string, openingCash: number) =>
    call<ShiftRecord>('open_shift', { openedBy, openingCash }),

  closeShift: (closedBy: string, countedCash: number, notes?: string) =>
    call<{ shift: ShiftRecord }>('close_shift', { closedBy, countedCash, notes }),

  saveProduct: (input: {
    id?: string;
    name: string;
    category: string;
    price: number;
    active?: number;
    /** undefined keeps the picture, '' removes it */
    imageUrl?: string;
  }) => call<Product>('save_product', { input }),

  removeProduct: (id: string) => call<{ removed: string }>('remove_product', { id }),

  deleteStudent: (id: string) => call<{ removed: string }>('delete_student', { id }),
  deleteSale: (id: string) => call<{ removed: string }>('delete_sale', { id }),
  deleteExpense: (id: string) => call<{ removed: string }>('delete_expense', { id }),
  restoreDeleted: (kind: 'student' | 'expense' | 'sale', id: string) => call<{ restored: string }>('restore_deleted', { kind, id }),

  listBackups: () => call<BackupFile[]>('list_backups'),
  backupNow: () => call<BackupFile[]>('backup_now'),
  restoreBackup: (name: string) =>
    call<{ restored: string; safetyCopy: string; backups: BackupFile[] }>('restore_backup', { name }),
  exportBackup: (name: string) => call<{ path: string }>('export_backup', { name }),

  addCustomItemToVisit: (visitId: string, label: string, amount: number) =>
    call<Visit>('add_custom_item_to_visit', { visitId, label, amount }),

  listInventory: () => call<InventoryData>('list_inventory'),
  saveMaterial: (input: { id?: string; name: string; unit?: string; lowAt?: number }) =>
    call<Material>('save_material', { input }),
  removeMaterial: (id: string) => call<{ removed: string }>('remove_material', { id }),
  setProductMaterials: (productId: string, items: Array<{ materialId: string; qty: number }>) =>
    call<InventoryData>('set_product_materials', { productId, items }),
  restockMaterial: (input: {
    materialId: string;
    qty: number;
    cost?: number;
    method?: 'cash' | 'card' | 'qrph' | 'bank';
    note?: string;
    staffName: string;
  }) => call<InventoryData>('restock_material', { input }),
  countMaterial: (materialId: string, counted: number, note: string | undefined, staffName: string) =>
    call<InventoryData>('count_material', { materialId, counted, note, staffName }),

  saveCustomer: (input: CustomerInput) => call<Customer>('save_customer', { input }),

  saveSettings: (input: Partial<AppSettings>) => call<AppSettings>('save_settings', { input }),

  uploadQrPh: (dataUrl: string) => call<AppSettings>('upload_qr_ph', { dataUrl }),

  exportCsv: (kind: 'sales' | 'payments' | 'expenses', period: string) =>
    call<{ filename: string; content: string }>('export_csv', { kind, period }),

  syncStatus: () => call<SyncStatus>('sync_status'),

  sheetStatus: () => call<SheetStatus>('sheet_status'),
  sheetSetPin: (pin: string) => call<SheetStatus>('sheet_set_pin', { pin }),
  sheetUnlock: (pin: string) => call<SheetStatus>('sheet_unlock', { pin }),
  sheetLock: () => call<SheetStatus>('sheet_lock'),
  sheetResetPin: (token: string, newPin: string) =>
    call<SheetStatus>('sheet_reset_pin', { token, newPin }),
  sheetConnect: (url: string, token: string, startRow?: number | null) =>
    call<SheetStatus>('sheet_connect', { url, token, startRow: startRow ?? null }),
  sheetConfigure: (startRow?: number | null, formTab?: string | null) =>
    call<SheetStatus>('sheet_configure', { startRow: startRow ?? null, formTab: formTab ?? null }),
  sheetSetupForm: (
    createForm: boolean,
    formStartRow?: number | null,
    formTitle?: string | null,
    forceNew?: boolean | null
  ) =>
    call<SheetStatus>('sheet_setup_form', {
      createForm,
      formStartRow: formStartRow ?? null,
      formTitle: formTitle ?? null,
      forceNew: forceNew ?? null,
    }),
  sheetDisconnect: () => call<SheetStatus>('sheet_disconnect'),
  syncNow: () => call<SheetStatus>('sync_now'),
  sheetPreview: (tab: string) => call<SheetPreview>('sheet_preview', { tab }),
  searchStudents: (query: string, limit = 6) =>
    call<StudentHit[]>('search_students', { query, limit }),
  listDuplicates: () => call<DuplicateItem[]>('list_duplicates'),
  resolveDuplicate: (id: string, action: DuplicateAction, studentId?: string) =>
    call<DuplicateItem[]>('resolve_duplicate', { id, action, studentId }),

  listRoomBookings: (from: string, to: string) =>
    call<{ bookings: RoomBooking[]; hours: RoomHours }>('list_room_bookings', { from, to }),
  quoteRoomBooking: (input: RoomBookingInput) => call<RoomQuote>('quote_room_booking', { input }),
  planRoom: (date: string, start: string | undefined, pax: number, excludeId?: string) =>
    call<RoomPlan>('plan_room', { date, start, pax, excludeId }),
  createRoomBooking: (input: RoomBookingInput) => call<RoomBooking>('create_room_booking', { input }),
  updateRoomBooking: (id: string, input: RoomBookingInput) =>
    call<RoomBooking>('update_room_booking', { id, input }),
  payRoomDownpayment: (id: string, amount: number, payments: PaymentInput[], staffName: string) =>
    call<RoomSaleResult>('pay_room_downpayment', { id, amount, payments, staffName }),
  startRoomBooking: (id: string) => call<RoomBooking>('start_room_booking', { id }),
  extendRoomBooking: (id: string, hours: number) => call<RoomBooking>('extend_room_booking', { id, hours }),
  addRoomCharge: (bookingId: string, label: string, amount: number) =>
    call<RoomBooking>('add_room_charge', { bookingId, label, amount }),
  removeRoomCharge: (chargeId: string) => call<RoomBooking>('remove_room_charge', { chargeId }),
  checkoutRoomBooking: (id: string, payments: PaymentInput[], discount: number | undefined, staffName: string) =>
    call<RoomSaleResult>('checkout_room_booking', { id, payments, discount, staffName }),
  cancelRoomBooking: (id: string, staffName: string) =>
    call<{ booking: RoomBooking; refund: number }>('cancel_room_booking', { id, staffName }),

  importStatus: () => call<{ done: boolean }>('import_status'),

  importLocalStorage: (stateJson: string, outboxJson: string | null) =>
    call<unknown>('import_local_storage', { stateJson, outboxJson }),
};
