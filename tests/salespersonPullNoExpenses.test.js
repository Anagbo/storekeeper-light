import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { SYNCED_TABLE_NAMES } from "../src/sync/syncedTables.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// Security audit S-4 (12 Dec 2026): the server stops sending a salesperson any expense, supplier
// payment or supplier record. A salesperson phone that pulls pages without them must show the same
// money and stock on every screen it has (Home, Sell, Today’s transactions with its chips, Owed, the
// debtor, stock counts, the sale receipt) as when they were sent and hidden by the app itself; nothing
// crashes and no number turns into 0. There is no Close of day screen.

let m;
let shopId;
let server;
let sale;
let debtId;

const OWNER_ONLY = new Set(["expense", "supplier_payment"]);
const withoutOwnerRecords = (page) => ({
  ...page,
  events: page.events.filter((event) => !(event.type === "transaction" && OWNER_ONLY.has(event.payload?.type))),
  things: page.things.filter((thing) => thing.kind !== "supplier")
});

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  resetServerAwake();
  await m.preferences.saveHideAmounts(false);
  // The owner's records: stock bought on credit from a supplier, stock in, a sale with items, a debt
  // with a payment, money spent and a payment to the supplier.
  const sugar = await m.products.createProduct({ name: "Sugar", price: "5" });
  await m.stock.setTrackStock(sugar.id, true);
  await m.suppliers.recordExpense({ amountPesewas: 4000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Supplies" } });
  const supplierId = (await m.db.suppliers.toCollection().first()).id;
  await m.stock.recordStockIn({ productId: sugar.id, quantityMilli: 10_000, supplierId, unitCostPesewas: 400 });
  sale = await m.sales.recordCashSale({ amountPesewas: 1000, saleItems: [{ productId: sugar.id, name: "Sugar", quantityMilli: 2000, unit: "piece", unitPricePesewas: 500 }] });
  await m.debtLedger.recordManualDebt({ name: "Esi", amountPesewas: 3000 });
  debtId = (await m.db.debts.toCollection().first()).id;
  await m.debts.recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 700 }] });
  await m.suppliers.recordExpense({ amountPesewas: 1234, paidAmountPesewas: 1234, category: "transport", paidWith: "cash" });
  await m.suppliers.recordSupplierPayment({ supplierId, amountPesewas: 1500, paidWith: "cash" });
  server = createFakeServer({ shops: [shopId] });
  const pushed = await pushOnce(shopId, { send: server.send, database: m.db });
  assert.equal(pushed.error, undefined);
  assert.equal(await m.db.outbox.count(), 0);
});

// This phone as a salesperson's fresh phone: every synced record gone, then the shop pulled with
// `fetchPage`. Returns the text of each money and stock screen.
async function salespersonScreens(fetchPage) {
  for (const name of [...SYNCED_TABLE_NAMES, "syncState", "syncRejected", "outbox"]) await m.db.table(name).clear();
  const pulled = await pullOnce(shopId, { fetchPage, database: m.db });
  assert.equal(pulled.error, undefined);
  const debt = await m.db.debts.get(debtId);
  const transaction = await m.db.transactions.get(sale.id);
  assert.ok(debt && transaction, "the sale and the debt arrived");
  const texts = {};
  for (const width of [undefined, 1280]) {
    const where = width ? "wide" : "phone";
    const home = await openAs(m, shopId, "salesperson", { width });
    // The app opens on Sell (layout_v2 point 2); Home's content is the Home slot (the sidebar's Home on wide).
    await home.toHome();
    texts[`${where} Home`] = home.text();
    home.restoreConsole();
    // Each screen opened from Home, as its button does.
    for (const [route, params] of [
      ["Sell"], ["TodaysTransactions"], ["PeopleWhoOweYou"],
      ["DebtorDetail", { debtId, customerId: debt.customerId, customerName: "Esi" }],
      ["MyItems"], ["SaleRecorded", { transaction }]
    ]) {
      const app = await openAs(m, shopId, "salesperson", { width });
      await app.toHome();
      await goTo(app, route, params);
      // With items in the shop, Sell opens as Sell with items (sell_items_first).
      assert.equal(app.route, route === "Sell" ? "SellWithItems" : route, `${where}: ${route} opens`);
      texts[`${where} ${route}`] = app.text();
      app.restoreConsole();
    }
  }
  return texts;
}

test("a salesperson pull without expenses, supplier payments or suppliers shows the same screens", async () => {
  const fullPage = server.fetchPageAs("salesperson");
  const before = await salespersonScreens(fullPage);
  assert.equal(await m.db.suppliers.count(), 1, "the old pull sent the supplier");

  const after = await salespersonScreens(async (query) => withoutOwnerRecords(await fullPage(query)));
  assert.equal(await m.db.suppliers.count(), 0, "no supplier on the phone");
  assert.equal(await m.db.transactions.filter((row) => OWNER_ONLY.has(row.type)).count(), 0, "no expense or supplier payment");

  for (const [screen, text] of Object.entries(before)) assert.equal(after[screen], text, `${screen} is unchanged`);
  // The numbers are there, not 0: the sale, the payment taken, what Esi owes and the stock left.
  assert.match(after["phone Home"], /Money in today₵17\.00/, "the sale and the payment taken");
  assert.match(after["phone Home"], /23\.00/);
  assert.match(after["phone TodaysTransactions"], /10\.00/);
  assert.match(after["phone TodaysTransactions"], /7\.00/);
  assert.match(after["phone PeopleWhoOweYou"], /23\.00/);
  assert.match(after["phone DebtorDetail"], /23\.00/);
  assert.match(after["phone MyItems"], /Sugar/);
  assert.match(after["phone MyItems"], /8 left/, "10 in, 2 sold");
  assert.match(after["phone SaleRecorded"], /10\.00/);
  for (const text of Object.values(after)) assert.doesNotMatch(text, /12\.34|Kofi Supplies|15\.00/, "nothing owner-only");
});
