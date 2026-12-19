// The body of a withEdgeApp seed (put in the page as text, so it uses nothing from outside itself).
// 20,000 sales of 3 lines over 200 days, 200 items, 2,000 deliveries (as stockFaredEdge). The sales are of the
// first 150 items only, so 50 items were never sold.
// people: for Customers and sellers, on top of the numbers above and changing none of them: every sale above gets
// one of three sellers; 500 customers, the first 400 with an open debt of 5 credit sales less 2 collections; and
// 800 spendings and supplier payments over the same 200 days.
// moreDebtors: with people, that many customers more, each with an open debt of 3 credit sales less 1 collection
// (1,600 makes 2,000 customers who owe).
export async function seedLargeShop({ people = false, moreDebtors = 0 } = {}) {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const database = currentShopDatabase();
  const day = 86_400_000;
  const today = new Date().setHours(0, 0, 0, 0);
  const dayStart = (daysBack) => new Date(today - daysBack * day + day / 2).setHours(0, 0, 0, 0);
  const envelope = { shopId, deviceId: "seed-device", actorId: "seed-seller", v: 1 };
  const stockEvents = Array.from({ length: 2_000 }, (_, index) => ({
    ...envelope, id: `stock-${index}`, productId: `item-${index % 200}`, kind: "in", signedQuantityMilli: 60_000, unitCostPesewas: 300,
    createdAt: dayStart((9 - Math.floor(index / 200)) * 22), note: ""
  }));
  const transactions = Array.from({ length: 20_000 }, (_, index) => {
    const createdAt = dayStart(199 - Math.floor(index / 100)) + (1 + (index % 100)) * 1_000;
    const lines = [0, 1, 2].map((offset) => ({
      productId: `item-${(index * 3 + offset) % 150}`, name: "Item", unit: "piece", quantityMilli: 1_000,
      unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300, stockBeforeMilli: 250_000, soldBelowZero: false
    }));
    return {
      ...envelope, id: `sale-${index}`, type: "sale", createdAt, updatedAt: createdAt,
      amountPesewas: 1_500, total_amount: 1_500, payment_method: "cash", paymentType: "cash",
      cashReceivedPesewas: 1_500, momoReceivedPesewas: 0, customer_name: "", customer_phone: "",
      items_json: JSON.stringify(lines), note: ""
    };
  });
  const products = Array.from({ length: 200 }, (_, index) => ({
    ...envelope, id: `item-${index}`, name: `Item ${index + 1}`, active: true, trackStock: true, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: 200_000, createdAt: dayStart(201), updatedAt: dayStart(201)
  }));
  await database.transaction("rw", database.products, database.transactions, database.stockEvents, async () => {
    await database.products.bulkAdd(products);
    await database.transactions.bulkAdd(transactions);
    await database.stockEvents.bulkAdd(stockEvents);
  });
  if (!people) return;

  const sellers = ["seed-seller-a", "seed-seller-b", "seed-seller-c"];
  // The names the phone keeps for them, so Sales by seller has three rows.
  await database.syncState.put({ key: "staffNames", staff: sellers.map((userId, index) => ({ userId, name: `Seller ${index + 1}` })) });
  const at = (index, count) => dayStart(199 - Math.floor((index * 200) / count)) + (1 + (index % 100)) * 1_000 + 500;
  const stamp = (createdAt) => ({ ...envelope, createdAt, updatedAt: createdAt });
  const customers = Array.from({ length: 500 }, (_, index) => ({
    ...stamp(dayStart(201)), id: `customer-${index}`, name: `Customer ${index + 1}`, nameLower: `customer ${index + 1}`, phone: "",
    totalDebtPesewas: index < 400 ? 7_000 : 0
  }));
  const debts = Array.from({ length: 400 }, (_, index) => ({
    ...stamp(dayStart(201)), id: `debt-${index}`, customerId: `customer-${index}`, status: "unpaid", amountPesewas: 7_000, note: ""
  }));
  const credit = Array.from({ length: 2_000 }, (_, index) => ({
    ...stamp(at(index, 2_000)), id: `credit-${index}`, type: "installment_sale", customerId: `customer-${index % 400}`, debtId: `debt-${index % 400}`,
    soldBy: sellers[index % 3], amountPesewas: 3_000, total_amount: 3_000, payment_method: "cash", paymentType: "credit",
    cashReceivedPesewas: 1_000, momoReceivedPesewas: 0, creditExtendedPesewas: 2_000, signedAmountPesewas: 2_000, items_json: "[]", note: ""
  }));
  const collections = Array.from({ length: 800 }, (_, index) => ({
    ...stamp(at(index, 800)), id: `collect-${index}`, type: "income", collectionType: "debt_collection", collectionId: `collection-${index}`,
    customerId: `customer-${index % 400}`, debtId: `debt-${index % 400}`, soldBy: sellers[index % 3],
    amountPesewas: 1_500, total_amount: 1_500, payment_method: "cash", items_json: "[]", note: ""
  }));
  const payments = collections.map((collection, index) => ({
    ...stamp(collection.createdAt), id: `payment-${index}`, customerId: collection.customerId, debtId: collection.debtId,
    amountPesewas: 1_500, signedAmountPesewas: -1_500, paymentMethod: "cash", transactionId: collection.id
  }));
  for (let index = 0; index < moreDebtors; index += 1) {
    const who = { customerId: `debtor-${index}`, debtId: `owed-${index}` };
    customers.push({ ...stamp(dayStart(201)), id: who.customerId, name: `Debtor ${index + 1}`, nameLower: `debtor ${index + 1}`, phone: "", totalDebtPesewas: 4_500 });
    debts.push({ ...stamp(dayStart(201)), id: who.debtId, customerId: who.customerId, status: "unpaid", amountPesewas: 4_500, note: "" });
    for (let sale = 0; sale < 3; sale += 1) {
      credit.push({ ...credit[0], ...stamp(at(index + sale * moreDebtors, 3 * moreDebtors)), ...who, id: `owed-credit-${index}-${sale}`, soldBy: sellers[index % 3] });
    }
    const collection = { ...collections[0], ...stamp(at(index + 2 * moreDebtors, 3 * moreDebtors) + 250), ...who, id: `owed-collect-${index}`, collectionId: `owed-collection-${index}`, soldBy: sellers[index % 3] };
    collections.push(collection);
    payments.push({ ...payments[0], ...stamp(collection.createdAt), ...who, id: `owed-payment-${index}`, transactionId: collection.id });
  }
  const categories = ["stock", "transport", "rent", "utilities", "refund", "other"];
  const spending = Array.from({ length: 800 }, (_, index) => ({
    ...stamp(at(index, 800) + 250), id: `spent-${index}`, payment_method: "cash", amountPesewas: 2_000, total_amount: 2_000, note: "",
    ...(index % 8 === 0 ? { type: "supplier_payment", supplierId: "seed-supplier" } : { type: "expense", category: categories[index % 6] })
  }));
  await database.transaction("rw", database.customers, database.debts, database.transactions, database.payments, async () => {
    await database.customers.bulkAdd(customers);
    await database.debts.bulkAdd(debts);
    await database.transactions.toCollection().modify((sale) => { sale.soldBy = sellers[Number(sale.id.split("-")[1]) % 3]; });
    await database.transactions.bulkAdd([...credit, ...collections, ...spending]);
    await database.payments.bulkAdd(payments);
  });
}
