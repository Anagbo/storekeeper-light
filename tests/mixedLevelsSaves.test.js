import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { invoiceDetails } from "../src/pos/invoice/buildInvoice.js";
import { buildSaleReceiptMessage } from "../src/pos/saleReceipt.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { soldMilliByProduct } from "../src/utils/derivedStock.js";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// A sale with lines at two levels, saved as each of the four kinds: the sale keeps its own level, every line its level and
// source, and everything after the save counts the price charged. The shape is the server's mixed fixture.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/contract/transaction-price-level-mixed.json", import.meta.url), "utf8")).payload;
const BASE = "0193a8c0-0000-7000-8000-000000000800";
const WHOLE = "0193a8c0-0000-7000-8000-000000000801";
const DIST = "0193a8c0-0000-7000-8000-000000000802";
const PLAN = { isInstallmentPlan: true, installmentAmount: 500, frequency: "weekly", nextDueDate: "2030-01-01" };

let m;
let shopId;
let ids;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
  resetServerAwake();
});

const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const acting = (app, mark) => [...walk(app.view.tree)].find((node) => node.props?.[mark] !== undefined && typeof node.props.onClick === "function");
const cart = () => globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? [];
const saved = async () => (await m.db.transactions.toArray()).sort((left, right) => left.createdAt - right.createdAt);
// The lines without the ids this phone made for the items.
const shape = (itemsJson) => JSON.parse(itemsJson).map(({ productId: _id, ...line }) => line);
const MIXED = shape(fixture.items_json);

