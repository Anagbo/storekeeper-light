import { createId } from "../../src/lib/ids.js";
import { lineTotalPesewas } from "../../src/lib/quantity.js";

// Data model 1B builders: valid records in the v15 shape, so a test names only what it is about.
// The id is a fresh UUID v7 each time; pass { id } to keep one across a test.

// A fixed item id for test number n (1 → 00000000-0000-7000-8000-000000000001): UUID v7 in shape,
// the same in every run, and in order (productIdFor(1) sorts before productIdFor(2)). For tests that
// link a sale line to an item, or need two items in a known order.
export function productIdFor(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`productIdFor needs a whole number, got ${n}`);
  return `00000000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

// An item: string id, whole-pesewas price (null = not priced yet, shows Set price; older data used 0
// for the same, and a test may still pass 0 to check that), sold now.
export function product(overrides = {}) {
  const now = Date.now();
  return {
    id: createId(),
    name: "Bread",
    defaultPricePesewas: null,
    unit: "piece",
    trackStock: false,
    active: true,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

// Data model 1F: a stock event as src/db/stock.js writes it. Stock in of one piece of productIdFor(1)
// unless the test says otherwise. `quantity` is a whole signed count (quantity: 3 is 3000, -2 is
// -2000); a test may pass signedQuantityMilli itself. A count needs countedQuantityMilli (and its
// signed difference); an adjustment needs a reason (the default is "damaged"; the others are lost,
// expired, own_use, correction and other, as in STOCK_ADJUST_REASONS). createdAt is now
// unless given.
export function stockEvent(overrides = {}) {
  const { quantity, ...rest } = overrides;
  const kind = rest.kind ?? "in";
  const signedQuantityMilli = rest.signedQuantityMilli ?? (quantity ?? 1) * 1000;
  return {
    id: createId(),
    productId: productIdFor(1),
    kind,
    signedQuantityMilli,
    ...(kind === "adjust" && { reason: "damaged" }),
    note: "",
    createdAt: Date.now(),
    ...rest
  };
}

// Data model 1D: a sale as recordCashSale writes it: a keypad sale paid in cash unless the test says
// otherwise. The money fields follow the method: paymentType or payment_method "momo" is all MoMo,
// "credit" is neither cash nor MoMo (a credit sale also needs its debtId, customerId and
// signedAmountPesewas from the test). `items` is the sale lines as stored in items_json (passed through
// as is; the saleLine() builder comes in 1E). createdAt sets updatedAt unless given.
export function sale(overrides = {}) {
  const { items, ...rest } = overrides;
  const now = rest.createdAt ?? Date.now();
  const amountPesewas = rest.amountPesewas ?? 1000;
  const method = rest.paymentType ?? rest.payment_method ?? "cash";
  return {
    id: createId(),
    type: "sale",
    amountPesewas,
    total_amount: amountPesewas,
    payment_method: method === "credit" ? null : method,
    paymentType: method,
    cashReceivedPesewas: method === "cash" ? amountPesewas : 0,
    momoReceivedPesewas: method === "momo" ? amountPesewas : 0,
    customer_name: "",
    customer_phone: "",
    items_json: JSON.stringify(items ?? []),
    note: "",
    createdAt: now,
    updatedAt: now,
    ...rest
  };
}

// V2-6 (rules_global.undo_cash_sale point 2): the record that undoes a cash sale. It names the sale and
// has no customer, no debt, no signed amount and no lines of its own.
export function saleReversal(original, overrides = {}) {
  const now = overrides.createdAt ?? Date.now();
  const amountPesewas = original.amountPesewas;
  return {
    id: createId(),
    type: "income_reversal",
    reversalOfTransactionId: original.id,
    reversalOf: original.id,
    amountPesewas,
    total_amount: amountPesewas,
    payment_method: "cash",
    items_json: "[]",
    note: "",
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

// Data model 1E: a sale line, the only way tests make one. Three kinds, as the app writes them:
// - an item line (the default): productId, name, quantityMilli, unit, unitPricePesewas, and
//   cost_at_sale_pesewas when the test passes `cost` (a number or null);
// - the "Other amount" line carried from Sell: productId null (subtitle "From Sell" is added);
// - a keypad line (a sale typed on the keypad, no item): pass `totalPesewas` and no unit price; it has
//   no productId, only name, quantityMilli, unit and total_amount.
// The quantity is a whole count (`quantity: 2` is quantityMilli 2000) unless the test passes
// quantityMilli itself (1500 with unit "kg" is 1.5 kg). The unit is "piece" unless given.
// Without { saved: true } an item line is the cart shape (what the screens hold and pass to
// recordCashSale); with it, the stored shape in items_json, which adds total_amount.
export function saleLine(fields = {}, { saved = false } = {}) {
  const { cost, totalPesewas, quantity, ...rest } = fields;
  const name = rest.name ?? "Bread";
  const quantityMilli = rest.quantityMilli ?? (quantity ?? 1) * 1000;
  const unit = rest.unit ?? "piece";
  if (totalPesewas !== undefined && rest.unitPricePesewas === undefined) {
    return { name, quantityMilli, unit, total_amount: totalPesewas, ...rest };
  }
  const productId = rest.productId === undefined ? productIdFor(1) : rest.productId;
  const unitPricePesewas = rest.unitPricePesewas ?? 500;
  return {
    productId,
    name,
    ...(productId === null && name === "Other amount" ? { subtitle: "From Sell" } : {}),
    quantityMilli,
    unit,
    unitPricePesewas,
    ...(saved ? { total_amount: lineTotalPesewas(unitPricePesewas, quantityMilli) } : {}),
    ...(cost !== undefined ? { cost_at_sale_pesewas: cost } : {}),
    ...rest
  };
}

// Data model 1C: a person is found by id only. Two people may share a name; nameLower is a search
// aid, never a key. nameLower follows the name unless the test sets it.
export function person(overrides = {}) {
  const now = Date.now();
  const name = overrides.name ?? "Ama";
  return {
    id: createId(),
    name,
    nameLower: name.trim().toLowerCase(),
    phone: "",
    ghanaCardNumber: "",
    totalDebtPesewas: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

// Data model 1D: a supplier is found by id only, as a person is (1C). Two suppliers may share a name;
// nameLower follows the name unless the test sets it.
export function supplier(overrides = {}) {
  const now = Date.now();
  const name = overrides.name ?? "Yaw Wholesale";
  return {
    id: createId(),
    name,
    nameLower: name.trim().toLowerCase(),
    phone: "",
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

// The fields a record about a person copies from that person: the id, and the name and phone as
// display copies (what they were when the record was saved).
function personFields(who) {
  if (!who) return {};
  return {
    customerId: who.id,
    customerName: who.name,
    customer_name: who.name,
    phone: who.phone ?? "",
    customer_phone: who.phone ?? ""
  };
}

// A debt (the agreement) always carries customerId. Pass the person as the second argument to take
// the id, name and phone from them; without one the debt gets a fresh customerId (a person the test
// does not need to see).
export function debt(overrides = {}, who = null) {
  const now = Date.now();
  const amountPesewas = overrides.amountPesewas ?? 1000;
  const record = {
    id: createId(),
    customerId: createId(),
    customerName: "Ama",
    customer_name: overrides.customerName ?? "Ama",
    phone: "",
    customer_phone: "",
    ghanaCardNumber: "",
    status: "unpaid",
    amountPesewas,
    note: "",
    dueDate: "",
    isInstallmentPlan: false,
    installmentAmount: 0,
    frequency: "",
    nextDueDate: "",
    installmentsRemaining: 0,
    totalInstallments: 0,
    installmentPaymentCarryPesewas: 0,
    signatureRequired: false,
    createdAt: now,
    updatedAt: now,
    ...personFields(who),
    ...overrides
  };
  if (overrides.customerName !== undefined && overrides.customer_name === undefined) record.customer_name = overrides.customerName;
  return record;
}

// Data model 1D: a debt's balance is derived from events. A test that seeds a debt record adds this
// event too: an Add to debt for the debt's amount, so recomputeDebtCache and the consistency check give
// the same balance as the seeded cache.
export function openingCredit(onDebt, overrides = {}) {
  const amountPesewas = overrides.signedAmountPesewas ?? onDebt.amountPesewas ?? 0;
  return {
    id: createId(),
    type: "manual_debt",
    customerId: onDebt.customerId,
    debtId: onDebt.id,
    customer_name: onDebt.customerName ?? onDebt.customer_name ?? "Ama",
    amountPesewas: 0,
    total_amount: 0,
    creditExtendedPesewas: amountPesewas,
    signedAmountPesewas: amountPesewas,
    signatureRequired: false,
    note: onDebt.note ?? "",
    items_json: "[]",
    createdAt: onDebt.createdAt ?? Date.now(),
    updatedAt: onDebt.createdAt ?? Date.now(),
    ...overrides
  };
}

// A payment against a debt: debtId and customerId from the debt unless the test sets them.
export function payment(overrides = {}, onDebt = null) {
  const now = Date.now();
  return {
    id: createId(),
    customerId: onDebt?.customerId ?? createId(),
    debtId: onDebt?.id ?? createId(),
    amountPesewas: 500,
    paymentMethod: "cash",
    customer_name: onDebt?.customerName ?? "Ama",
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}
