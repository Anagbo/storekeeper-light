import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";

// D6 run 3 (rules_global.delivery_correction points 1 to 3, 8 and 9), the real PosApp: Correct on a line of the
// Deliveries screen and its sheet. The data layer alone is in deliveryCorrection.test.js.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const AMA = { userId: "u-1", name: "Ama", role: "salesperson", hasOwnPin: true };
const KOFI = { userId: "u-2", name: "Kofi", role: "salesperson", hasOwnPin: true };
const PIN = "4821";
const COUNTED = "Stock was counted after this delivery.";
const FAILED = "Could not correct this delivery.";
const realNow = Date.now;

let m;
let shopId;
let app;
let rice;

beforeEach(async () => {
  globalThis.HTMLElement ??= class {};
  ({ m, shopId } = await freshShop());
  m.ownerLock.resetOwnerLockMemory();
  await m.ownerLock.loadOwnerLock();
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  rice = await counted("Rice");
});
afterEach(() => {
  Date.now = realNow;
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.sellingAs.resetSellingAs();
  m.sellerList.resetSellerListMemory();
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});

const counted = (name, unit = "piece") => m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit, countedQuantityMilli: null } });
const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
const deliver = async (day, units, unitCostPesewas = null, fields = {}) =>
  (await m.stock.recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: units * 1000, unitCostPesewas }], now: at(day), ...fields }))[0];
const sell = (day, units) => m.sales.recordCashSale({
  amountPesewas: units * 500, attemptId: `correct-${day}`, now: at(day),
  saleItems: [saleLine({ productId: rice.id, name: "Rice", unit: "piece", quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true })]
});

const signIn = (role, capabilities) => m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities, limits: {}, planId: "test" }, { replace: true });

// The Deliveries screen of Rice. without / capabilities: what the account may do.
async function open({ role = "owner", width, without, capabilities = without && ALL.filter((name) => !without.includes(name)) } = {}) {
  app = await openAs(m, shopId, role, { width });
  if (capabilities) {
    await signIn(role, capabilities);
    await app.settle();
  }
  await goTo(app, "ItemDeliveries", { itemId: rice.id });
  assert.equal(app.route, "ItemDeliveries");
}

const nodes = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const card = (node) => {
  const heading = [...walk(node)].find((child) => child.type === "h2");
  return [...[...walk(heading)].filter((child) => child.type === "span"), ...nodes("data-delivery-line", node)].map((child) => textOf(child).trim());
};
const cards = () => nodes("data-delivery").map(card);
const corrects = () => nodes("data-correct-delivery");
const sheet = () => nodes("data-correct-delivery-form")[0] ?? null;
const save = () => nodes("data-correct-save")[0];
const fieldsOf = () => [...walk(sheet())].filter((node) => node.type === "input");
const typed = () => fieldsOf().map((node) => node.props.value);
const standing = async () => {
  const events = await m.db.stockEvents.toArray();
  const undone = new Set(events.map(({ reversalOf }) => reversalOf).filter(Boolean));
  return events.filter((event) => event.kind === "in" && !event.reversalOf && !undone.has(event.id));
};
const item = () => m.db.products.get(rice.id);

// Correct on the card in this place (0 = the newest).
async function tapCorrect(place = 0) {
  corrects()[place].props.onClick();
  await app.settle();
  assert.ok(sheet(), "the sheet is open");
}
// refused: the sheet stays. The test's queries are not read again then: they are undefined for a moment, which a
// real live query never is, and the screen would draw its sheet anew.
async function tapSave({ refused = false } = {}) {
  assert.equal(Boolean(save().props.disabled), false, "Save can be pressed");
  await save().props.onClick();
  if (!refused) reloadQueries();
  await app.settle();
}

