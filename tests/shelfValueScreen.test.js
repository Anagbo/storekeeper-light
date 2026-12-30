import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { becomeRole, freshShop, goTo, openAs } from "./helpers/roleApp.js";

// rules_global.stock_leftovers points 1, 4 and 5 on the real PosApp: the card Money on your shelf on the
// Stock screen. Records are made by the app's own saves, all earlier today.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const HEADING = "Money on your shelf";
const ONE = "1 item with no cost is not counted.";
const TWO = "2 items with no cost are not counted.";
const HIDDEN = "Amounts are hidden";
const PIN = "4821";
const WIDTHS = [["phone", undefined], ["wide", 1280]];

let m;
let shopId;
let app;
let saves = 0;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.ownerLock.loadOwnerLock();
  saves = 0;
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

// The first milliseconds of today, one for each save, so they keep their order.
const next = () => new Date().setHours(0, 0, 0, 0) + (saves += 1);
const counted = (name) => m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
const deliver = (item, units, unitCostPesewas) => m.stock.recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now: next() });
async function sell(item, units) {
  const now = next();
  await m.sales.recordCashSale({
    amountPesewas: units * 500, attemptId: `shelf-${saves}`, now,
    saleItems: [saleLine({ productId: item.id, name: item.name, unit: "piece", quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true })]
  });
}
async function stocked(name, units, cost) {
  const item = await counted(name);
  await deliver(item, units, cost);
  return item;
}
// A salesperson records what arrived, so it has no cost.
async function arrivedWithoutCost(name, units) {
  const item = await counted(name);
  await becomeRole(m, shopId, "salesperson");
  await deliver(item, units, null);
  await becomeRole(m, shopId, "owner");
  return item;
}

// By hand: Rice 10 at 3.00 and 5 at 3.50, 12 sold: 3 left at 3.50 = 10.50. Oil 4 at 6.00 = 24.00. Soap 2 at 0.40 = 0.80.
// Gone is removed, Sold out has nothing left. Total 35.30.
const ROWS = [["Oil", "₵24.00"], ["Rice", "₵10.50"], ["Soap", "₵0.80"]];
async function shop() {
  const rice = await stocked("Rice", 10, 300);
  await deliver(rice, 5, 350);
  await sell(rice, 12);
  await stocked("Oil", 4, 600);
  await stocked("Soap", 2, 40);
  const empty = await stocked("Sold out", 3, 700);
  await sell(empty, 3);
  const gone = await stocked("Gone", 9, 900);
  await m.products.removeProduct(gone.id);
  return { rice };
}

async function openStock({ width, role = "owner" } = {}) {
  app = await openAs(m, shopId, role, { width });
  await goTo(app, "HowMyStockFared");
}
const takeRight = async (name) => {
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL.filter((right) => right !== name), limits: {}, planId: "test" }, { replace: true });
  await app.settle();
};

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const card = () => marked("data-shelf-list")[0];
const tidy = (node) => textOf(node).replace(/\s+/g, " ").trim();
const rows = () => marked("data-shelf-row").map((row) => [...marked("data-row-name", row), ...marked("data-row-fact", row)].map(tidy));
const total = () => marked("data-shelf-total").map(tidy);
// Every delivery cost that a screen holds in memory now.
const costsHeld = () => [...app.view.instances.values()].flatMap(({ hooks }) => hooks)
  .filter((hook) => hook?.value?.items instanceof Map)
  .flatMap((hook) => [...hook.value.items.values()].flatMap(({ batches }) => batches.map(({ unitCostPesewas }) => unitCostPesewas)));
const noCard = () => {
  assert.equal(card(), undefined);
  assert.ok(!app.text().includes(HEADING));
  assert.doesNotMatch(app.text(), /35\.30|24\.00/);
};

