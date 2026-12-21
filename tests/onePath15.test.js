import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// rules_global.one_path_select_first (ITEM 27, 14 Dec 2026), real PosApp: 15 has no payment row and never
// saves; its Next opens 55 with { amountPesewas, saleItems: [] }. 55 shows ONE typed-amount row and the
// total; each method is chosen there and the keypad sale is saved exactly as before (no lines), once, and
// the draft is cleared. On wide the sale opens D9 with the Other amount row, also with no item in the shop,
// and the record still has NO lines.
// Steps are written as a person taps them (Next · on 15, the tile, Done or Next); posAppHarness's old-tile
// translation is not used here.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await setPreference("momoDefault", "direct");
  await recordCreditSale({ name: "Juju", amountPesewas: 300, now: Date.now() - 86_400_000 });
});

async function open(width) {
  const app = await openPosApp(width ? { width } : undefined);
  after(() => app.restoreConsole());
  return app;
}

const newRows = async (before) => (await db.transactions.toArray()).filter((row) => !before.has(row.id));
const ids = async () => new Set((await db.transactions.toArray()).map((row) => row.id));
const linesOf = (row) => JSON.parse(row.items_json ?? "[]");
const buttonNames = (app) => [...walk(app.view.tree)].filter((node) => node.type === "button").map((node) => node.props["aria-label"] ?? textOf(node).trim());

async function keypad5ToReview(app, width) {
  if (width >= 768) await app.side("Sell");
  else await app.toSell();
  assert.equal(app.route, "Sell", "no item in the shop: Sell opens the keypad");
  for (const name of ["Cash", "MoMo", "Owe", "Split payment", "Done"]) assert.ok(!buttonNames(app).includes(name), `no ${name} on 15`);
  await app.keys(["5"]);
  await app.tap(/^Next · (?<!GH)₵5\.00$/);
}

test("55 shows the keypad sale as ONE typed-amount row and its total", async () => {
  const app = await open();
  await keypad5ToReview(app, 340);
  assert.equal(app.route, "ReviewAndPay");
  assert.deepEqual(app.params.saleItems, [], "55 holds no lines, only the amount");
  assert.equal(app.params.amountPesewas, 500);
  const text = app.text();
  assert.equal(text.match(/Other amount × 1/g)?.length, 1, "one typed-amount row");
  assert.match(text, /Other amount × 1From Sell(?<!GH)₵5\.00/);
  assert.match(text, /Total(?<!GH)₵5\.00/);
});

test("keypad sale, Cash: Done on 55 saves the record as before (no lines), once, and the draft is cleared", async () => {
  const app = await open();
  const before = await ids();
  await keypad5ToReview(app, 340);
  await app.tap(/^Done$/);
  // V2-4: the phone's cash sale ends on Sell with the strip (it was 30, then New sale to Sell).
  app.expectSaleStrip("the cash sale");
  const rows = await newRows(before);
  assert.equal(rows.length, 1, "saved once");
  assert.equal(rows[0].amountPesewas, 500);
  assert.equal(rows[0].payment_method, "cash");
  assert.deepEqual(linesOf(rows[0]), [], "no lines, not an Other amount line");
  assert.equal(app.route, "Sell");
  assert.ok(!app.params.amountPesewas, "the draft is cleared");
  // rules_global.sale_strip_placement 1 (bottom): the strip takes the Next bar's place while it shows; the
  // cleared amount reads ₵0.00.
  assert.match(app.text(), /Customer pays(?<!GH)₵0\.00/);
  assert.ok(!buttonNames(app).some((name) => /^Next/.test(name)), "no Next bar while the strip shows");
});

test("keypad sale, MoMo: 55 > 62 Received saves a MoMo sale with no lines, once", async () => {
  const app = await open();
  const before = await ids();
  await keypad5ToReview(app, 340);
  await app.tap(/^MoMo$/);
  assert.equal(app.route, "ReviewAndPay", "the tile only selects");
  await app.tap(/^Next$/);
  assert.equal(app.route, "MoMoDirect");
  await app.tap(/^Received$/);
  app.expectSaleStrip("the merchant-confirmed MoMo sale");
  const rows = await newRows(before);
  assert.equal(rows.length, 1, "saved once");
  assert.equal(rows[0].amountPesewas, 500);
  assert.equal(rows[0].payment_method, "momo");
  assert.deepEqual(linesOf(rows[0]), []);
});

test("keypad sale, Owe: 55 > 17 > 18 Save > 31 saves the credit sale with no lines, once", async () => {
  const app = await open();
  const before = await ids();
  await keypad5ToReview(app, 340);
  await app.tap(/^Owe$/);
  assert.equal(app.route, "ReviewAndPay");
  await app.tap(/^Next$/);
  assert.equal(app.route, "WhoOwesYou");
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  assert.equal(app.route, "WhenWillTheyPay");
  await app.tap(/^Save · /);
  assert.equal(app.route, "CreditSaved");
  const rows = (await newRows(before)).filter((row) => row.paymentType === "credit");
  assert.equal(rows.length, 1, "saved once");
  assert.equal(rows[0].amountPesewas, 500);
  assert.equal(rows[0].customer_name, "Juju");
  // As the keypad Owe always was: no sale lines go in, so the credit save writes its own "Sale" line
  // (debts.js recordCreditSale), never an "Other amount" line.
  assert.deepEqual(linesOf(rows[0]), [{ name: "Sale", quantityMilli: 1000, unit: "piece", total_amount: 500 }]);
});

test("keypad sale, Split: 55 > 16 Done saves the split sale with no lines, once", async () => {
  const app = await open();
  const before = await ids();
  await keypad5ToReview(app, 340);
  await app.tap("Split payment");
  assert.equal(app.route, "ReviewAndPay");
  await app.tap(/^Next$/);
  assert.equal(app.route, "SplitPayment");
  // ITEM 39: 16 already holds one Cash part for the whole amount (no Cash tile to tap).
  await app.tap(/^Done$/);
  app.expectSaleStrip("the split with no Owe part");
  const rows = await newRows(before);
  assert.equal(rows.length, 1, "saved once");
  assert.equal(rows[0].amountPesewas, 500);
  assert.deepEqual(linesOf(rows[0]), []);
});

test("wide, no item in the shop: the keypad sale opens D9 with the Other amount row and Done saves it with NO lines", async () => {
  const app = await open(1280);
  const before = await ids();
  await keypad5ToReview(app, 1280);
  assert.equal(app.route, "SellWithItems", "D9");
  assert.ok([...walk(app.view.tree)].some((node) => node.type?.name === "SellWithItemsWide"));
  assert.match(app.text(), /Other amount/);
  await app.tap(/^Done$/);
  assert.equal(app.route, "SaleRecorded");
  const rows = await newRows(before);
  assert.equal(rows.length, 1, "saved once");
  assert.equal(rows[0].amountPesewas, 500);
  assert.equal(rows[0].payment_method, "cash");
  assert.deepEqual(linesOf(rows[0]), [], "the record stays exactly as the keypad sale: NO lines");
});

test("Back chain: 55 > 15 keeps the amount; 15 > Next again opens 55 with it", async () => {
  const app = await open();
  await keypad5ToReview(app, 340);
  await app.phoneBack();
  assert.equal(app.route, "Sell");
  assert.equal(app.params.amountPesewas, 500);
  await app.tap(/^Next · (?<!GH)₵5\.00$/);
  assert.equal(app.route, "ReviewAndPay");
  assert.equal(app.params.amountPesewas, 500);
});
