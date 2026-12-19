import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";

// D6 run 2 (rules_global.delivery_correction points 4, 8g and 9), the real PosApp: Undo with its seconds on the
// item list after Save on Stock arrived. The data layer alone is in deliveryCorrection.test.js.
const PIN = "4821";
const KOFI = { userId: "c3", name: "Kofi", pinSet: false };
const ESI = { userId: "u-1", name: "Esi", pinSet: false };
const realNow = Date.now;

let m;
let shopId;
let app;
let items;

beforeEach(async () => {
  globalThis.HTMLElement ??= class {};
  ({ m, shopId } = await freshShop());
  m.ownerLock.resetOwnerLockMemory();
  await m.ownerLock.loadOwnerLock();
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  m.dropStockUndo();
  items = [];
  for (const [name, price, cost, count] of [["Bread", "5", "3", 20_000], ["Milo", "8", "6", 7_000], ["Soap", "4", "2", 0]]) {
    items.push(await m.products.createProduct({ name, price, cost, stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: count } }));
  }
});
afterEach(() => {
  Date.now = realNow;
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.dropStockUndo();
  m.sellingAs.resetSellingAs();
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nodes = () => [...walk(app.view.tree)].filter((node) => node.props);
const strip = () => nodes().find((node) => node.type === "div" && node.props["data-stock-undo-strip"] !== undefined) ?? null;
const undoButton = () => nodes().find((node) => node.type === "button" && node.props["data-stock-undo"] !== undefined) ?? null;
const reversals = () => m.db.stockEvents.filter((event) => Boolean(event.reversalOf)).toArray();
const onHand = async () => (await m.db.products.bulkGet(items.map(({ id }) => id))).map((item) => item.onHandMilli);
const costAndPrice = async (item) => {
  const { cost_price_pesewas: cost, defaultPricePesewas: price } = await m.db.products.get(item.id);
  return [cost, price];
};
// The owner with a stored session, read as at the start (the owner lock and Sign out need one).
async function signedInOwner() {
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: realNow() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Ama" });
  await m.loadAuth();
  return openAs(m, shopId, "owner");
}
const ALL_THREE = () => [
  { productId: items[0].id, quantity: "24", cost: "3.80", price: "6" },
  { productId: items[1].id, quantity: "5", cost: "" },
  { productId: items[2].id, quantity: "10", cost: "2.50" }
];

async function arrive(stockLines) {
  await goTo(app, "StockArrived", { stockLines });
  await app.tap(/^Save · /);
  reloadQueries();
  await app.settle();
  assert.equal(app.route, "MyItems", "the list, as before");
}
// The clock of the phone moves; the strip follows it within its own quarter of a second.
async function clockPlus(ms) {
  Date.now = () => realNow() + ms;
  await pause(320);
  await app.settle();
}

test("the owner: Undo with the seconds and no other words; it reverses all three lines and puts cost and price back, with no notice", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  assert.deepEqual(await onHand(), [44_000, 12_000, 10_000]);
  assert.match(textOf(strip()), /^Undo(10|9)s$/, "only the word and the seconds");
  assert.equal(undoButton().props["aria-label"], "Undo");
  assert.match(undoButton().props.className, /\bh-12\b.*text-\[17px\]/);
  const words = app.text().replace(textOf(strip()), "");

  await app.tap("Undo");
  reloadQueries();
  await app.settle();
  assert.deepEqual(await onHand(), [20_000, 7_000, 0]);
  assert.deepEqual([await costAndPrice(items[0]), await costAndPrice(items[1]), await costAndPrice(items[2])], [[300, 500], [600, 800], [200, 400]]);
  const arrived = (await m.db.stockEvents.toArray()).filter((event) => event.kind === "in" && !event.reversalOf);
  assert.deepEqual((await reversals()).map((event) => event.reversalOf).sort(), arrived.map((event) => event.id).sort());
  assert.equal(strip(), null);
  assert.equal(app.route, "MyItems");
  assert.notEqual(app.text(), words, "the list shows the old stock");
  assert.doesNotMatch(app.text(), /Undo|Undone|undone/, "no notice");
});

test("a salesperson sees nothing", async () => {
  app = await openAs(m, shopId, "salesperson");
  await arrive([{ productId: items[0].id, quantity: "24", cost: "" }]);
  assert.deepEqual((await onHand())[0], 44_000, "saved");
  assert.equal(strip(), null);
});

test("ten seconds: the seconds count down, then the strip is gone and a press that was on its way writes nothing", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  const press = undoButton().props.onClick;
  await clockPlus(5_000);
  assert.match(textOf(undoButton()), /^Undo[45]s$/);
  await clockPlus(10_000);
  assert.equal(strip(), null);
  Date.now = realNow;
  press();
  await app.settle();
  assert.equal((await reversals()).length, 0, "nothing is held any more");
  assert.deepEqual(await onHand(), [44_000, 12_000, 10_000]);
});