for (const [layout, width] of WIDTHS) {
  test(`${layout}: the total and each item, biggest first, between How my stock fared and Running out soon (stock_page_order)`, async () => {
    await shop();
    await openStock({ width });
    assert.equal(app.route, "HowMyStockFared");
    assert.deepEqual(total(), ["₵35.30"]);
    assert.deepEqual(rows(), ROWS);
    assert.match(tidy(card()), /^Money on your shelf ?₵35\.30 ?At what you paid/);
    assert.equal(marked("data-shelf-no-cost").length, 0);
    assert.equal(marked("data-show-more", card()).length, 0);
    const text = app.text();
    const places = ["How my stock fared", HEADING, "Running out soon"].map((heading) => text.indexOf(heading));
    assert.ok(places[0] >= 0 && places[0] < places[1] && places[1] < places[2], `the order of the cards: ${places}`);
  });

  test(`${layout}: a person who may not see profit has no card, and no cost is read`, async () => {
    await shop();
    await openStock({ width });
    assert.ok(costsHeld().includes(600), "control: the owner's screen holds the costs");
    await takeRight("view_profit");
    assert.equal(app.route, "HowMyStockFared");
    assert.ok(app.text().includes("Running out soon"), "control: the rest of the screen stays");
    noCard();
    assert.ok(costsHeld().length > 0 && costsHeld().every((cost) => cost === null), "no cost in the figures");
  });

  test(`${layout}: a salesperson never reaches it, and no cost is read`, async () => {
    await shop();
    await openStock({ width, role: "salesperson" });
    noCard();
    assert.deepEqual(rows(), []);
    assert.deepEqual(costsHeld(), []);
  });

  test(`${layout}: a locked phone never reaches it, and no cost is read`, async () => {
    await shop();
    await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Owner" });
    await m.loadAuth();
    await openStock({ width });
    assert.deepEqual(total(), ["₵35.30"], "control: unlocked");
    assert.equal(await m.stockBatches.canSeeBatchCosts(), true, "control: unlocked");
    await m.ownerLock.setLockPin(PIN);
    await app.settle();
    await goTo(app, "HowMyStockFared");
    noCard();
    assert.deepEqual(costsHeld(), []);
    assert.equal(await m.stockBatches.canSeeBatchCosts(), false);
  });

  test(`${layout}: another seller chosen on a shared phone: the screen closes`, async () => {
    await shop();
    const person = (userId, name) => ({ userId, name, role: "salesperson", hasOwnPin: true });
    const [ama, kofi] = [person("u-1", "Ama"), person("u-2", "Kofi")];
    await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [ama, kofi] });
    m.sellingAs.chooseSeller(ama, shopId);
    app = await openAs(m, shopId, "sellerWithEveryRight", { width });
    await goTo(app, "MyMoney");
    marked("data-more-details-row")[0].props.onClick();
    await app.settle();
    await app.tap("Stock");
    assert.deepEqual(total(), ["₵35.30"], "control: the signed-in person");
    m.sellingAs.chooseSeller(kofi, shopId);
    await app.settle();
    assert.equal(app.route, "MyMoney");
    noCard();
  });
}

test("profit switched off in Settings: no card and no cost is read", async () => {
  await shop();
  await m.preferences.setPreference("showEstimatedProfit", false);
  await openStock();
  assert.ok(app.text().includes("Running out soon"), "control: the rest of the screen");
  noCard();
  assert.ok(costsHeld().length > 0 && costsHeld().every((cost) => cost === null));
});

test("items with no cost: one, then two, are said and are in no row and not in the total", async () => {
  await shop();
  await arrivedWithoutCost("Salt", 5);
  await openStock();
  assert.deepEqual(marked("data-shelf-no-cost").map(tidy), [ONE]);
  assert.deepEqual(total(), ["₵35.30"]);
  assert.deepEqual(rows(), ROWS);
  close();
  await arrivedWithoutCost("Tea", 5);
  await openStock();
  assert.deepEqual(marked("data-shelf-no-cost").map(tidy), [TWO]);
  assert.deepEqual(total(), ["₵35.30"]);
  assert.deepEqual(rows(), ROWS);
});

const NOTHING_TO_VALUE = [
  ["a shop with no items", async () => {}],
  ["counted items with no stock", async () => {
    await counted("Never arrived");
    const soldOut = await stocked("Sold out", 3, 700);
    await sell(soldOut, 3);
  }]
];

