import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// layout_v2 point 8 step b (V2-3): on the phone Review and pay (55) is a sheet over Sell, opened by Next on the
// Sell bar. Same body and save as 55; the Sell below is inert and hidden from screen readers; the tab bar is not
// there. chargeOpen lives in the sale-draft store: the X, the phone's back and the dim area close the sheet and
// show Sell with the cart and the choice kept; Owe, Split and MoMo continue to their full screens and Back
// returns to Sell with the sheet open again; a tab switch keeps chargeOpen and Sell opens the sheet again. Wide
// (768 and up) keeps D9: no sheet. Measured in real Edge in chargeSheetV2Edge.test.js.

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

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.products, db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts, db.stockEvents].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await recordCreditSale({ name: "Juju", amountPesewas: 500, now: Date.now() - 86_400_000 });
  await createProduct({ name: "Bread", pricePesewas: 500 });
});

async function open(width = 340) {
  const app = await openPosApp({ width });
  after(() => app.restoreConsole());
  return app;
}

const nodes = (app) => [...walk(app.view.tree)];
const sheet = (app) => nodes(app).find((node) => node.props?.["data-charge-sheet"] !== undefined) ?? null;
const behind = (app) => nodes(app).find((node) => node.props?.["data-charge-behind"] !== undefined) ?? null;
const dim = (app) => nodes(app).find((node) => node.props?.["data-charge-dim"] !== undefined) ?? null;
const chargeOpen = (app) => app.saleDraft.ReviewAndPay?.chargeOpen === true;
const cartOf = (app) => (app.params.saleItems ?? []).map((line) => [line.name, line.quantityMilli / 1000]);
const pressedChoice = (app) => {
  const box = sheet(app) ?? app.view.tree;
  return [...walk(box)].filter((node) => node.type === "button" && node.props?.["aria-pressed"] === true)
    .map((node) => node.props["aria-label"] ?? textOf(node).trim());
};

// 20 with Bread x1, then Next: the sheet.
async function openSheet(app) {
  assert.equal(app.route, "SellWithItems");
  await app.tap(/^B?Bread/);
  if (app.route === "HowManyItem") await app.tap(/^Add 1/);
  await app.tap(/^Next · /);
  assert.equal(app.route, "ReviewAndPay");
}

test("Next on the Sell bar opens 55 as a sheet over Sell: a dialog named Review and pay, the same body, Sell inert below, no tab bar", async () => {
  const app = await open();
  await openSheet(app);
  const dialog = sheet(app);
  assert.ok(dialog, "the sheet");
  assert.equal(dialog.props.role, "dialog");
  assert.equal(dialog.props["aria-modal"], "true");
  const title = [...walk(dialog)].find((node) => node.props?.id === dialog.props["aria-labelledby"]);
  assert.equal(textOf(title), "Review and charge", "named by today's word");
  assert.equal(title.props.tabIndex, -1, "focus can move to it");
  // The same body: the sale-lines card with GH₵ amounts and the total, Cash, MoMo, Owe, Split payment and Done.
  const text = textOf(dialog);
  assert.match(text, /Bread × 1/);
  assert.match(text, /Total/);
  for (const label of ["Cash", "MoMo", "Owe"]) assert.ok([...walk(dialog)].some((node) => node.props?.["data-payment-tile"] !== undefined && textOf(node).includes(label)), label);
  assert.ok([...walk(dialog)].some((node) => node.props?.["data-split-55"] !== undefined), "Split payment");
  assert.ok([...walk(dialog)].some((node) => node.props?.["data-pos-bottom-row"] !== undefined), "the main button in its pinned row");
  assert.equal([...walk(dialog)].some((node) => node.props?.["aria-label"] === "Back"), false, "a sheet with an X has no Back (sheet_no_back)");
  assert.deepEqual(pressedChoice(app), ["Cash"]);
  // Sell is below, inert and hidden from screen readers; the tab bar is covered (not drawn).
  const below = behind(app);
  assert.ok(below, "Sell drawn below the sheet");
  assert.equal(below.props.inert, true);
  assert.equal(below.props["aria-hidden"], "true");
  assert.match(textOf(below), /Next · /, "the Sell bar is under the sheet");
  assert.equal(app.tabBar(), null, "the tab bar is covered");
  assert.ok(dim(app), "the page is dimmed");
  assert.equal(chargeOpen(app), true, "chargeOpen in the sale-draft store");
  // One primary action: the main button.
  assert.equal([...walk(dialog)].filter((node) => node.props?.["data-look"] === "main").length, 1);
});