for (const width of [undefined, 800, 1280]) {
  test(`${width ?? "phone"}: the owner corrects a line: its card, on hand, the figures and the item cost follow`, async () => {
    await deliver(1, 10, 300);
    await deliver(5, 10, 350);
    await sell(6, 12);
    await open({ width });
    assert.equal(corrects().length, 2, "on every line");
    assert.deepEqual(corrects().map(textOf), ["Correct", "Correct"]);
    await tapCorrect(0);
    assert.equal(nodes("data-wide-dialog").length, width ? 1 : 0, "a dialog on wide");
    assert.equal(nodes("data-correct-delivery-sheet").length, width ? 0 : 1, "a bottom sheet on the phone");
    assert.match(textOf(sheet()), /^Correct this deliveryRiceArrived on05\/11\/2026Quantity−\+Paid for one₵SaveCancel$/);
    assert.deepEqual(typed(), ["10", "3.50"], "filled with the line");

    await app.type("Quantity Rice", "6");
    await app.type("Paid for one", "4");
    await tapSave();
    assert.equal(sheet(), null, "the sheet is gone");
    assert.deepEqual(cards(), [
      ["Arrived 05/11/2026", "6", "Paid for one₵4.00", "Sold2", "Left4", "Sales₵10.00", "Profit₵2.00", "First sale06/11/2026"],
      ["Arrived 01/11/2026", "10", "Paid for one₵3.00", "Sold10", "Left0", "Sales₵50.00", "Profit₵20.00", "First sale06/11/2026", "Sold out06/11/2026", "Days to sell out5"]
    ]);
    const { onHandMilli, cost_price_pesewas } = await item();
    assert.deepEqual([onHandMilli, cost_price_pesewas], [4_000, 400]);
  });
}

test("a corrected line can be corrected again", async () => {
  await deliver(1, 10, 300);
  await open();
  for (const quantity of ["12", "8"]) {
    await tapCorrect();
    await app.type("Quantity Rice", quantity);
    await tapSave();
    assert.equal(cards()[0][1], quantity);
  }
  assert.equal((await item()).onHandMilli, 8_000);
  assert.equal(corrects().length, 1);
});

test("only deliveries have Correct: not the stock at the start, nor found stock", async () => {
  await m.stock.recordStockCount({ productId: rice.id, countedQuantityMilli: 4_000, now: at(1) });
  await deliver(2, 5, 300);
  await open();
  assert.equal(nodes("data-stock-group").length, 1);
  assert.equal(corrects().length, 1);
});

test("a salesperson, a plan without correct_debts, and a right taken away: no Correct", async () => {
  await deliver(1, 10, 300);
  // A salesperson who may see the screen: only correct_debts decides.
  for (const options of [{ role: "salesperson", capabilities: ["view_reports", "receive_stock"] }, { without: ["correct_debts"] }]) {
    await open(options);
    assert.equal(cards().length, 1, "the delivery is shown");
    assert.equal(corrects().length, 0, JSON.stringify(options));
    app.unmount();
    app.restoreConsole();
  }
  await open();
  await tapCorrect();
  await signIn("owner", ALL.filter((name) => name !== "correct_debts"));
  await app.settle();
  assert.equal(sheet(), null, "an open sheet goes too");
  assert.equal(corrects().length, 0);
});

test("a locked phone: the screen and its sheet close, and cannot be opened", async () => {
  await deliver(1, 10, 300);
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: realNow() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Ama" });
  await m.loadAuth();
  await open();
  await tapCorrect();
  await m.ownerLock.setLockPin(PIN);
  await app.settle();
  assert.equal(m.ownerLock.isLocked(), true);
  assert.equal(corrects().length, 0);
  assert.equal(sheet(), null);
  await goTo(app, "ItemDeliveries", { itemId: rice.id });
  assert.equal(corrects().length, 0);
  assert.equal(cards().length, 0);
});

test("a shared phone: no Correct while somebody else is chosen", async () => {
  await deliver(1, 10, 300);
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [AMA, KOFI] });
  m.sellingAs.chooseSeller(AMA, shopId);
  await open({ role: "sellerWithEveryRight" });
  await tapCorrect();
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  assert.equal(corrects().length, 0);
  assert.equal(sheet(), null);
  assert.notEqual(app.route, "ItemDeliveries");
});