async function settled(app) {
  await app.settle();
  reloadQueries();
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function tap(app, name) {
  marked(app, "data-item-tile").find((node) => node.props["data-item-tile"] === name).props.onClick();
  await settled(app);
}
// Retail, Wholesale and Distributor; 2 Milo and 1 Sugar in a sale at Wholesale, the Sugar line at Distributor.
async function mixedCart() {
  await m.db.priceLevels.bulkAdd([level(BASE, null, 0, true), level(WHOLE, "Wholesale", 1), level(DIST, "Distributor", 2)]);
  const milo = await m.products.createProduct({ name: "Milo 400g", price: "12", cost: "9" });
  const sugar = await m.products.createProduct({ name: "Sugar 1kg", price: "11", cost: "7" });
  ids = { milo: milo.id, sugar: sugar.id };
  for (const [id, productId, priceLevelId, pricePesewas] of [["a", milo.id, WHOLE, 1000], ["b", sugar.id, DIST, 900]]) {
    await m.db.itemPrices.add({ id: `0193a8c0-0000-7000-8000-00000000090${id}`, productId, priceLevelId, pricePesewas, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  }
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await settled(app);
  await settled(app);
  marked(app, "data-customer-tile")[0].props.onClick();
  await settled(app);
  marked(app, "data-sale-level")[1].props.onClick();
  await settled(app);
  await app.phoneBack();
  await settled(app);
  await tap(app, "Milo 400g");
  await tap(app, "Milo 400g");
  await tap(app, "Sugar 1kg");
  acting(app, "data-sale-summary").props.onClick();
  await settled(app);
  const label = m.posText("sellItems.quantity", { name: "Sugar 1kg" });
  nodes(app).find((node) => node.type === "button" && node.props["aria-label"] === label).props.onClick();
  await settled(app);
  await settled(app);
  marked(app, "data-line-level").find((node) => textOf(node).startsWith("Distributor")).props.onClick();
  await app.settle();
  await app.settle();
  while (app.route !== "SellWithItems" || marked(app, "data-sale-sheet").length) {
    await app.phoneBack();
    await settled(app);
  }
  return app;
}

// The fields the fixture has; the phone also keeps the stock it saw.
const fixtureFields = (itemsJson) => shape(itemsJson).map((line) => Object.fromEntries(Object.entries(line).filter(([key]) => key in MIXED[0])));
// What holds for every kind of saved mixed sale.
function keepsTheLevels(sale) {
  assert.deepEqual([sale.priceLevelId, sale.amountPesewas], [WHOLE, 2900], "the sale keeps its own level and the charged total");
  assert.deepEqual(fixtureFields(sale.items_json), MIXED);
}

test("Cash: the event sent is the server's mixed sale, and receipts name no level", async () => {
  const app = await mixedCart();
  await app.payThroughReview("Cash");
  await settled(app);
  const [sale] = await saved();
  keepsTheLevels(sale);

  const bodies = [];
  await pushOnce(shopId, {
    database: m.db,
    send: async (body) => {
      bodies.push(structuredClone(body));
      return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [] };
    }
  });
  const { payload } = bodies.flatMap((body) => body.events).find((event) => event.id === sale.id);
  const { items_json: sent, receipt_no: _sent, ...rest } = payload;
  const { items_json: _wanted, receipt_no: _fixture, ...wanted } = fixture;
  // paymentType is the phone's own field, sent with every sale.
  assert.deepEqual(rest, { ...wanted, paymentType: "cash" });
  assert.deepEqual(fixtureFields(sent), MIXED);

  const receipt = buildSaleReceiptMessage(sale, "My shop");
  assert.match(receipt, /Milo 400g × 2: GH₵20\.00/);
  assert.match(receipt, /Sugar 1kg × 1: GH₵9\.00/);
  assert.match(receipt, /Total: GH₵29\.00/);
  assert.doesNotMatch(receipt, /Wholesale|Distributor|Retail|cost|profit/i);
});

test("profit and stock of a mixed sale count each line's charged price and quantity", async () => {
  const app = await mixedCart();
  await app.payThroughReview("Cash");
  await settled(app);
  const [sale] = await saved();
  keepsTheLevels(sale);
  assert.equal(getItemProfit([sale], await m.db.products.toArray()).profitPesewas, 2000 - 1800 + (900 - 700));
  assert.deepEqual([...soldMilliByProduct([sale])].sort(), [[ids.milo, 2000], [ids.sugar, 1000]].sort());
});

test("credit: the debt is the charged total and the invoice names no level", async () => {
  const app = await mixedCart();
  const saleItems = structuredClone(cart());
  const { saleTransaction } = await m.debts.recordCreditSale({ name: "Ama", amountPesewas: 2900, saleItems, priceLevelId: WHOLE });
  assert.equal(app.route, "SellWithItems");
  keepsTheLevels(saleTransaction);
  assert.deepEqual([saleTransaction.type, saleTransaction.signedAmountPesewas], ["sale", 2900]);
  assert.equal((await m.db.debts.toArray())[0].amountPesewas, 2900);
  const invoice = invoiceDetails({ sale: { ...saleTransaction, invoice_no: "AB12-A-1" }, shop: { name: "My shop" } });
  assert.deepEqual(invoice.lines.map((line) => [line.unitPricePesewas, line.totalPesewas]), [[1000, 2000], [900, 900]]);
  assert.doesNotMatch(JSON.stringify(invoice), /Wholesale|Distributor|Retail|cost|profit/i);
});

test("instalment sale and add-on: the plan is for the charged total, and both keep the levels", async () => {
  await mixedCart();
  const saleItems = structuredClone(cart());
  const first = await m.debts.recordCreditSale({
    name: "Ama", amountPesewas: 2900, saleItems, priceLevelId: WHOLE, initialPaymentPesewas: 900,
    installmentPlan: { ...PLAN, installmentsRemaining: 4 }
  });
  assert.equal(first.saleTransaction.type, "installment_sale");
  keepsTheLevels(first.saleTransaction);
  assert.equal(first.saleTransaction.signedAmountPesewas, 2000);

  const [debt] = await m.db.debts.toArray();
  const second = await m.debts.recordCreditSale({
    customerId: first.saleTransaction.customerId, name: "Ama", amountPesewas: 2900, saleItems, priceLevelId: WHOLE,
    installmentPlan: { ...PLAN, installmentsRemaining: 10 }
  });
  assert.equal(second.saleTransaction.type, "installment_addon", JSON.stringify(debt));
  keepsTheLevels(second.saleTransaction);
  assert.deepEqual([second.saleTransaction.addonAmountPesewas, second.saleTransaction.signedAmountPesewas], [2900, 2900]);
});
