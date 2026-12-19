import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// The item's Deliveries (rules_global.analysis_screens points 3 and 4) on the real PosApp: the row on the item's
// details, phone and wide, and the screen it opens. Records are made by the app's own saves.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const OWNER = { userId: "u-1", name: "Ama", role: "owner", hasOwnPin: true };
const KOFI = { userId: "u-2", name: "Kofi", role: "salesperson", hasOwnPin: true };
const ROW = "Deliveries";

let m;
let shopId;
let app;
let rice;
let soap;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  rice = await m.products.createProduct({ name: "Rice", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  soap = await m.products.createProduct({ name: "Soap", pricePesewas: 300 });
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.sellingAs.resetSellingAs();
  m.sellerList.resetSellerListMemory();
});

// The owner's app; without: capabilities the plan does not have.
async function open({ width, role = "owner", without = [] } = {}) {
  app = await openAs(m, shopId, role, { width });
  if (without.length) {
    await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities: ALL.filter((name) => !without.includes(name)), limits: {}, planId: "test" }, { replace: true });
    await app.settle();
  }
  return app;
}

// The item's details: 40 on the phone, the Items page with the item in its pane on wide.
const details = (item, width) => (width ? goTo(app, "MyItems", { itemsSelected: item.id }) : goTo(app, "EditItem", { itemId: item.id }));

for (const width of [undefined, 800, 1280]) {
  const where = width ?? "phone";

  test(`row, ${where}: opens the item's Deliveries, and Back returns to the item`, async () => {
    await open({ width });
    await details(rice, width);
    await app.tap(ROW);
    assert.equal(app.route, "ItemDeliveries");
    assert.match(app.text(), /Deliveries/);
    assert.match(app.text(), /Rice/);
    assert.match(app.text(), /Oldest stock is counted as sold first\./);
    await app.tap("Back");
    assert.equal(app.route, width ? "MyItems" : "EditItem");
    assert.equal(has(app, ROW), true, "the same item is open again");
  });

  test(`row, ${where}: not for an item that is not counted, nor without view_reports`, async () => {
    await open({ width });
    await details(soap, width);
    assert.match(app.text(), /Count how many I have/);
    assert.equal(has(app, ROW), false);
    app.unmount();
    app.restoreConsole();
    await open({ width, without: ["view_reports"] });
    await details(rice, width);
    assert.match(app.text(), /Count how many I have/);
    assert.equal(has(app, ROW), false);
  });
}

test("row: typed values ask the leave question first", async () => {
  await open();
  await details(rice);
  await app.type("Price", "9");
  await app.tap(ROW);
  assert.equal(app.route, "EditItem");
  await app.tap("Leave");
  assert.equal(app.route, "ItemDeliveries");
});

test("route: a salesperson and a plan without view_reports are sent to the start", async () => {
  for (const options of [{ role: "salesperson" }, { without: ["view_reports"] }]) {
    await open(options);
    await goTo(app, "MyItems");
    assert.equal(has(app, ROW), false);
    await goTo(app, "ItemDeliveries", { itemId: rice.id });
    app.expectAtStart(JSON.stringify(options));
    app.unmount();
    app.restoreConsole();
  }
});

test("shared phone: no row, and the open screen closes, while somebody else is chosen", async () => {
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [OWNER, KOFI] });
  m.sellingAs.chooseSeller(OWNER, shopId);
  await open();
  await details(rice);
  await app.tap(ROW);
  assert.equal(app.route, "ItemDeliveries");
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  assert.equal(app.route, "EditItem");
  assert.equal(has(app, ROW), false);
});
