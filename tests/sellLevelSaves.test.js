import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { invoiceDetails } from "../src/pos/invoice/buildInvoice.js";
import { buildSaleReceiptMessage } from "../src/pos/saleReceipt.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Price levels on Sell, part 2: what a saved sale keeps. The charged price is the truth everywhere after it.
const BASE = "0193a8c0-0000-7000-8000-000000000d00";
const WHOLE = "0193a8c0-0000-7000-8000-000000000d01";

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
  resetServerAwake();
});

const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const lines = (sale) => JSON.parse(sale.items_json).map((line) => [line.unitPricePesewas, line.total_amount, line.priceLevelId, line.priceSource]);

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
// A shop with Retail and Wholesale, Milo at 12 (10 at Wholesale, cost 9) and Sugar at 8.
async function start({ levels = [level(BASE, null, 0, true), level(WHOLE, "Wholesale", 1)] } = {}) {
  await m.db.priceLevels.bulkAdd(levels);
  const milo = await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
  await m.products.createProduct({ name: "Sugar", price: "8", cost: "5" });
  if (levels.some((entry) => entry.id === WHOLE)) {
    await m.db.itemPrices.add({ id: "0193a8c0-0000-7000-8000-000000000d02", productId: milo.id, priceLevelId: WHOLE, pricePesewas: 1000, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  }
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await settled(app);
  await settled(app);
  return app;
}
async function add(app, name) {
  marked(app, "data-item-tile").find((node) => node.props["data-item-tile"] === name).props.onClick();
  await settled(app);
}
async function atWholesale(app) {
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  marked(app, "data-sale-level")[1].props.onClick();
  await settled(app);
}
const sales = async () => (await m.db.transactions.toArray()).sort((left, right) => left.createdAt - right.createdAt);
const WHOLESALE_LINES = [[1000, 1000, WHOLE, "level"], [800, 800, WHOLE, "fallback"]];

test("Cash and MoMo keep the level on the sale and each line's level and source", async () => {
  const app = await start();
  await atWholesale(app);
  await add(app, "Milo");
  await add(app, "Sugar");
  await app.payThroughReview("Cash");
  await settled(app);
  const [cash] = await sales();
  assert.deepEqual([cash.amountPesewas, cash.priceLevelId], [1800, WHOLE]);
  assert.deepEqual(lines(cash), WHOLESALE_LINES);

  // The charged price everywhere after the save; no level name on anything that leaves the shop.
  assert.equal(getItemProfit([cash], await m.db.products.toArray()).profitPesewas, 1000 - 900 + (800 - 500));
  const receipt = buildSaleReceiptMessage(cash, "My shop");
  assert.match(receipt, /Total: GH₵18\.00/);
  assert.match(receipt, /Milo × 1: GH₵10\.00/);
  assert.doesNotMatch(receipt, /Wholesale|Retail|cost|profit/i);
});

test("at Wholesale the lines add up to the total on Next, Review and pay, Split payment and the saved sale", async () => {
  const app = await start();
  // Put in at Retail (₵32.00), then priced again.
  await add(app, "Milo");
  await add(app, "Milo");
  await add(app, "Sugar");
  await atWholesale(app);
  const cart = () => globalThis.__posSaleDraft.get().SellWithItems.saleItems;
  const sum = (entries) => entries.reduce((total, line) => total + line.total_amount, 0);
  assert.equal(sum(cart()), 2800);
  assert.ok(app.button(/^Next · ₵28\.00$/), app.text());

  await app.tap(/^Next · /);
  await settled(app);
  assert.equal(app.route, "ReviewAndPay");
  assert.equal(app.params.amountPesewas, 2800);
  assert.equal(sum(app.params.saleItems), 2800);
  assert.match(app.text(), /₵28\.00/);
  assert.doesNotMatch(app.text(), /₵32\.00/);

  await app.tap(/Split payment$/);
  await app.tap("Next");
  await settled(app);
  assert.equal(app.route, "SplitPayment");
  assert.equal(app.params.amountPesewas, 2800);
  assert.equal(sum(app.params.saleItems), 2800);
  assert.match(app.text(), /Sale total₵28\.00/);

  await app.tap(/^Done$/);
  await settled(app);
  const [saved] = await sales();
  assert.deepEqual([saved.amountPesewas, saved.priceLevelId], [2800, WHOLE]);
  assert.equal(sum(JSON.parse(saved.items_json)), 2800);
});

test("a keypad sale at a level keeps the level and has no lines", async () => {
  const app = await start();
  await atWholesale(app);
  await app.tap("Sell by amount");
  await settled(app);
  for (const key of ["5"]) await app.tap(key);
  await app.payThroughReview("Cash");
  await settled(app);
  const [cash] = await sales();
  assert.deepEqual([cash.amountPesewas, cash.priceLevelId, cash.items_json], [500, WHOLE, "[]"]);
});

test("a credit sale: the debt, the lines and the invoice use the charged price; old sales stay as saved", async () => {
  const app = await start();
  await m.db.transactions.add({ id: "0193a8c0-0000-7000-8000-000000000d09", type: "sale", amountPesewas: 1200, total_amount: 1200, payment_method: "cash", items_json: "[]", createdAt: 1, updatedAt: 1, shopId });
  const before = await m.db.transactions.get("0193a8c0-0000-7000-8000-000000000d09");
  await atWholesale(app);
  await add(app, "Milo");
  await app.tap(/^Next · /);
  await app.tap("Owe");
  await app.tap("Next");
  await settled(app);
  await app.tap(/New person$/);
  await settled(app);
  nodes(app).find((node) => node.type === "input" && node.props["data-person-name"] !== undefined).props.onChange({ target: { value: "esi" } });
  await app.settle();
  nodes(app).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await settled(app);
  // Esi buys at Retail and the sale is at Wholesale, so 34 asks as 17 does (PL-5c).
  await app.tap("Keep Wholesale prices");
  await settled(app);
  await app.tap(/^Save/);
  await settled(app);
  assert.equal(app.route, "CreditSaved", app.text());
  const sale = (await sales()).find((row) => row.paymentType === "credit");
  assert.deepEqual([sale.amountPesewas, sale.priceLevelId, sale.signedAmountPesewas], [1000, WHOLE, 1000]);
  assert.deepEqual(lines(sale), [[1000, 1000, WHOLE, "level"]]);
  assert.equal((await m.db.debts.toArray())[0].amountPesewas, 1000);
  const invoice = invoiceDetails({ sale: { ...sale, invoice_no: "AB12-A-1" }, shop: { name: "My shop" } });
  assert.deepEqual(invoice.lines.map((line) => [line.unitPricePesewas, line.totalPesewas]), [[1000, 1000]]);
  assert.doesNotMatch(JSON.stringify(invoice), /Wholesale|cost|profit/i);
  assert.deepEqual(await m.db.transactions.get(before.id), before, "an older sale is never rewritten");
});

test("an instalment plan keeps the level and the charged price", async () => {
  await m.db.priceLevels.bulkAdd([level(BASE, null, 0, true), level(WHOLE, "Wholesale", 1)]);
  const saleItems = [{ productId: "0193a8c0-0000-7000-8000-000000000d0a", name: "Milo", quantityMilli: 2000, unit: "piece", unitPricePesewas: 1000, priceLevelId: WHOLE, priceSource: "level" }];
  const { saleTransaction } = await m.debts.recordCreditSale({
    name: "Ama", amountPesewas: 2000, saleItems, priceLevelId: WHOLE,
    installmentPlan: { isInstallmentPlan: true, installmentAmount: 500, frequency: "weekly", nextDueDate: "2030-01-01", installmentsRemaining: 4 }
  });
  assert.equal(saleTransaction.priceLevelId, WHOLE);
  assert.deepEqual(lines(saleTransaction), [[1000, 2000, WHOLE, "level"]]);
  assert.equal((await m.db.debts.toArray())[0].installmentAmount, 500);
});

test("with no base record and the base in use, nothing is stored", async () => {
  const app = await start({ levels: [level(WHOLE, "Wholesale", 1)] });
  await add(app, "Milo");
  await app.payThroughReview("Cash");
  await settled(app);
  const [cash] = await sales();
  assert.equal("priceLevelId" in cash, false);
  assert.doesNotMatch(cash.items_json, /priceLevelId|priceSource/);
});

test("a sale at a level the server has not seen goes with its level and price in the same push", async () => {
  const app = await start();
  await atWholesale(app);
  await add(app, "Milo");
  await app.payThroughReview("Cash");
  await settled(app);
  // The level and its price were made on this phone and are still waiting to be sent.
  const waiting = await m.db.outbox.toArray();
  assert.ok(waiting.some((row) => row.table === "transactions"));
  await m.db.outbox.add({ opId: "0193a8c0-0000-7000-8000-000000000d0b", table: "priceLevels", recordId: WHOLE, kind: "thing", createdAt: 2, tries: 0, lastError: "", fields: ["name", "isBase", "sort", "archivedAt", "createdAt"] });
  const bodies = [];
  await pushOnce(shopId, {
    database: m.db,
    send: async (body) => {
      bodies.push(structuredClone(body));
      return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [] };
    }
  });
  const at = (predicate) => bodies.findIndex(predicate);
  const levelAt = at((body) => body.things.some((change) => change.kind === "priceLevel" && change.id === WHOLE));
  const saleAt = at((body) => body.events.some((event) => event.payload.priceLevelId === WHOLE));
  assert.ok(levelAt >= 0 && saleAt >= 0, JSON.stringify(bodies));
  assert.ok(levelAt <= saleAt, "the level goes before, or with, the sale that names it");
});