test("Save is off until the quantity or the cost differs, and off again when both are back", async () => {
  await deliver(1, 10, 300);
  await open();
  await tapCorrect();
  const off = () => Boolean(save().props.disabled);
  assert.equal(off(), true);
  await app.type("Quantity Rice", "11");
  assert.equal(off(), false);
  await app.type("Quantity Rice", "10");
  assert.equal(off(), true);
  await app.type("Paid for one", "3");
  assert.equal(off(), true, "3 is 3.00");
  await app.type("Paid for one", "3.10");
  assert.equal(off(), false);
  await app.type("Paid for one", "3.00");
  assert.equal(off(), true);
  await app.type("Quantity Rice", "");
  assert.equal(off(), true);
  assert.match(textOf(sheet()), /Enter a valid number\./);
  await app.tap("More Rice");
  assert.deepEqual([typed()[0], off()], ["1", false]);
  await app.tap("Less Rice");
  assert.deepEqual([typed()[0], off()], ["0", false], "0 removes the line");
  assert.equal(app.button("Less Rice").props.disabled, true);
  await app.tap("Cancel");
  assert.equal(sheet(), null);
  assert.equal(await m.db.stockEvents.count(), 1, "nothing was written");
});

test("the quantity alone: an older line keeps its own cost, not the item's", async () => {
  await deliver(1, 10, 300);
  await deliver(5, 10, 350);
  await open();
  await tapCorrect(1);
  await app.type("Quantity Rice", "9");
  await tapSave();
  assert.deepEqual(cards().map(([arrived, quantity, cost]) => [arrived, quantity, cost]), [["Arrived 05/11/2026", "10", "Paid for one₵3.50"], ["Arrived 01/11/2026", "9", "Paid for one₵3.00"]]);
  assert.equal((await item()).cost_price_pesewas, 350);
});

test("profit switched off in Settings: the cards have no cost, and a corrected quantity still keeps the cost", async () => {
  await deliver(1, 10, 300);
  await deliver(5, 10, 350);
  await m.preferences.setPreference("showEstimatedProfit", false);
  await open();
  assert.doesNotMatch(app.text(), /Paid for one/);
  await tapCorrect(1);
  assert.deepEqual(typed(), ["10", "3.00"]);
  await app.type("Quantity Rice", "9");
  await tapSave();
  assert.deepEqual((await standing()).map((event) => [event.signedQuantityMilli, event.unitCostPesewas]).sort((left, right) => left[0] - right[0]), [[9_000, 300], [10_000, 350]]);
});

test("a corrected line stays in its place among lines of one day", async () => {
  for (const [hour, units] of [[8, 1], [9, 2], [10, 3]]) await deliver(6, units, 300, { arrivedAt: at(4, 0), now: at(6, hour) });
  await open();
  assert.deepEqual(cards().map((lines) => lines[1]), ["3", "2", "1"]);
  await tapCorrect(1);
  await app.type("Quantity Rice", "20");
  await tapSave();
  assert.deepEqual(cards().map((lines) => lines.slice(0, 2)), [["Arrived 04/11/2026", "3"], ["Arrived 04/11/2026", "20"], ["Arrived 04/11/2026", "1"]]);
});

test("quantity 0 removes the line, whatever is in the cost field", async () => {
  await deliver(1, 10, 300);
  await deliver(5, 4, 350);
  await open();
  await tapCorrect(0);
  await app.type("Paid for one", "");
  await app.type("Quantity Rice", "0");
  await tapSave();
  assert.equal(sheet(), null);
  assert.deepEqual(cards().map((lines) => lines[0]), ["Arrived 01/11/2026"]);
  assert.equal((await item()).onHandMilli, 10_000);
  assert.equal((await standing()).length, 1);
});

