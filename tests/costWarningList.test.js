import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// rules_global.stock_leftovers point 3: the Items list row (39), phone and wide, warns when the item's current cost
// is at or above its price. Only for set_costs with nobody else chosen on 87; the same gate for Cost not set.
const WARNING = "Selling price is not above the cost.";
const NO_COST = "Cost not set";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = { userId: "u-1", role: "owner", capabilities: ALL.filter((name) => !["view_reports", "view_profit", "set_costs", "choose_palette", "choose_export_look"].includes(name)), limits: {}, planId: "free" };
const PIN = "4821";
const WIDTHS = [["phone", undefined], ["wide", 1280]];
let m;
let shopId;
let app;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.ownerLock.loadOwnerLock();
  for (const [name, price, cost] of [["Above", "10", "12"], ["Equal", "10", "10"], ["Below", "10", "9.99"], ["Nocost", "10", ""], ["Noprice", "", "5"]]) {
    await m.products.createProduct({ name, price, cost });
  }
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});

const nodes = () => [...walk(app.view.tree)].filter((node) => typeof node.type === "string" && node.props);
const row = (name) => nodes().find((node) => /min-h-\[60px\]/.test(node.props.className ?? "") && textOf(node).startsWith(name));
const marked = (name, attribute) => [...walk(row(name))].filter((node) => node.props?.[attribute] !== undefined);
// name -> what the row says under the name.
const lines = () => Object.fromEntries(["Above", "Equal", "Below", "Nocost", "Noprice"].map((name) => {
  assert.ok(row(name), `the row of ${name}`);
  return [name, [...marked(name, "data-cost-price-warning"), ...marked(name, "data-cost-not-set")].map((node) => textOf(node))];
}));
const NOTHING = { Above: [], Equal: [], Below: [], Nocost: [], Noprice: [] };

async function showList(role, width) {
  app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await goTo(app, "MyItems");
  await app.settle();
  assert.equal(app.route, "MyItems");
}

for (const [layout, width] of WIDTHS) {
  test(`${layout}: the owner sees the warning at and above the price, and Cost not set; nothing below it or without a price`, async () => {
    await showList("owner", width);
    assert.deepEqual(lines(), { ...NOTHING, Above: [WARNING], Equal: [WARNING], Nocost: [NO_COST] });
  });

  test(`${layout}: a salesperson sees neither line`, async () => {
    await showList("salesperson", width);
    assert.deepEqual(lines(), NOTHING);
  });

  test(`${layout}: the free plan sees neither line`, async () => {
    await m.rememberShopAccounts([shopId], FREE, { replace: true });
    await showList(null, width);
    assert.deepEqual(lines(), NOTHING);
  });

  test(`${layout}: a locked phone sees neither line`, async () => {
    await m.ownerLock.loadOwnerLock();
    await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Owner" });
    await m.loadAuth();
    await showList("owner", width);
    assert.deepEqual(lines().Above, [WARNING], "control: unlocked");
    await m.ownerLock.setLockPin(PIN);
    await app.settle();
    await goTo(app, "MyItems");
    assert.deepEqual(lines(), NOTHING);
  });

  test(`${layout}: another seller chosen on a shared phone sees neither line, though the account may set costs`, async () => {
    await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [{ userId: "s-kofi", name: "Kofi" }] });
    m.sellingAs.chooseSeller({ userId: "s-kofi", name: "Kofi" }, shopId);
    await showList("sellerWithEveryRight", width);
    assert.deepEqual(lines(), NOTHING);
  });
}