test("the clock goes back: the strip goes", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  await clockPlus(-60_000);
  assert.equal(strip(), null);
});

test("a later edit is not overwritten", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  await m.products.updateProduct(items[0].id, { name: "Bread", price: "7", cost: "3.80" });
  await app.tap("Undo");
  assert.deepEqual(await costAndPrice(items[0]), [300, 700], "the cost of the Save goes back, the new price stays");
  assert.equal((await reversals()).length, 3);
});

test("refused (a count in the meantime): nothing is written, the strip goes, no words; the log has no cost", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  await pause(5);
  await m.stock.recordStockCount({ productId: items[1].id, countedQuantityMilli: 11_000 });
  const before = app.text().replace(textOf(strip()), "");
  await app.tap("Undo");
  assert.equal((await reversals()).length, 0);
  assert.deepEqual(await costAndPrice(items[0]), [380, 600]);
  assert.equal(strip(), null);
  assert.equal(app.text(), before, "no other text");
  assert.deepEqual(app.errors, [["Could not undo the stock that arrived.", "countedSince"]]);
});

test("a second Save takes the place of the first: only the last can be undone", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive([{ productId: items[0].id, quantity: "24", cost: "" }]);
  await arrive([{ productId: items[1].id, quantity: "5", cost: "" }]);
  assert.equal(nodes().filter((node) => node.type === "button" && node.props["data-stock-undo"] !== undefined).length, 1);
  await app.tap("Undo");
  assert.deepEqual(await onHand(), [44_000, 7_000, 0]);
  assert.equal(strip(), null, "the first does not come back");
});

test("a trip to another screen keeps it for what is left of the ten seconds", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  await goTo(app, "EditItem", { itemId: items[0].id });
  assert.equal(strip(), null, "the list only");
  await app.phoneBack();
  assert.ok(undoButton());
});

test("gone after a reload", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  app.unmount();
  app.restoreConsole();
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MyItems");
  assert.equal(strip(), null);
});

test("gone when the phone locks, and it does not come back after Unlock", async () => {
  app = await signedInOwner();
  await arrive(ALL_THREE());
  assert.ok(strip());
  await m.ownerLock.setLockPin(PIN);
  await app.settle();
  await goTo(app, "MyItems");
  assert.equal(strip(), null);
  assert.deepEqual(await m.ownerLock.unlock(PIN), { status: "ok" });
  await goTo(app, "MyItems");
  assert.equal(strip(), null);
});

test("gone after a shop switch, in the other shop and back in the first", async () => {
  const second = await m.shops.createShop("Adum");
  app = await openAs(m, shopId, "owner", { generation: m.shopGeneration });
  await m.rememberShopAccounts([shopId, second.id], { userId: "u-1", role: "owner" }, { replace: true });
  await arrive(ALL_THREE());
  for (const id of [second.id, shopId]) {
    await m.shops.openShop(id);
    reloadQueries();
    await app.settle();
    await m.products.createProduct({ name: "Gari", price: "5" });
    await goTo(app, "MyItems");
    assert.match(app.text(), /Gari/, "the list of the shop");
    assert.equal(strip(), null);
  }
});

