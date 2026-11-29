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
  category: 'iced_coffee' | 'non_coffee' | 'lunch_dinner' | 'other';
  price: number;
  active: number;
}

export interface Customer {
  id: string;
  name: string;
  memberCardNo: string | null;
  isMember: number; // 1 or 0
  phone: string | null;
  createdAt: string;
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
  type: 'time' | 'plan' | 'membership' | 'food';
  item: string;
  qty: number;
  unitPrice: number;
  amount: number;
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
}