for (const [name, close] of [
  ["the X", (app) => app.tap("Close")],
  ["the phone's back", (app) => app.phoneBack()],
  ["the dim area", async (app) => { dim(app).props.onClick(); await app.settle(); }]
]) {
  test(`${name} closes the sheet: Sell with the cart and the choice kept; Next opens it again with that choice`, async () => {
    const app = await open();
    await openSheet(app);
    await app.tap("MoMo");
    await close(app);
    assert.equal(app.route, "SellWithItems", "back on Sell");
    assert.equal(sheet(app), null, "the sheet is closed");
    assert.equal(chargeOpen(app), false, "chargeOpen cleared");
    assert.deepEqual(cartOf(app), [["Bread", 1]], "the cart is kept");
    assert.equal(app.saleDraft.ReviewAndPay?.paymentChoice, "momo", "the choice is kept");
    assert.ok(app.tabBar(), "the tab bar is back");
    await app.tap(/^Next · /);
    assert.deepEqual(pressedChoice(app), ["MoMo"]);
    assert.equal(await db.transactions.count(), 1, "nothing saved (Juju’s old credit only)");
  });
}

for (const [label, route] of [["Owe", "WhoOwesYou"], ["Split payment", "SplitPayment"], ["MoMo", "MoMoChoice"]]) {
  test(`${label} continues to its full screen (${route}); Back returns to Sell with the sheet open again`, async () => {
    const app = await open();
    await openSheet(app);
    await app.tap(label);
    await app.tap("Next");
    assert.equal(app.route, route);
    assert.equal(sheet(app), null, "a full screen, not the sheet");
    assert.equal(chargeOpen(app), true, "the sheet stays open underneath");
    await app.tap("Back");
    assert.equal(app.route, "ReviewAndPay");
    assert.ok(sheet(app), "the sheet is open again");
    assert.ok(behind(app), "over Sell");
    assert.deepEqual(pressedChoice(app), [label]);
  });
}

test("a tab switch with the sheet open keeps chargeOpen; back on Sell the sheet opens again with the same sale", async () => {
  const app = await open();
  // The Owed tab's own handler (switchTab), taken from the bar while it shows: with the sheet open the bar is
  // covered, and the handler reads the current route, so it switches from the sheet as a tab tap would.
  const owedTab = [...walk(app.tabBar())].find((node) => node.type === "button" && node.props?.["data-tab"] === "PeopleWhoOweYou");
  await openSheet(app);
  await app.tap("Owe");
  await owedTab.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await app.settle();
  assert.equal(app.route, "PeopleWhoOweYou", "on the Owed tab");
  assert.equal(chargeOpen(app), true, "a tab switch keeps chargeOpen");
  await app.tab("Sell");
  assert.equal(app.route, "ReviewAndPay", "Sell opens the sheet again");
  assert.ok(sheet(app));
  assert.deepEqual(pressedChoice(app), ["Owe"]);
  assert.deepEqual(cartOf(app), [["Bread", 1]]);
  // Closing it then stays closed on the next return.
  await app.tap("Close");
  assert.equal(app.route, "SellWithItems");
  await app.tab("Money");
  await app.tab("Sell");
  assert.equal(app.route, "SellWithItems", "closed stays closed");
});

test("after a cash save: Sell with the strip (V2-4, no end screen), an empty draft and no sheet", async () => {
  const app = await open();
  await openSheet(app);
  await app.tap(/^Done$/);
  app.expectSaleStrip("the cash sale"); // the draft and chargeOpen are gone
  assert.equal(app.route, "SellWithItems");
  assert.equal(sheet(app), null);
  assert.deepEqual(cartOf(app), []);
  const sale = (await db.transactions.toArray()).find((row) => row.amountPesewas === 500 && row.payment_method === "cash");
  assert.ok(sale, "one cash sale of Bread, as before");
});

test("the keypad sale (15): Next opens the same sheet over 15; the X shows 15 with the amount", async () => {
  await db.products.clear();
  const app = await open();
  assert.equal(app.route, "Sell");
  await app.keys(["7"]);
  await app.tap(/^Next · /);
  assert.equal(app.route, "ReviewAndPay");
  assert.ok(sheet(app));
  assert.ok(behind(app), "15 below");
  assert.match(textOf(sheet(app)), /Other amount|7\.00/);
  await app.tap("Close");
  assert.equal(app.route, "Sell");
  assert.equal(app.params.amountPesewas, 700);
});

test("the window widened with the sheet open: D9 with the cart and the choice, no sheet, chargeOpen gone", async () => {
  const app = await open();
  await openSheet(app);
  await app.tap("Owe");
  await app.resize(1280);
  assert.equal(app.route, "SellWithItems", "D9 on the items route");
  assert.equal(sheet(app), null, "no sheet on wide");
  assert.equal(behind(app), null);
  assert.equal(chargeOpen(app), false, "chargeOpen cleared on wide");
  assert.deepEqual(cartOf(app), [["Bread", 1]]);
});

test("wide (1280): no sheet; D9 and the page as before", async () => {
  const app = await open(1280);
  assert.equal(app.route, "SellWithItems");
  await app.tap(/^B?Bread/);
  if (app.route === "HowManyItem") await app.tap(/^Add 1/);
  assert.equal(sheet(app), null);
  await app.tap("MoMo");
  await app.tap("Next");
  assert.equal(app.route, "MoMoChoice");
  await app.tap("Back");
  assert.equal(app.route, "SellWithItems", "D9");
  assert.equal(sheet(app), null, "never the sheet on wide");
  assert.equal(chargeOpen(app), false);
});