for (const [layout, width] of WIDTHS) {
  for (const [what, make] of NOTHING_TO_VALUE) {
    test(`${layout}: ${what}: no card, and Running out soon stays under How my stock fared`, async () => {
      await make();
      await openStock({ width });
      const text = app.text();
      const places = ["How my stock fared", "Running out soon"].map((heading) => text.lastIndexOf(heading));
      assert.ok(places[0] >= 0 && places[0] < places[1], `the order of the cards: ${places}`);
      assert.equal(card(), undefined);
      assert.ok(!text.includes(HEADING));
      assert.deepEqual(total(), []);
    });
  }

  test(`${layout}: only goods with no cost: the card with a total of 0 and the line, and no rows`, async () => {
    await arrivedWithoutCost("Salt", 5);
    await openStock({ width });
    assert.deepEqual(total(), ["₵0.00"]);
    assert.deepEqual(marked("data-shelf-no-cost").map(tidy), [ONE]);
    assert.deepEqual(rows(), []);
  });
}

test("Hide amounts: dots for the total and every row, and the line that says so; the names stay", async () => {
  await shop();
  await openStock();
  assert.ok(!tidy(card()).includes(HIDDEN));
  close();
  await m.preferences.saveHideAmounts(true);
  await openStock();
  assert.deepEqual(total(), ["₵ ••••"]);
  assert.deepEqual(rows(), ROWS.map(([name]) => [name, "₵ ••••"]));
  assert.ok(tidy(card()).includes(HIDDEN));
  assert.doesNotMatch(tidy(card()), /\d/);
  for (const node of walk(card())) assert.doesNotMatch(JSON.stringify(node?.props?.style ?? {}), /cqi/, "the size of the total does not tell its length");
});

test("Show more: 5 items at first, then 5 more; the total is of all of them", async () => {
  for (let number = 1; number <= 11; number += 1) await stocked(`Item ${number}`, 1, number * 100);
  await openStock();
  assert.equal(rows().length, 5);
  assert.deepEqual(rows()[0], ["Item 11", "₵11.00"]);
  assert.deepEqual(total(), ["₵66.00"]);
  marked("data-show-more", card())[0].props.onClick();
  await app.settle();
  assert.equal(rows().length, 10);
  marked("data-show-more", card())[0].props.onClick();
  await app.settle();
  assert.equal(rows().length, 11);
  assert.equal(marked("data-show-more", card()).length, 0);
});

test("it is not profit: Estimated profit on My money and the Profit of a delivery are the same with goods on the shelf", async () => {
  const rice = await stocked("Rice", 4, 300);
  await sell(rice, 4);
  const profit = /Estimated profit\D*₵8\.00/; // 4 x (5.00 - 3.00)
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MyMoney");
  assert.match(app.text(), profit);
  close();
  await stocked("Oil", 4, 600);
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MyMoney");
  assert.match(app.text(), profit);
  assert.doesNotMatch(app.text(), /24\.00/);
  await goTo(app, "HowMyStockFared");
  assert.deepEqual(total(), ["₵24.00"], "control: there is something on the shelf");
  const profits = marked("data-stock-row-line").filter((line) => line.props["data-stock-row-line"] === "Profit").map(tidy);
  assert.deepEqual(profits, ["Profit ₵0.00", "Profit ₵8.00"]);
});

test("the value is used by the card and by the exported table of the same screen, and by nothing else", () => {
  const files = readdirSync("src", { recursive: true }).filter((name) => /\.jsx?$/.test(name));
  const users = files.filter((name) => /shelfValue\.js"/.test(readFileSync(join("src", name), "utf8"))).map((name) => name.replaceAll("\\", "/"));
  // pos/viewerHomeFigures.js: Home of the owner who may only look shows the same value on its Stock card, and only with
  // his profit switch on (decideKinds gives "number" without it, so the value is neither read nor drawn).
  assert.deepEqual(users.sort(), ["export/stockNowTable.js", "pos/MoneyOnShelf.jsx", "pos/viewerHomeFigures.js"]);
});

test("opening the screen writes no record and logs nothing", async () => {
  await shop();
  const dump = async () => JSON.stringify(await Promise.all([...m.db.tables, ...m.appDb.tables].map(async (table) => [table.name, await table.toArray()])));
  const methods = ["log", "info", "debug"];
  const original = methods.map((name) => console[name]);
  const logged = [];
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MoreDetails");
  const before = await dump();
  for (const name of methods) console[name] = (...args) => logged.push(args);
  try {
    await app.tap("Stock");
    assert.deepEqual(total(), ["₵35.30"], "control: the card is there");
    assert.equal(await dump(), before);
  } finally {
    methods.forEach((name, index) => { console[name] = original[index]; });
  }
  assert.deepEqual([...logged, ...app.errors, ...app.warnings], []);
});
