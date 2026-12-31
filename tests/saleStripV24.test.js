import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { isViewableSale } from "../src/pos/saleView.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// layout_v2 points 9 and 11 (V2-4), the real PosApp on the phone: after a CASH sale, a merchant-confirmed MoMo sale
// or a Cash + MoMo split with no Owe part, Sell shows with the cart empty and the strip (Sale recorded · amount,
// Send receipt, Details) instead of 30. It goes when an item is added, an amount is typed or Sell is left; there is
// no timer. Owe, part payments, instalments, phone-request MoMo and credit keep 30 or 31 and no strip. Details opens
// 30 in view mode (no New sale, Done returns). Wide keeps 30. On 24 the rows of those sales are tappable.
const RECEIPTS = { VITE_ENABLE_POS_RECEIPTS: "true", VITE_ENABLE_MOMO_PHONE_REQUEST: "true" };
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

after(async () => {
  db.close();
  await db.delete();
});

// Screens read the real database through useLiveQuery: each query runs once per test (as sellPayStepKeepsLines).
globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  globalThis.__posSaleDraft?.reset();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts, db.products].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
});

// One app at a time: the one a test opened is taken out before the next test (they share the sale-draft store).
let current = null;
beforeEach(() => {
  current?.unmount();
  current?.restoreConsole();
  current = null;
});
async function open(options = {}) {
  current?.unmount();
  current?.restoreConsole();
  current = await openPosApp({ env: RECEIPTS, ...options });
  return current;
}
// The items load after the page: settle until the tile is drawn.
async function waitForTile(app, name) {
  for (let round = 0; round < 50 && !nodes(app).some((node) => node.props["data-item-tile"] === name); round += 1) await app.settle();
}

const nodes = (app) => [...walk(app.view.tree)].filter((node) => node.props);
const strip = (app) => nodes(app).find((node) => node.props["data-sale-strip"] !== undefined) ?? null;
const stripText = (app) => textOf(strip(app)).replace(/\s+/g, " ").trim();
const stripButtons = (app) => [...walk(strip(app))].filter((node) => node.type === "button").map((node) => textOf(node).trim());
const lastSale = () => globalThis.__posSaleDraft.lastSale();
const hasButton = (app, re) => nodes(app).some((node) => node.type === "button" && re.test(textOf(node).trim()));
const sales = async () => (await db.transactions.toArray()).filter((row) => row.type === "sale" || row.paymentType === "credit");

async function cashSale(app, digits = "8") {
  await app.toSell();
  await app.keys(digits.split(""));
  await app.tap("Done");
}

test("a cash sale: saved once as today, Sell with the cart empty and the strip, not 30", async () => {
  const app = await open();
  await cashSale(app);
  assert.equal(app.route, "Sell", "back on Sell, not on 30");
  assert.ok(strip(app), "the strip shows");
  assert.match(stripText(app), /^Sale recorded · ₵8\.00/);
  assert.deepEqual(stripButtons(app).map((text) => text.replace(/\d+s$/, "")), ["Send receipt", "Undo", "Details"]);
  assert.doesNotMatch(app.text(), /Next · /, "bottom placement: the strip takes the Next bar's place");
  assert.match(app.text(), /₵0\.00/, "the keypad is empty");
  const saved = await sales();
  assert.equal(saved.length, 1, "saved once");
  assert.deepEqual([saved[0].amountPesewas, saved[0].cashReceivedPesewas, saved[0].momoReceivedPesewas, saved[0].payment_method], [800, 800, 0, "cash"], "the money is unchanged");
  assert.equal(lastSale().transactionId, saved[0].id, "the store holds the sale's id");
  assert.equal(lastSale().amountPesewas, 800);
  assert.ok(!app.saleDraft.Sell?.amountText && !(app.saleDraft.Sell?.amountPesewas > 0) && !app.saleDraft.ReviewAndPay, "the draft ended with the save");
});

