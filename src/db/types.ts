// The types the app writes today (1H-1). Restore also accepts older names (backup.js TRANSACTION_TYPES).
export type TransactionType = "sale" | "installment_sale" | "installment_addon" | "manual_debt" | "debt_adjustment" | "income" | "income_reversal" | "expense" | "supplier_payment";
export type PaymentMethod = "cash" | "momo";
export type MomoMethod = "direct" | "paystack";
export type MomoVerification = "merchant_confirmed" | "verified";
export type DraftSaleStatus = "draft" | "committed" | "cancelled";
export type PlanPaymentMethod = "cash" | "momo_direct" | "momo_paystack";
export type PlanPaymentStatus = "waiting" | "confirmed" | "failed" | "reversed";
export type DebtStatus = "unpaid" | "paid";
export type SyncStatus = "pending" | "synced";

export interface Product {
  id: string;
  name: string;
  // null = not priced yet (older data may hold 0 for the same; read it through src/lib/itemPrice.js).
  defaultPricePesewas: number | null;
  unit: string;
  category: string;
  // Data model 1F: stock is kept only when trackStock is true; onHandMilli is a cache (stock.js).
  trackStock: boolean;
  onHandMilli?: number;
  // At or below this the item is low; null or absent = no warning.
  lowStockAtMilli?: number | null;
  // Hides the item from Sell; removal is deletedAt (1H-1).
  active: boolean;
  createdAt: number;
  deletedAt: number | null;
  synced: boolean;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export type StockEventKind = "in" | "count" | "adjust";
export type StockAdjustReason = "damaged" | "lost" | "expired" | "correction" | "other";

// Data model 1F: an event (envelope fields as every event), never edited.
export interface StockEvent {
  id: string;
  productId: string;
  kind: StockEventKind;
  signedQuantityMilli: number;
  countedQuantityMilli?: number;
  reason?: StockAdjustReason;
  supplierId?: string;
  unitCostPesewas?: number;
  note: string;
  reversalOf?: string;
  createdAt: number;
}

export interface Transaction {
  id: string;
  customerId?: string;
  supplierId?: string;
  paymentId?: string;
  debtId?: string;
  type: TransactionType;
  amountPesewas?: number;
  total_amount: number;
  payment_method: PaymentMethod | null;
  paymentType?: string;
  dueDate?: string;
  collectionId?: string;
  collectionType?: "debt_collection" | "debt_collection_reversal";
  // The part paid at the time of an Add to debt (income): Money in, not Paid back.
  paymentKind?: "paid_when_added";
  reversalOfCollectionId?: string;
  reversalOfTransactionId?: string;
  reasonCode?: string;
  reasonNote?: string;
  debtBefore?: Partial<Debt>;
  debtAfter?: Partial<Debt>;
  installmentPaymentPesewas?: number;
  cashReceivedPesewas?: number;
  momoReceivedPesewas?: number;
  creditExtendedPesewas?: number;
  creditSaleGrossPesewas?: number;
  addonAmountPesewas?: number;
  paidAmountPesewas?: number;
  owedAmountPesewas?: number;
  payBy?: string;
  category?: string;
  customer_name: string;
  customer_phone: string;
  items_json: string;
  synced: boolean;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface Debt {
  id: string;
  customerId?: string;
  amountPesewas?: number;
  dueDate?: string;
  // Cache (delta fix 11, recomputeDebtCache): plan terms (installmentAmount > 0) and a balance above zero.
  isInstallmentPlan?: boolean;
  installmentAmount?: number;
  frequency?: string;
  // Plan start (1H-2): with the terms above, all the plan progress is derived from.
  planStartDueDate?: string;
  planStartCarryPesewas?: number;
  planStartedAt?: number;
  planStartAfterId?: string;
  // Caches (derivePlanProgress via recomputeDebtCache).
  nextDueDate?: string;
  installmentsRemaining?: number;
  totalInstallments?: number;
  installmentPaymentCarryPesewas?: number;
  customer_name: string;
  customer_phone: string;
  status: DebtStatus;
  synced: boolean;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface Payment {
  id: string;
  customerId?: string;
  debtId: string | null;
  transactionId?: string;
  collectionId?: string;
  collectionType?: "debt_collection";
  amountPesewas: number;
  paymentMethod: PaymentMethod;
  createdAt: number;
  updatedAt: number;
  mode?: "cash" | "momo" | "owe";
  momoMethod?: MomoMethod;
  verification?: MomoVerification;
  reference?: string;
  // Amount confirmed on 62 for the MoMo part, next to amountPesewas (they differ if it was lowered).
  momoConfirmedPesewas?: number;
}

export interface DraftSale {
  id: string;
  parts: Array<{
    mode: "cash" | "momo" | "owe";
    amount: number;
    momoMethod?: MomoMethod;
    verification?: MomoVerification;
    reference?: string;
  }>;
  total: number;
  flow: string;
  status: DraftSaleStatus;
  createdAt: number;
  updatedAt: number;
}

export interface PlanPayment {
  id: string;
  planId: string;
  method: PlanPaymentMethod;
  amountPesewas: number;
  reference: string;
  status: PlanPaymentStatus;
  confirmedBy: string;
  createdAt: number;
  originalPaymentId?: string;
}

export interface Customer {
  id: string;
  name: string;
  nameLower: string;
  phone: string;
  totalDebtPesewas: number;
  createdAt: number;
  updatedAt: number;
}

export interface Supplier {
  id: string;
  name: string;
  nameLower: string;
  phone: string;
  createdAt: number;
  updatedAt: number;
}
