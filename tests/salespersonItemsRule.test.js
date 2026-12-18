import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { becomeRole, freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// rules_global.sell_items_first 4: with “Salespersons must add items” on and an item in the shop, a
// salesperson (every seller of a shared phone too) has no switch and no Other amount, sees the quiet
// tile, and Next (Done on wide) waits for an item with “Add an item to continue.”. The owner is never
// limited; with no item, or the setting off, nothing changes; a draft on 15 from before keeps working.
const KOFI = { userId: "c3", name: "Kofi", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 };
const TILE = /Your owner needs items on every sale\./;
const WHY = /Add an item to continue\./;
let m;
let shopId;
let app;
afterEach(() => {
  app?.restoreConsole();
  app = null;
  m?.sellingAs.resetSellingAs();
});

async function shop({ requireItems = true, item = true } = {}) {
  ({ m, shopId } = await freshShop());
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  if (item) await m.products.createProduct({ name: "Rice", pricePesewas: 400 });
  if (requireItems) await m.shops.updateShopFields({ requireItems: true });
}

async function open(role, width) {
  app = await openAs(m, shopId, role, { width });
  await refresh();
}

async function refresh() {
  reloadQueries();
  await app.settle();
  reloadQueries();
  await app.settle();
}

// layout_v2 point 2: the app opens on Sell at every width (D9 on wide), so toSell taps nothing there; the
// sidebar's Sell row on D9 would push the keypad (15) over it.
async function sell() {
  await app.toSell();
  await refresh();
}

const nodes = () => [...walk(app.view.tree)];
const hasSwitch = () => nodes().some((node) => node.props?.role === "radiogroup");
const otherAmountTile = () => nodes().some((node) => node.props?.["data-other-amount"] !== undefined);
const primary = (re) => nodes().filter((node) => (node.type === "button" || /Button$/.test(node.type?.name ?? "")) && re.test(textOf(node).trim())).at(-1);

async function addRice() {
  await app.tap(/^R?Rice/);
  if (app.route === "HowManyItem") await app.tap("Add 1");
  await refresh();
}

test("phone salesperson: no switch, the tile, Next waits for an item with its reason; the pay step is unchanged", async () => {
  await shop();
  await open("salesperson");
  await sell(340);
  assert.equal(app.route, "SellWithItems", "Sell opens on Items");
  assert.equal(hasSwitch(), false, "no switch");
  assert.match(app.text(), TILE);
  assert.equal(primary(/^Next/).props.disabled, true);
  assert.equal(primary(/^Next/).props["aria-describedby"], "items-next-why");
  assert.match(app.text(), WHY);
  await addRice();
  assert.equal(primary(/^Next/).props.disabled, false, "Next once an item is in the sale");
  assert.doesNotMatch(app.text(), WHY);
  await app.tap(/^Next/);
  assert.equal(app.route, "ReviewAndPay", "the pay step after Next");
  assert.equal(hasSwitch(), false);
  await app.tap(/^Done/);
  app.expectSaleStrip("the pay step saves as before (V2-4: Sell with the strip)");
});

test("wide salesperson: no switch and no Other amount tile; Done waits for an item with its reason", async () => {
  await shop();
  await open("salesperson", 1280);
  await sell(1280);
  assert.equal(app.route, "SellWithItems");
  assert.equal(hasSwitch(), false);
  assert.equal(otherAmountTile(), false, "no Other amount tile");
  assert.match(app.text(), TILE);
  assert.equal(primary(/Done/).props.disabled, true);
  assert.match(app.text(), WHY);
  await addRice();
  assert.equal(primary(/Done/).props.disabled, false);
  assert.doesNotMatch(app.text(), WHY);
});

for (const width of [340, 1280]) {
  test(`${width}px owner: never limited (switch, no tile, Other amount on wide)`, async () => {
    await shop();
    await open("owner", width);
    await sell(width);
    assert.equal(hasSwitch(), true, "the owner keeps the switch");
    assert.doesNotMatch(app.text(), TILE);
    if (width >= 768) assert.equal(otherAmountTile(), true);
    await app.tap("Sell by amount");
    assert.equal(app.route, "Sell", "the owner can sell by amount");
  });
}

test("no item in the shop: the rule does nothing, the salesperson sells on the keypad", async () => {
  await shop({ item: false });
  await open("salesperson");
  await sell(340);
  assert.equal(app.route, "Sell");
  assert.doesNotMatch(app.text(), TILE);
  await app.keys(["5"]);
  // one_path_select_first (ITEM 27): the bottom button on 15 is Next · {total}.
  assert.equal(primary(/^Next · /).props.disabled, false);
});

test("the setting off: the salesperson has the switch and no tile", async () => {
  await shop({ requireItems: false });
  await open("salesperson");
  await sell(340);
  assert.equal(hasSwitch(), true);
  assert.doesNotMatch(app.text(), TILE);
});

test("shared phone: the chosen seller is limited too", async () => {
  await shop();
  await becomeRole(m, shopId, "salesperson");
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [KOFI] });
  await open("salesperson");
  m.sellingAs.chooseSeller(KOFI, shopId);
  await sell(340);
  assert.equal(app.route, "SellWithItems");
  assert.equal(hasSwitch(), false);
  assert.match(app.text(), TILE);
  assert.equal(primary(/^Next/).props.disabled, true);
});

test("a draft on 15 started before the setting arrived keeps working", async () => {
  await shop({ requireItems: false });
  await open("salesperson");
  await sell(340);
  await app.tap("Sell by amount");
  await app.keys(["5"]);
  // The setting arrives (as a pull writes it) while the amount is typed.
  await m.db.shop.update(shopId, { requireItems: true });
  await refresh();
  assert.equal(app.route, "Sell");
  assert.equal(app.params.amountPesewas, 500);
  // ITEM 14 (sell_items_first 1, part 6): the salesperson who must add items also has the switch on 15.
  assert.equal(hasSwitch(), true, "the switch stays on 15");
  await app.tap(/^Done/); // the one path: Next, Cash on 55, Done (posAppHarness)
  app.expectSaleStrip("the draft is still sold (V2-4: Sell with the strip)");
});