test("the strip goes when an amount is typed, and does not come back", async () => {
  const app = await open();
  await cashSale(app);
  await app.tap("5");
  assert.equal(strip(app), null, "typing an amount ends it");
  assert.equal(lastSale(), null);
  assert.match(app.text(), /Next · ₵5\.00/, "the Next bar is back");
});

test("the strip goes when an item is added, and stays while How many? is open", async () => {
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: "Flour", pricePesewas: 800, stock: { trackStock: true, unit: "kg", countedQuantityMilli: 5000 } }); // a tile of a kg item opens How many?
  const app = await open();
  await app.toSell();
  assert.equal(app.route, "SellWithItems");
  await waitForTile(app, "Bread");
  await app.tap(/^Bread, /);
  await app.tap(/^Next · /);
  await app.tap("Cash");
  await app.tap(/^Done$/);
  assert.equal(app.route, "SellWithItems");
  assert.ok(strip(app), "the strip after the items sale");
  await waitForTile(app, "Flour");
  await app.tap(/^Flour, /);
  assert.equal(app.route, "HowManyItem");
  assert.notEqual(lastSale(), null, "How many? is still the Sell tab: the strip is kept");
  await app.tap(/^Add \d/);
  assert.equal(app.route, "SellWithItems");
  assert.equal(strip(app), null, "the item added ends it");
  assert.equal(lastSale(), null);
});

test("the strip goes when the person leaves Sell; coming back it is gone", async () => {
  const app = await open();
  await cashSale(app);
  await app.tab("Home");
  assert.equal(lastSale(), null);
  await app.tab("Sell");
  assert.equal(strip(app), null);
});

test("there is no timer: the strip stays while nothing happens", async () => {
  const app = await open();
  await cashSale(app);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await app.settle();
  assert.ok(strip(app), "still there");
  for (const file of ["src/pos/SaleStrip.jsx", "src/pos/saleDraft.js"]) assert.doesNotMatch(read(file), /setTimeout|setInterval/, `${file} has no timer`);
});

