// The reports of the four screens with an export, from one made-up set of records: 8 to 21 December 2026, the same in
// every run. In it, on purpose: a split sale, a credit sale, an undone sale, a sale from the keypad, a line with no cost, an
// item removed since, an item sold by the kilo, a stock below zero, an item that is not counted, a day with no sales.
import { dailySummary } from "../../src/export/dailySummary.js";
import { moneySpentReport } from "../../src/export/moneySpentTable.js";
import { saleReports } from "../../src/export/saleTables.js";
import { stockFaredReport } from "../../src/export/stockFaredTable.js";
import { stockNowReport } from "../../src/export/stockNowTable.js";
import { recentSales } from "../../src/utils/runOut.js";
import { allocateStockBatches, collectSaleLines } from "../../src/utils/stockBatches.js";
import { productIdFor, sale, saleLine, saleReversal, stockEvent } from "./builders.js";
import { randomBelow } from "./stockSteps.js";

export const PERIOD = Object.freeze({ from: "2026-12-08", to: "2026-12-21" });
export const NO_SALES_ON = 13;
const NOW = new Date(2026, 11, 22, 12).getTime();
const at = (day, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
// What must never be in a file.
export const PRIVATE = Object.freeze({ customer: "0241112223", supplier: "0243334445", note: "owes since Easter" });

// How fresh each of the three shops is on this phone, in the words of My money.
export const FRESHNESS = Object.freeze(["Updated 11:45", "Updated 20/12/2026, 18:05", "Not updated yet"]);

const [RICE, SOAP, OIL, BREAD, LAMP] = [1, 2, 3, 4, 5].map(productIdFor);
// sign: put before every name and note a person typed (a spreadsheet could take it for a formula).
function productsOf(sign) {
  const item = (id, name, category, more) => ({ id, name: `${sign}${name}`, category, unit: "piece", active: true, trackStock: true, defaultPricePesewas: 900, ...more });
  return [
    item(RICE, "Rice", "Food", { unit: "kg", defaultPricePesewas: 1_250, cost_price_pesewas: 980 }),
    item(SOAP, "Washing soap", "Home care"),
    item(OIL, "Cooking oil", "Food", { defaultPricePesewas: 4_800, cost_price_pesewas: 4_100 }),
    item(BREAD, "Bread", "Food", { trackStock: false, active: false, cost_price_pesewas: 700 }),
    item(LAMP, "Lamp", "Home care", { deletedAt: at(20), cost_price_pesewas: 2_000 })
  ];
}

function recordsOf(shopNumber, sign) {
  const random = randomBelow(500 + shopNumber);
  const id = (kind, number) => `0190aaaa-${shopNumber}${kind}00-7000-8000-${String(number).padStart(12, "0")}`;
  const line = (productId, name, fields) => saleLine({ productId, name: `${sign}${name}`, ...fields }, { saved: true });
  const records = [];
  const sell = (when, items, more = {}) => {
    const amountPesewas = more.amountPesewas ?? items.reduce((sum, { total_amount: amount }) => sum + amount, 0);
    const record = sale({ id: id(1, records.length), amountPesewas, items, createdAt: when, soldBy: ["owner", "kofi", "stranger"][random(3)], ...more });
    records.push(record);
    return record;
  };
  const spend = (when, more) => records.push({ id: id(2, records.length), type: "expense", category: "transport", amountPesewas: 1_000 + random(5_000), paidWith: ["cash", "momo"][random(2)], actorId: "owner", note: "", createdAt: when, ...more });
  for (let day = 8; day <= 21; day += 1) {
    if (day !== NO_SALES_ON) {
      for (let number = 0; number < 2 + random(4); number += 1) {
        const items = [
          line(RICE, "Rice", { unit: "kg", quantityMilli: 500 * (1 + random(6)), unitPricePesewas: 1_250, cost: 980 }),
          ...(random(2) ? [line(SOAP, "Washing soap", { quantity: 1 + random(3), unitPricePesewas: 900 })] : []),
          ...(random(3) === 0 ? [line(BREAD, "Bread", { quantity: 1, unitPricePesewas: 900 })] : [])
        ];
        sell(at(day, 9 + number, random(60)), items);
      }
    }
    if (random(2)) spend(at(day, 12), {});
  }
  // The cases of the note above, all on Thursday 10 December.
  const split = line(OIL, "Cooking oil", { quantity: 3, unitPricePesewas: 4_800, cost: 4_100 });
  sell(at(10, 15), [split], { cashReceivedPesewas: 10_000, momoReceivedPesewas: 4_400 });
  sell(at(10, 15, 10), [line(LAMP, "Old lamp", { quantity: 1, unitPricePesewas: 2_600, cost: 2_000 }), line(null, "Other amount", { unitPricePesewas: 300 })], {
    type: "installment_sale", paymentType: "credit", cashReceivedPesewas: 900, creditExtendedPesewas: 2_000,
    customerId: "ama", customer_name: `${sign}Ama Mensah`, customer_phone: PRIVATE.customer, note: PRIVATE.note
  });
  const undone = sell(at(10, 15, 20), [line(OIL, "Cooking oil", { quantity: 9, unitPricePesewas: 4_800 })]);
  records.push(saleReversal(undone, { id: id(3, 1), createdAt: at(11) }));
  sell(at(10, 15, 30), [], { amountPesewas: 1_750, paymentType: "momo" });
  spend(at(10, 16), { type: "supplier_payment", category: undefined, supplierId: "yaw", amountPesewas: 8_000, note: `${sign}Payment to Yaw` });
  spend(at(10, 16, 30), { category: "stock", amountPesewas: 20_000, paidAmountPesewas: 5_000, supplierId: "yaw" });
  spend(at(11, 16), { category: "rent", paidWith: undefined, note: `${sign}Two months` });
  return records;
}

// The stock came in on 1 December; more oil was sold than that.
const EVENTS = [[RICE, 90, 900], [RICE, 40, 980], [SOAP, 60, null], [OIL, 2, 4_100], [LAMP, 5, 2_000]]
  .map(([productId, quantity, unitCostPesewas], index) => stockEvent({ id: `event-${index}`, productId, quantity, unitCostPesewas, createdAt: at(1) + index }));

function stockOf(records, products) {
  const linesByProduct = collectSaleLines(new Map(), records);
  const reversedSaleIds = new Set(records.map(({ reversalOfTransactionId }) => reversalOfTransactionId).filter(Boolean));
  const kept = products.filter(({ deletedAt }) => deletedAt === undefined);
  const figures = new Map(kept.map(({ id, unit }) => {
    const [stockEvents, saleLines] = [EVENTS.filter(({ productId }) => productId === id), linesByProduct.get(id) ?? []];
    return [id, { ...allocateStockBatches({ productId: id, unit, stockEvents, saleLines, reversedSaleIds }), ...recentSales({ stockEvents, saleLines, reversedSaleIds, now: NOW }) }];
  }));
  return {
    products: kept,
    items: new Map(kept.filter(({ trackStock }) => trackStock).map(({ id }) => [id, figures.get(id)])),
    lastSaleAt: new Map(kept.map(({ id }) => [id, figures.get(id).lastSaleAt]))
  };
}

// Returns { whatSells, stock, customers, allShops }: each the reports of its Excel file, in order.
export function screenReports({ profit = true, sign = "" } = {}) {
  const [own, ...others] = ["My shop", "Ama’s Shop", "Kofi’s Shop"].map((name, index) => ({
    name: `${sign}${name}`,
    currency: "GHS",
    products: productsOf(sign),
    transactions: recordsOf(index + 1, sign),
    customers: new Map([["ama", `${sign}Ama Mensah`]]),
    suppliers: new Map([["yaw", `${sign}Yaw Wholesale`]]),
    sellers: { ownerId: "owner", names: new Map([["kofi", `${sign}Kofi Boateng`]]) }
  }));
  const one = { shops: [own], period: PERIOD, profit };
  const all = { shops: [own, ...others], period: PERIOD, profit };
  const { sales, lines } = saleReports(one);
  const stockOfShop = ({ name, currency, transactions, products }, freshness) => ({ name, currency, ...stockOf(transactions, products), freshness });
  const stockOfAll = all.shops.map((shop, index) => stockOfShop(shop, FRESHNESS[index]));
  return {
    whatSells: [dailySummary(one), sales, lines],
    // From 1 December, when the stock came in.
    stock: [
      stockFaredReport({ shop: stockOfShop(own), shown: { start: at(1, 0), end: at(22, 0) }, days: { from: "2026-12-01", to: PERIOD.to }, profit }),
      stockNowReport({ shops: [stockOfShop(own)], now: NOW, profit })
    ],
    customers: [moneySpentReport(one)],
    allShops: [dailySummary(all), moneySpentReport(all), stockNowReport({ shops: stockOfAll, now: NOW, profit })]
  };
}