test("gone after Sign out", async () => {
  m.setApiUrl("http://server.test");
  m.setAuthFetch(async () => new Response(JSON.stringify({ accessToken: "a", refreshToken: "r2", expiresInSeconds: 900 }), { status: 200, headers: { "content-type": "application/json" } }));
  app = await signedInOwner();
  await arrive(ALL_THREE());
  assert.ok(strip());
  await m.logout();
  await app.settle();
  assert.notEqual(m.getAuthState().state, "signedIn");
  await goTo(app, "MyItems");
  assert.equal(strip(), null);
});

test("shared phone: nothing for another seller; with nobody chosen 87 asks before the Undo", async () => {
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [ESI, KOFI] });
  app = await openAs(m, shopId, "sellerWithEveryRight");
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  await arrive([{ productId: items[0].id, quantity: "24", cost: "" }]);
  assert.equal(strip(), null, "Kofi has no Undo");

  m.sellingAs.chooseSeller(ESI, shopId);
  await app.settle();
  await arrive([{ productId: items[1].id, quantity: "5", cost: "" }]);
  assert.ok(undoButton());
  m.sellingAs.clearSeller();
  await app.settle();
  await app.tap("Undo");
  assert.match(app.text(), /Who is selling\?/);
  assert.equal((await reversals()).length, 0, "87 comes before the Undo");
  m.sellingAs.chooseSeller(ESI, shopId);
  await app.settle();
  assert.equal((await reversals()).length, 1);
  assert.equal(strip(), null);
});

// itemBefore and itemSet are the names only the undo object has.
test("the undo object is in no stored record, route, history entry, global or log", async () => {
  app = await openAs(m, shopId, "owner");
  await arrive(ALL_THREE());
  assert.ok(strip());
  const stored = [];
  for (const database of [m.db, m.appDb]) for (const table of database.tables) stored.push(...await table.toArray());
  assert.ok(stored.length > 3);
  const globals = Object.keys(globalThis).filter((key) => key.startsWith("__")).map((key) => {
    const value = globalThis[key];
    return [value, value?.get?.()];
  });
  for (const [what, value] of Object.entries({ stored, state: app.state, history: window.history.entries, draft: app.saleDraft, globals, log: [app.errors, app.warnings] })) {
    const seen = new WeakSet();
    const text = JSON.stringify(value, (key, entry) => {
      if (entry && typeof entry === "object") {
        if (seen.has(entry)) return undefined;
        seen.add(entry);
      }
      return entry;
    }) ?? "";
    assert.doesNotMatch(text, /itemBefore|itemSet/, what);
  }
});

const pane = () => nodes().find((node) => node.props["data-items-detail"] !== undefined);
const paneInput = (value) => [...walk(pane())].find((node) => node.type === "input" && node.props.value === value);

test("wide: the strip is under the list; after Undo the open item shows its old cost and price again", async () => {
  app = await openAs(m, shopId, "owner", { width: 1280 });
  await goTo(app, "MyItems", { itemsSelected: items[0].id });
  await arrive(ALL_THREE());
  assert.ok([...walk(nodes().find((node) => node.props["data-items-list"] !== undefined))].some((node) => node.props?.["data-stock-undo"] !== undefined));
  assert.ok(paneInput("3.80") && paneInput("6.00"), "the pane opened with the Save’s figures");
  await app.tap("Undo");
  reloadQueries();
  await app.settle();
  assert.equal(strip(), null);
  assert.ok(paneInput("3.00") && paneInput("5.00"), "a Save of the pane would otherwise write the undone ones back");
});

test("wide: typed values in the open item ask first; Stay undoes nothing, Leave undoes", async () => {
  app = await openAs(m, shopId, "owner", { width: 1280 });
  await goTo(app, "MyItems", { itemsSelected: items[0].id });
  await arrive(ALL_THREE());
  paneInput("Bread").props.onChange({ target: { value: "Brown bread" } });
  await app.settle();
  await app.tap("Undo");
  assert.equal((await reversals()).length, 0);
  await app.tap("Stay");
  assert.equal((await reversals()).length, 0);
  assert.ok(paneInput("Brown bread"), "the typed name stays");
  await app.tap("Undo");
  await app.tap("Leave");
  reloadQueries();
  await app.settle();
  assert.equal((await reversals()).length, 3);
  assert.ok(paneInput("Bread") && paneInput("3.00"));
});