test("Send receipt on the strip is today's handler and receipt text; a failed receipt keeps today's line, also after Details", async () => {
  const strip = read("src/pos/SaleStrip.jsx");
  assert.match(strip, /useReceiptActions\(receiptText/);
  assert.match(strip, /<SendReceiptButton [^>]*onClick=\{\(\) => \{ undo\.clearFailure\(\); void actions\.send\(\); \}\}/);
  assert.match(strip, /getSaleReceiptText\(transaction, shopName\)/);
  const app = await open();
  await cashSale(app);
  // The harness window has no way to open WhatsApp: today's handler fails as it would on a phone without it.
  await app.tap("Send receipt");
  assert.match(stripText(app), /WhatsApp could not open\. Use Copy receipt and paste it into a message\./);
  assert.equal(lastSale().receiptFailed, "WhatsApp could not open. Use Copy receipt and paste it into a message.");
  // sweep_30b point 13: the button the line names is on the strip, in the place of Send receipt.
  assert.deepEqual(stripButtons(app).map((text) => text.replace(/\d+s$/, "")), ["Copy receipt", "Undo", "Details"]);
  await app.tap("Details");
  await app.tap("Done");
  assert.match(stripText(app), /WhatsApp could not open/, "the failed line is still on the strip");
});

test("Details opens 30 in view mode (the stored sale, no New sale); Done and the phone back return to Sell with the strip", async () => {
  const app = await open();
  await cashSale(app, "12");
  assert.ok(lastSale(), `the strip after the sale (${app.route}: ${app.text().slice(0, 200)})`);
  const id = lastSale().transactionId;
  assert.equal(stripButtons(app).some((text) => /PDF/.test(text)), false, "no PDF receipt on the strip");
  await app.tap("Details");
  assert.equal(app.route, "SaleRecorded");
  assert.equal(app.state.params.viewSaleId, id);
  assert.match(app.text(), /Sale recorded/);
  assert.match(app.text(), /₵12\.00/);
  assert.ok(hasButton(app, /^Copy receipt$/), "Copy receipt as on 30");
  assert.ok(hasButton(app, /^PDF receipt$/), "PDF receipt as on 30");
  assert.ok(hasButton(app, /Send receipt/), "Send receipt as on 30");
  assert.equal(hasButton(app, /New sale/), false, "no New sale in view mode");
  await app.tap("Done");
  assert.equal(app.route, "Sell");
  assert.ok(strip(app), "the strip is still there");
  await app.tap("Details");
  await app.phoneBack();
  assert.equal(app.route, "Sell");
  assert.ok(strip(app));
  assert.equal((await sales()).length, 1, "viewing saved nothing");
});

test("Owe (a credit sale) keeps 31, its Done goes to Sell with an empty draft and no strip", async () => {
  await recordCreditSale({ name: "Juju", amountPesewas: 500, now: Date.now() - 86_400_000 });
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Owe");
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  await app.tap(/^Save · Juju owes/);
  assert.equal(app.route, "CreditSaved");
  assert.equal(lastSale(), null, "no strip after a credit sale");
  await app.tap("Done");
  app.expectAtStart();
  assert.equal(strip(app), null);
  assert.ok(!app.saleDraft.Sell?.amountText && !(app.saleDraft.Sell?.amountPesewas > 0) && !app.saleDraft.ReviewAndPay, "an empty draft");
});

test("a part payment (Cash + Owe split) keeps 30 with New sale, no strip", async () => {
  await recordCreditSale({ name: "Juju", amountPesewas: 500, now: Date.now() - 86_400_000 });
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Split payment");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "3.00");
  await app.tap(/^Save$/);
  await app.tap(/^Owe$/);
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  await app.tap(/^Save · Juju owes/);
  await app.tap(/^Done$/);
  assert.equal(app.route, "SaleRecorded");
  assert.ok(hasButton(app, /New sale/), "today's 30 with New sale");
  assert.equal(lastSale(), null, "no strip");
});

test("instalments (a plan on 19) keep 31, no strip", async () => {
  await recordCreditSale({ name: "Esi", amountPesewas: 100, now: Date.now() - 86_400_000 });
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Owe");
  await app.tap(/^EEsi/);
  await app.tap(/^Next/);
  await app.tap(/A little at a time/);
  await app.type("How much each time?", "2");
  await app.tap(/^Save plan$/);
  assert.equal(app.route, "CreditSaved");
  assert.equal(lastSale(), null, "no strip after instalments");
});

test("a merchant-confirmed MoMo sale ends on Sell with the strip", async () => {
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("MoMo");
  if (app.route === "MoMoChoice") await app.tap(/^Customer sends to my number/);
  assert.equal(app.route, "MoMoDirect");
  await app.tap(/^Received$/);
  assert.equal(app.route, "Sell");
  assert.match(stripText(app), /^Sale recorded · ₵8\.00/);
  const [sale] = await sales();
  assert.deepEqual([sale.payment_method, sale.momoReceivedPesewas, sale.momoVerification], ["momo", 800, "merchant_confirmed"]);
});

test("a Cash + MoMo split (no Owe) ends on Sell with the strip", async () => {
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Split payment");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "4.00");
  await app.tap(/^Save$/);
  await app.tap(/^MoMo$/);
  await app.type("split-draft-amount", "4.00");
  await app.tap(/^Save$/);
  await app.tap(/^Customer sends to my number/);
  await app.tap(/^Done$/);
  assert.equal(app.route, "MoMoDirect");
  await app.tap(/^Received$/);
  assert.equal(app.route, "Sell");
  assert.match(stripText(app), /^Sale recorded · ₵8\.00/);
  const [sale] = await sales();
  assert.deepEqual([sale.payment_method, sale.cashReceivedPesewas, sale.momoReceivedPesewas], ["split", 400, 400]);
});

test("which sales get the strip, Details and a tappable row (isViewableSale)", () => {
  const base = { type: "sale", amountPesewas: 800 };
  assert.equal(isViewableSale({ ...base, payment_method: "cash", cashReceivedPesewas: 800, momoReceivedPesewas: 0 }), true, "cash");
  assert.equal(isViewableSale({ ...base, payment_method: "momo", cashReceivedPesewas: 0, momoReceivedPesewas: 800, momoVerification: "merchant_confirmed" }), true, "merchant-confirmed MoMo");
  assert.equal(isViewableSale({ ...base, payment_method: "split", cashReceivedPesewas: 300, momoReceivedPesewas: 500, momoVerification: "merchant_confirmed" }), true, "Cash + MoMo");
  assert.equal(isViewableSale({ ...base, payment_method: "momo", cashReceivedPesewas: 0, momoReceivedPesewas: 800, momoVerification: "verified" }), false, "phone-request (verified) MoMo");
  assert.equal(isViewableSale({ ...base, payment_method: "momo", cashReceivedPesewas: 0, momoReceivedPesewas: 800 }), false, "an older MoMo part without momoVerification");
  assert.equal(isViewableSale({ ...base, paymentType: "credit", payment_method: null, cashReceivedPesewas: 0, momoReceivedPesewas: 0, creditExtendedPesewas: 800 }), false, "credit");
  assert.equal(isViewableSale({ ...base, type: "installment_sale", paymentType: "credit", payment_method: "cash", cashReceivedPesewas: 300, momoReceivedPesewas: 0, creditExtendedPesewas: 500 }), false, "part payment");
  assert.equal(isViewableSale({ type: "income", amountPesewas: 800, payment_method: "cash", cashReceivedPesewas: 800, momoReceivedPesewas: 0 }), false, "a payment");
  assert.equal(isViewableSale({ type: "expense", amountPesewas: 800 }), false, "money spent");
  assert.equal(isViewableSale({ type: "manual_debt", amountPesewas: 800 }), false, "a debt");
  assert.equal(isViewableSale({ ...base, payment_method: "cash", cashReceivedPesewas: 700, momoReceivedPesewas: 0 }), false, "parts that do not add up");
});

test("wide keeps 30 with New sale and has no strip", async () => {
  const app = await open({ width: 1280 });
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Done");
  assert.equal(app.route, "SaleRecorded");
  assert.ok(hasButton(app, /New sale/));
  assert.equal(lastSale(), null);
});

// ---- 24: tappable rows (layout_v2 point 11) ----

async function seedDay() {
  const cash = await recordCashSale({ amountPesewas: 800 });
  const momo = await recordCashSale({ amountPesewas: 600, cashReceivedPesewas: 0, momoReceivedPesewas: 600, parts: [{ paymentMethod: "momo", amountPesewas: 600, verification: "merchant_confirmed" }] });
  const split = await recordCashSale({ amountPesewas: 1000, cashReceivedPesewas: 400, momoReceivedPesewas: 600, parts: [{ paymentMethod: "cash", amountPesewas: 400 }, { paymentMethod: "momo", amountPesewas: 600, verification: "merchant_confirmed" }] });
  const verified = await recordCashSale({ amountPesewas: 700, cashReceivedPesewas: 0, momoReceivedPesewas: 700, parts: [{ paymentMethod: "momo", amountPesewas: 700, verification: "verified", reference: "PSK-1" }] });
  await recordCreditSale({ name: "Juju", amountPesewas: 900 });
  await recordCreditSale({ name: "Ama", amountPesewas: 1200, initialPaymentPesewas: 200, paymentMethod: "cash" });
  return { viewable: [cash.id, momo.id, split.id], verified: verified.id };
}

const rowButtons = (app) => nodes(app).filter((node) => node.type === "button" && node.props["data-row-open"] !== undefined);
const listItems = (app) => nodes(app).filter((node) => node.props.role === "listitem");

test("24 on the phone: only cash, merchant-confirmed MoMo and Cash + MoMo rows are buttons; a tap opens 30 in view mode and Done returns to 24", async () => {
  const { viewable, verified } = await seedDay();
  assert.equal(isViewableSale(await db.transactions.get(verified)), false, "the phone-request MoMo record is not viewable");
  const app = await open();
  await app.menuRow("Today’s transactions");
  assert.equal(app.route, "TodaysTransactions");
  // rules_global.list_limit: 5 rows at first; the sixth (the oldest, the cash sale) after Show more.
  assert.equal(listItems(app).length, 5, "five rows at first");
  await app.tap(/^Show more$/);
  const buttons = rowButtons(app);
  assert.equal(buttons.length, 3, "three tappable rows");
  assert.ok(listItems(app).length > 3, "the other rows are shown too, not as buttons");
  for (const node of nodes(app).filter((node) => node.type === "article")) {
    assert.equal(node.props.onClick, undefined, "a non-tappable row has no tap");
    assert.equal(node.props.tabIndex, undefined, "and is not focusable");
  }
  for (const button of buttons) assert.match(button.props.className, /min-h-14/, "the whole row, 56px or more");
  // The money is unchanged: every row is listed once and Money in is what came in today (8.00 cash + 6.00 MoMo +
  // 10.00 Cash + MoMo + 7.00 phone-request MoMo + 2.00 paid by Ama; Juju's credit brings nothing in).
  assert.equal(listItems(app).length, 6, "six rows: three buttons and three not");
  const moneyIn = nodes(app).find((node) => node.props["data-summary"] === "money-in");
  assert.ok(textOf(moneyIn).includes("₵33.00"), `Money in ${textOf(moneyIn)}`);
  await buttons[0].props.onClick();
  await app.settle();
  assert.equal(app.route, "SaleRecorded");
  assert.ok(viewable.includes(app.state.params.viewSaleId));
  const opened = await db.transactions.get(app.state.params.viewSaleId);
  assert.ok(app.text().includes(`Sale recorded`) && app.text().includes(`₵${(opened.amountPesewas / 100).toFixed(2)}`), "30 shows the stored sale (loaded by its id)");
  assert.equal(hasButton(app, /New sale/), false);
  await app.tap("Done");
  assert.equal(app.route, "TodaysTransactions");
});

// Returns 2.5.0 (31 Dec 2026): a laptop reaches the sale to return as the phone does.
test("24 on wide: the same rows of the table are buttons; Done returns to 24 with as many rows as before", async () => {
  const { viewable } = await seedDay();
  const app = await open({ width: 1280 });
  await app.side("TodaysTransactions");
  await app.tap(/^Show more$/);
  const wideRows = () => nodes(app).filter((node) => node.type === "tr" && node.props["data-wide-row"] !== undefined);
  assert.equal(wideRows().length, 6);
  const open30 = rowButtons(app);
  assert.equal(open30.length, 3, "cash, MoMo and split; not the credit sales and not the phone-request MoMo");
  for (const button of open30) assert.match(button.props["aria-label"], /^Sale.*\. \d\d:\d\d$/, "the title and the time");
  await open30[0].props.onClick();
  await app.settle();
  assert.equal(app.route, "SaleRecorded");
  assert.ok(viewable.includes(app.state.params.viewSaleId));
  await app.tap("Done");
  assert.equal(app.route, "TodaysTransactions");
  assert.equal(wideRows().length, 6, "Show more is still open");
});

// Last in the file: another env loads another bundle of the app, and the test hook (globalThis.__posSaleDraft) then
// reads that bundle's store.
test("receipts off: the strip has the sale line and Details only", async () => {
  const app = await open({ env: { VITE_ENABLE_MOMO_PHONE_REQUEST: "true" } });
  await cashSale(app);
  assert.match(stripText(app), /^Sale recorded · ₵8\.00/);
  assert.deepEqual(stripButtons(app).map((text) => text.replace(/\d+s$/, "")), ["Undo", "Details"]);
});
