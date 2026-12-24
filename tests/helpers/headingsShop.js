// The shop behind the Edge tests of the lists with column headings (columnHeadingsEdge, tableChecksEdge).
// A name of 40 characters, for an item, a customer and a seller.
export const LONG = "Nana Akosua Perfumed Long Grain Rice 5kg";

// Runs in the page (withEdgeApp seeds). big: the biggest amount of the shop, in pesewas.
export async function seedLists(name, big) {
  const { recordStockArrived, recordStockAdjust } = await import("./src/db/stock.js");
  const { recordDebtCollection } = await import("./src/db/debts.js");
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const now = Date.now();
  const day = 86_400_000;
  const items = [];
  // Two deliveries today of the long name and of Soap; 1 Soap is lost, so the table of the Stock page has its Lost.
  for (const [itemName, price] of [[name, big], ["Soap", 600], ["Milk", 500], ["Tea", 400]]) {
    const counts = price > 500;
    const item = await createProduct({ name: itemName, pricePesewas: price, ...(counts ? { stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } } : {}) });
    for (const units of counts ? [5, 6] : []) await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas: 100 }], now });
    if (itemName === "Soap") await recordStockAdjust({ productId: item.id, signedQuantityMilli: -1000, reason: "damaged", now });
    items.push([item, price]);
  }
  const saleItems = items.map(([item, price]) => ({ productId: item.id, name: item.name, unit: "piece", quantityMilli: 1000, unitPricePesewas: price, total_amount: price }));
  await recordCashSale({ amountPesewas: saleItems.reduce((sum, line) => sum + line.total_amount, 0), attemptId: "heads", now, saleItems });
  // Delivered 40 days ago: two never sold (Not sold in 30 days), two sold on three days with 3 days left (Running out soon).
  for (const [itemName, unit, sells] of [["Golden Harvest Parboiled Rice Family 5kg", "piece", 0], ["Cooking oil", "bottle", 0], ["Sunlight Washing Powder Lemon Fresh 500g", "piece", 3], ["Sugar", "kg", 3]]) {
    const item = await createProduct({ name: itemName, pricePesewas: 500, stock: { trackStock: true, unit, countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10_000, unitCostPesewas: 100 }], now: now - 40 * day });
    for (let back = sells; back > 0; back -= 1) {
      await recordCashSale({ amountPesewas: 1500, attemptId: `${itemName}-${back}`, now: now - back * day, saleItems: [{ productId: item.id, name: itemName, unit, quantityMilli: 3000, unitPricePesewas: 500, total_amount: 1500 }] });
    }
  }
  // Five people in two ranges; the first two have paid half today. The first has the long name and amounts, the last a
  // word of 12 letters, the longest that has to stay whole (point 11).
  for (const [who, amountPesewas, back] of [[name, big * 2, 101], ["Akosua", 18_000, 100], ["Nana Akosua", 4500, 3], ["Kwabena Mensah", 1500, 3], ["Christabella", 1000, 3]]) {
    const { debtId } = await recordCreditSale({ name: who, amountPesewas, creditReason: "Rice", now: now - back * day });
    if (back > 90) await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: amountPesewas / 2 }], now });
  }
  const database = currentShopDatabase();
  await database.syncState.put({ key: "staffNames", staff: [{ userId: "s-1", name }, { userId: "s-2", name: "Christabella" }] });
  const sold = (id, soldBy, amountPesewas) => ({ shopId, deviceId: "seed", actorId: "seed-phone", v: 1, id, createdAt: now, updatedAt: now, total_amount: amountPesewas, payment_method: "cash", items_json: "[]", note: "", type: "sale", paymentType: "cash", soldBy, amountPesewas });
  await database.transactions.bulkAdd([sold("a", "s-1", big), sold("b", "s-2", 700)]);
}
