export interface DayHours {
  open: number;
  close: number;
}

export interface ShortStayRule {
  upToMinutes: number;
  nonMember: number;
  member: number;
}

export interface RateTier {
  maxHours: number;
  label: string;
  nonMember: number; // in whole PHP pesos
  member: number;    // in whole PHP pesos
}

export interface PlanRate {
  type: 'weekly' | 'semi_month' | 'monthly';
  label: string;
  days: number;
  nonMember: number;
  member: number;
}

export interface Product {
  id: string;
  name: string;
  category: 'iced_coffee' | 'non_coffee' | 'lunch_dinner' | 'retail' | 'other';
  price: number;
  active: number;
  imageUrl?: string | null;
}

export interface Material {
  id: string;
  name: string;
  unit: string;
  lowAt: number;
  stock: number;
  status: StockStatus;
}

export type StockStatus = 'ok' | 'low' | 'out';

export interface MaterialUsage {
  id: string;
  productId: string;
  materialId: string;
  qty: number;
}

export interface InventoryData {
  materials: Material[];
  usage: MaterialUsage[];
  productStatus: Record<string, StockStatus>;
}

export interface Customer {
  id: string;
  name: string;
  memberCardNo: string | null;
  isMember: number; // 1 or 0
  phone: string | null;
  createdAt: string;
  studentNo?: string | null;
  email?: string | null;
  school?: string | null;
  suggestions?: string | null;
  formRow?: number | null;
}

export interface PlanSub {
  id: string;
  customerId: string;
  customerName: string;
  planType: 'weekly' | 'semi_month' | 'monthly';
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  price: number;
  isMember: number;
  active: number;
}

export interface VisitFoodItem {
  id: string;
  visitId: string;
  productId: string;
  itemName: string;
  qty: number;
  unitPrice: number;
  amount: number;
}

export interface Visit {
  id: string;
  customerId: string | null;
  customerName: string;
  memberCardNo: string | null;
  isMember: number;
  planSubId: string | null;
  timeIn: string;  // ISO string
  timeOut: string | null;
  status: 'active' | 'checked_out' | 'cancelled';
  notes: string | null;
  foodItems: VisitFoodItem[];
}

export interface PaymentInput {
  method: 'cash' | 'card' | 'qrph';
  amount: number;
  tendered?: number;
  refNo?: string;
}

export interface SaleLine {
  id?: string;
  saleId?: string;
  type: 'time' | 'plan' | 'membership' | 'food' | 'room' | 'other';
  item: string;
  qty: number;
  unitPrice: number;
  amount: number;
  productId?: string;
}

export interface SaleRecord {
  id: string;
  receiptNo: string;
  createdAt: string;
  staffName: string;
  customerName: string;
  isMember: number;
  minutesStayed: number;
  subtotal: number;
  discount: number;
  total: number;
  status: 'paid' | 'void';
  lines: SaleLine[];
  payments: PaymentInput[];
}

export interface ExpenseRecord {
  id: string;
  createdAt: string;
  category: string;
  amount: number;
  method: 'cash' | 'card' | 'qrph' | 'bank';
  note: string;
  staffName: string;
}

export interface ShiftRecord {
  id: string;
  openedAt: string;
  closedAt: string | null;
  openedBy: string;
  closedBy: string | null;
  openingCash: number;
  countedCash: number | null;
  expectedCash: number | null;
  notes: string | null;
}

export interface AppSettings {
  shopName: string;
  branchName: string;
  address: string;
  openHour: number;
  closeHour: number;
  weeklyHours: DayHours[];
  shortStayRules: ShortStayRule[];
  membershipCardPrice: number;
  qrPhImageUrl: string;
  backupFolder: string;
  tiers: RateTier[];
  plans: PlanRate[];
  roomRates: RoomRates;
}

export interface RoomTier {
  minHours: number;
  maxHours: number;
  price: number;
  includedPax: number;
  extraPerPax: number;
}

export interface RoomRates {
  tiers: RoomTier[];
  maxPax: number;
  extensionPerHour: number;
  /** How a new booking's suggested downpayment is worked out. */
  downpaymentMode: 'flat' | 'percent';
  /** Flat suggestion (₱); staff can take any amount up to the room total. */
  downpaymentDefault: number;
  /** Percent-of-total suggestion. */
  downpaymentPct: number;
  refundPct: number;
}

export type RoomStatus = 'pending' | 'reserved' | 'in_use' | 'done' | 'cancelled';

export interface RoomCharge {
  id: string;
  bookingId: string;
  label: string;
  amount: number;
}

export interface RoomBooking {
  id: string;
  customerName: string;
  contact: string | null;
  pax: number;
  startAt: string; // YYYY-MM-DDTHH:mm, Manila time
  endAt: string;
  status: RoomStatus;
  total: number;
  downpayment: number;
  paid: number;
  notes: string | null;
  createdAt: string;
  extensionHours: number;
  charges: RoomCharge[];
  chargesTotal: number;
  extensionFee: number;
  grandTotal: number;
  balance: number;
  refundIfCancelled: number;
}

export interface RoomQuote {
  hours: number;
  tierMinHours: number;
  tierMaxHours: number;
  base: number;
  includedPax: number;
  extraPax: number;
  extraPaxCharge: number;
  total: number;
  downpayment: number;
}

export interface RoomBookingInput {
  id?: string;
  customerName: string;
  contact?: string;
  pax: number;
  startAt: string;
  endAt: string;
  notes?: string;
  /** What staff chose to ask for; left out, the default applies. */
  downpayment?: number;
}
