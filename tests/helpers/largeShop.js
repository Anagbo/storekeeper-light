// The body of a withEdgeApp seed (put in the page as text, so it uses nothing from outside itself).
// 20,000 sales of 3 lines over 200 days, 200 items, 2,000 deliveries (as stockFaredEdge). The sales are of the
// first 150 items only, so 50 items were never sold.
export async function seedLargeShop() {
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
}