test("counted since: its line on the sheet, Save stays off, the typed values stay and nothing is written", async () => {
  await deliver(1, 10, 300);
  await m.stock.recordStockCount({ productId: rice.id, countedQuantityMilli: 8_000, now: at(3) });
  await open();
  const before = await m.db.stockEvents.toArray();
  await tapCorrect();
  await app.type("Quantity Rice", "12");
  await app.type("Paid for one", "4");
  await tapSave({ refused: true });
  assert.ok(sheet(), "still open");
  const alert = [...walk(sheet())].find((node) => node.props?.role === "alert");
  assert.equal(textOf(alert), COUNTED);
  assert.doesNotMatch(app.text(), new RegExp(FAILED));
  assert.deepEqual(typed(), ["12", "4"]);
  assert.equal(save().props.disabled, true);
  await app.type("Quantity Rice", "13");
  assert.equal(save().props.disabled, true, "another number does not help");
  assert.deepEqual(await m.db.stockEvents.toArray(), before);
});

// How a correction fails otherwise, between opening the sheet and Save.
for (const [name, breakIt] of [
  ["already corrected", async (line) => { await m.stock.correctDeliveryLine({ stockEventId: line.id, quantityMilli: 5_000, unitCostPesewas: 300 }); }],
  ["no longer counted", async () => { await m.db.products.update(rice.id, { trackStock: false }); }],
  ["this phone's clock is behind", async () => { Date.now = () => at(1) - 1_000; }]
]) {
  test(`${name}: the general line, the sheet stays open with the typed values, nothing is written`, async () => {
    const line = await deliver(1, 10, 300);
    await open();
    await tapCorrect();
    await app.type("Quantity Rice", "12");
    await breakIt(line);
    const before = await m.db.stockEvents.toArray();
    await tapSave({ refused: true });
    assert.ok(sheet(), "still open");
    assert.equal(textOf([...walk(sheet())].find((node) => node.props?.role === "alert")), FAILED);
    assert.doesNotMatch(app.text(), new RegExp(COUNTED));
    assert.deepEqual(typed(), ["12", "3.00"]);
    assert.deepEqual(await m.db.stockEvents.toArray(), before);
  });
}

test("two quick taps on Save correct the line once", async () => {
  await deliver(1, 10, 300);
  await open();
  await tapCorrect();
  await app.type("Quantity Rice", "12");
  const { onClick } = save().props;
  onClick();
  onClick();
  await app.settle();
  assert.equal(await m.db.stockEvents.count(), 3, "the line, its reversal and the new one");
  assert.equal(sheet(), null);
});

test("without set_costs: no cost field, and the correction sends no cost", async () => {
  await deliver(1, 10, 300);
  await open({ without: ["set_costs"] });
  await tapCorrect();
  assert.equal(nodes("data-correct-cost").length, 0);
  assert.doesNotMatch(textOf(sheet()), /Paid for one|₵/);
  assert.deepEqual(typed(), ["10"]);
  await app.type("Quantity Rice", "12");
  await tapSave();
  assert.equal(sheet(), null);
  const [line] = await standing();
  assert.deepEqual([line.signedQuantityMilli, line.unitCostPesewas], [12_000, undefined]);
});

test("Hide amounts: the cards keep their cost hidden, also after a correction", async () => {
  await deliver(1, 10, 300);
  await m.preferences.saveHideAmounts(true);
  await open();
  const hiddenCost = () => cards()[0].find((text) => text.startsWith("Paid for one"));
  assert.match(hiddenCost(), /^Paid for one₵ ••••$/);
  await tapCorrect();
  await app.type("Quantity Rice", "12");
  await tapSave();
  assert.equal(cards()[0][1], "12");
  assert.match(hiddenCost(), /^Paid for one₵ ••••$/);
});

test("the words, exactly", () => {
  const words = {
    "deliveries.correct": "Correct",
    "deliveries.correctTitle": "Correct this delivery",
    "deliveries.quantity": "Quantity",
    "stock.paidForOne": "Paid for one",
    "stock.arrivedOn": "Arrived on",
    "items.save": "Save",
    "staff.cancel": "Cancel",
    "deliveries.countedSince": COUNTED,
    "deliveries.correctFailed": FAILED
  };
  for (const [key, text] of Object.entries(words)) assert.equal(m.posText(key), text, key);
});
