import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// rules_global.stock_leftovers points 2 and 5 on the real PosApp: the card Running out soon on the Stock screen,
// and the delivery rows under it, 10 at a time. Records are made by the app's own saves, before `now`.
const DAY = 86_400_000;
const NOTE = "Based on what you sold in the last 30 days.";
const EMPTY = "Nothing looks like running out in the next 14 days.";
const NO_DATA = "Not enough sales yet to tell how long your stock will last.";
const PIN = "4821";
const WIDTHS = [["phone", undefined], ["wide", 1280]];

let m;
let shopId;
let app;
let attempts = 0;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.ownerLock.loadOwnerLock();
});
afterEach(() => {
  close();
  m.sellingAs.resetSellingAs();
  m.sellerList.resetSellerListMemory();
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});
function close() {
  app?.unmount();
  app?.restoreConsole();
  app = null;
}

const ago = (days) => Date.now() - days * DAY - 60_000;
const counted = (name) => m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
const deliver = (now, item, units) => m.stock.recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas: 300 }], now });
async function sell(days, item, units) {
  attempts += 1;
  await m.sales.recordCashSale({
    amountPesewas: units * 500, attemptId: `run-out-${attempts}`, now: ago(days),
    saleItems: [saleLine({ productId: item.id, name: item.name, unit: "piece", quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true })]
  });
}

// An item delivered 40 days ago and sold `each` on each of `saleDays` days.
async function moving(name, delivered, each, saleDays = [3, 2, 1]) {
  const item = await counted(name);
  await deliver(ago(40), item, delivered);
  for (const days of saleDays) await sell(days, item, each);
  return item;
}

async function openStock({ width, role = "owner" } = {}) {
  app = await openAs(m, shopId, role, { width });
  await goTo(app, "HowMyStockFared");
  assert.equal(app.route, "HowMyStockFared");
}

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const card = () => marked("data-run-out-list")[0];
const tidy = (node) => textOf(node).replace(/\s+/g, " ").trim();
const rows = () => marked("data-run-out-row").map((row) => [...marked("data-row-name", row), ...marked("data-row-fact", row)].map(tidy));
const deliveryRows = () => marked("data-stock-row");
async function more(tree) {
  marked("data-show-more", tree)[0].props.onClick();
  await app.settle();
}

for (const [layout, width] of WIDTHS) {
  test(`${layout}: the card lists the name, the days line and what is left, soonest first, under the deliveries`, async () => {
    await moving("Rice", 10, 3); // 1 left, 9 sold: 3 days
    await moving("Soap", 31, 10); // 1 left, 30 sold: 1 day
    await moving("Salt", 91, 30); // 1 left, 90 sold: 0 days
    await moving("Oil", 90, 30); // none left
    await moving("Milk", 100, 1); // 970 days
    await moving("Tea", 3, 1, [2, 1]); // sold on 2 days only
    const gone = await moving("Gone", 10, 3);
    await m.products.removeProduct(gone.id);
    await openStock({ width });
    // rules_global.column_headings point 9: the words stand once, in the headings.
    assert.deepEqual([...walk(card())].filter((node) => node.type === "th" && node.props.scope === "col").map(tidy), ["Item", "Days left", "Left"]);
    assert.deepEqual(rows(), [["Salt", "Less than 1", "1"], ["Soap", "About 1", "1"], ["Rice", "About 3", "1"]]);
    const own = tidy(card());
    assert.ok(own.startsWith(`Running out soon ${NOTE}`) || own.startsWith(`Running out soon${NOTE}`), own);
    const text = app.text();
    // The section comes first (rules_global.stock_page_order point 1, 24 Dec 2026).
    assert.ok(text.indexOf("How my stock fared") >= 0 && text.indexOf("How my stock fared") < text.indexOf("Running out soon"));
    assert.equal(marked("data-show-more", card()).length, 0);
    assert.doesNotMatch(own, /₵/);
  });
}

test("enough data and nothing within 14 days: the line that says so", async () => {
  await moving("Milk", 100, 1);
  await openStock();
  assert.match(tidy(card()), new RegExp(EMPTY));
  assert.doesNotMatch(app.text(), new RegExp(NO_DATA));
  assert.deepEqual(rows(), []);
});

test("no item with enough history and sales: the line that says so", async () => {
  const fresh = await counted("Fresh");
  await deliver(ago(13), fresh, 5);
  for (const days of [3, 2, 1]) await sell(days, fresh, 1);
  await moving("Twice", 10, 1, [2, 1]);
  await openStock();
  assert.match(tidy(card()), new RegExp(NO_DATA));
  assert.doesNotMatch(app.text(), new RegExp(EMPTY));
});

test("Hide amounts keeps the card as it is", async () => {
  await moving("Rice", 10, 3);
  await m.preferences.saveHideAmounts(true);
  await openStock();
  assert.deepEqual(rows(), [["Rice", "About 3", "1"]]);
});

test("Show more: 5 items at first, then 5 more, on the card", async () => {
  for (let number = 10; number <= 20; number += 1) await moving(`Item ${number}`, 10, 3);
  await openStock();
  assert.equal(rows().length, 5);
  await more(card());
  assert.equal(rows().length, 10);
  await more(card());
  assert.equal(rows().length, 11);
  assert.equal(marked("data-show-more", card()).length, 0);
});

test("the deliveries show 5 more at a time; Back from an item keeps them; another period starts at 5", async () => {
  const rice = await counted("Rice");
  const midnight = new Date().setHours(0, 0, 0, 0);
  for (let number = 0; number < 25; number += 1) await deliver(midnight + number, rice, 1);
  await openStock();
  assert.equal(deliveryRows().length, 5);
  for (const shown of [10, 15, 20]) {
    await more();
    assert.equal(deliveryRows().length, shown);
  }
  deliveryRows()[15].props.onClick();
  await app.settle();
  assert.equal(app.route, "ItemDeliveries");
  await app.tap("Back");
  assert.equal(deliveryRows().length, 20);
  await more();
  assert.equal(deliveryRows().length, 25);
  assert.equal(marked("data-show-more").length, 0);
  await app.tap("This month");
  assert.equal(deliveryRows().length, 5);
});

for (const [layout, width] of WIDTHS) {
  test(`${layout}: a salesperson never reaches it`, async () => {
    await moving("Rice", 10, 3);
    app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "HowMyStockFared");
    app.expectAtStart("salesperson");
    assert.equal(has(app, "Running out soon"), false);
  });

  test(`${layout}: another seller chosen on a shared phone: the screen closes`, async () => {
    await moving("Rice", 10, 3);
    const person = (userId, name) => ({ userId, name, role: "salesperson", hasOwnPin: true });
    const [ama, kofi] = [person("u-1", "Ama"), person("u-2", "Kofi")];
    await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [ama, kofi] });
    m.sellingAs.chooseSeller(ama, shopId);
    app = await openAs(m, shopId, "sellerWithEveryRight", { width });
    await goTo(app, "MyMoney");
    marked("data-more-details-row")[0].props.onClick();
    await app.settle();
    await app.tap("Stock");
    assert.equal(rows().length, 1, "control: the signed-in person");
    m.sellingAs.chooseSeller(kofi, shopId);
    await app.settle();
    assert.equal(app.route, "MyMoney");
    assert.equal(has(app, "Running out soon"), false);
  });

  test(`${layout}: a locked phone never reaches it`, async () => {
    await moving("Rice", 10, 3);
    await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + DAY, userId: "u-1", role: "owner", shopIds: [shopId], name: "Owner" });
    await m.loadAuth();
    await openStock({ width });
    assert.equal(rows().length, 1, "control: unlocked");
    await m.ownerLock.setLockPin(PIN);
    await app.settle();
    await goTo(app, "HowMyStockFared");
    assert.equal(has(app, "Running out soon"), false);
    assert.deepEqual(rows(), []);
  });
}
