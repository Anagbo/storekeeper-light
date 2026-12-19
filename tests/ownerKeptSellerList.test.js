import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, has, openAs, reloadQueries } from "./helpers/roleApp.js";

// rules_global.owner_lock point 7 (fix D): an owner session, signed in or last signed in when signed out,
// never uses a seller list a salesperson's session left on the phone: no Who is selling, no soldBy, nothing
// closes. A salesperson session with the same list is a shared phone as before. Real PosApp, real saves.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const LOGIN = JSON.parse(readFileSync("tests/fixtures/contract/auth/login.json", "utf8")).response;
const KOFI = { userId: "c3", name: "Kofi", pinSet: false };
const AMA = { userId: "c4", name: "Ama", pinSet: false };
// A salesperson's account that the server gave every right, so only the seller gates can close a screen.
const SELLER_ACCOUNT = { userId: "u-1", role: "salesperson", capabilities: ALL, limits: {}, planId: "test" };

let m;
let shopId;
let app;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
});
afterEach(() => {
  close();
  m.sellingAs.resetSellingAs();
  m.sellerList.resetSellerListMemory();
  m.resetAuthMemory();
});
function close() {
  app?.unmount();
  app?.restoreConsole();
  app = null;
}

const keepList = () => m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [KOFI, AMA] });
const shared = () => m.sellerList.isSharedPhone(shopId);
const account = (fields) => m.rememberShopAccounts([shopId], fields, { replace: true });
// A stored session, read as at the start of the app.
async function signedIn(role, userId = "u-1") {
  m.resetAuthMemory();
  await account({ userId, role });
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId, role, shopIds: [shopId] });
  await m.loadAuth();
  assert.deepEqual([m.getAuthState().state, m.getAuthState().role], ["signedIn", role]);
}
const sale = (amountPesewas = 500) => m.sales.recordCashSale({ amountPesewas });
const asking = () => [...walk(app.view.tree)].some((node) => node.type?.name === "WhoIsSelling");
const undoButton = () => [...walk(app.view.tree)].find((node) => node.type === "button" && node.props?.["data-sale-undo"] !== undefined) ?? null;
const sideRoutes = () => [...walk(app.view.tree)].filter((node) => typeof node.type === "string" && node.props?.["data-side-row"] !== undefined).map((node) => node.props["data-side-row"]);

// Nothing of a shared phone, also with a seller still chosen in memory.
async function notShared(who) {
  assert.equal(shared(), false, who);
  assert.deepEqual(m.sellerList.sellerListOf(shopId), { loaded: true, shared: false, sellers: [] }, who);
  let continued = 0;
  assert.equal(m.sellingAs.askSellerFirst(() => { continued += 1; }), false, `${who}: no question`);
  assert.deepEqual([m.sellingAs.getSellingAs().asking, continued], [false, 0], who);
  m.sellingAs.chooseSeller(KOFI, shopId);
  const record = await sale();
  assert.equal("soldBy" in record, false, `${who}: no soldBy`);
  assert.equal(record.actorId, "u-1", who);
  // Undo is refused while another seller is chosen (isOtherSellerChosen): here it runs.
  await m.sales.undoCashSale(record.id, { from: "details" });
  m.sellingAs.resetSellingAs();
}

test("a signed-in owner with a kept list: not shared, no question, no soldBy, no other seller", async () => {
  await keepList();
  await signedIn("owner");
  await notShared("signed in");
});

test("a signed-out owner (the last to sign in) with a kept list: the same", async () => {
  await keepList();
  await account({ userId: "u-1", role: "owner" });
  assert.equal(m.getAuthState().state, "signedOut");
  await notShared("signed out");
});

test("an owner who signs out stays the owner: the kept list is still not used", async () => {
  await keepList();
  await account({ userId: "u-1", role: "owner" });
  await login("owner", "u-1");
  await m.logout();
  assert.equal(m.getAuthState().state, "signedOut");
  await notShared("after the sign-out");
});

test("a salesperson, signed in or signed out, with the same list: asks, soldBy, and another seller may not undo", async () => {
  await keepList();
  for (const session of ["signed in", "signed out"]) {
    if (session === "signed in") await signedIn("salesperson");
    else {
      m.resetAuthMemory();
      await account(SELLER_ACCOUNT);
    }
    assert.equal(shared(), true, session);
    assert.deepEqual(m.sellerList.sellerListOf(shopId).sellers.map(({ userId }) => userId), ["c3", "c4"], session);
    let continued = 0;
    assert.equal(m.sellingAs.askSellerFirst(() => { continued += 1; }), true, `${session}: asks`);
    assert.equal(m.sellingAs.getSellingAs().asking, true, session);
    m.sellingAs.chooseSeller(KOFI, shopId);
    assert.equal(continued, 1, `${session}: the save goes on`);
    const record = await sale();
    assert.deepEqual([record.soldBy, record.actorId], ["c3", "u-1"], session);
    await assert.rejects(m.sales.undoCashSale(record.id, { from: "details" }), { name: "OwnerOnlyError" }, session);
    m.sellingAs.resetSellingAs();
  }
});

// The screens: the owner with Kofi left chosen, and the salesperson's account with the same list.
async function open(fields, width) {
  app = await openAs(m, shopId, fields.role, { width });
  await account(fields);
  reloadQueries();
  await app.settle();
}

test("screens, owner: a sale saves with no question; More details, What sells, Deliveries and Undo stay open", async () => {
  await keepList();
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  await open({ userId: "u-1", role: "owner" });
  await app.toSell();
  await app.tap("Sell by amount");
  await app.keys(["8"]);
  await app.tap("Done");
  assert.equal(asking(), false);
  const [saved, ...more] = await m.db.transactions.toArray();
  assert.equal(more.length, 0);
  assert.equal("soldBy" in saved, false);

  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  assert.doesNotMatch(app.text(), /Selling as/);
  for (const route of ["MoreDetails", "WhatSells", "HowMyStockFared", "CustomersAndSellers"]) {
    await goTo(app, route);
    assert.equal(app.route, route, `${route} stays open`);
    await app.tap("Back");
  }
  await goTo(app, "ItemDeliveries", { itemId: rice.id });
  assert.equal(app.route, "ItemDeliveries");
  await app.tap("Back");
  await goTo(app, "SaleRecorded", { viewSaleId: saved.id, viewFrom: "24" });
  assert.ok(undoButton(), "Undo shows");
  close();
  await open({ userId: "u-1", role: "owner" }, 1280);
  assert.equal(sideRoutes().includes("MoreDetails"), true);
});

test("screens, salesperson: with Kofi chosen, More details, What sells, Deliveries and Undo are closed", async () => {
  await keepList();
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  await open(SELLER_ACCOUNT);
  const own = await sale();
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  for (const [route, params] of [["MoreDetails"], ["WhatSells"], ["HowMyStockFared"], ["CustomersAndSellers"], ["ItemDeliveries", { itemId: rice.id }]]) {
    await goTo(app, route, params);
    assert.notEqual(app.route, route, `${route} closes`);
  }
  await goTo(app, "EditItem", { itemId: rice.id });
  assert.equal(has(app, "Deliveries"), false, "no Deliveries row");
  await goTo(app, "SaleRecorded", { viewSaleId: own.id, viewFrom: "24" });
  assert.match(app.text(), /Sale recorded/);
  assert.equal(undoButton(), null, "no Undo");
  close();
  await open(SELLER_ACCOUNT, 1280);
  assert.equal(sideRoutes().includes("MoreDetails"), false);
});

test("the open screen follows the account: owner, then a salesperson, then the owner again", async () => {
  await keepList();
  const switchRow = () => [...walk(app.view.tree)].some((node) => node.type === "button" && textOf(node) === "Switch");
  await open({ userId: "u-1", role: "owner" });
  await goTo(app, "Sell");
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  assert.equal(switchRow(), false);
  await account(SELLER_ACCOUNT);
  await app.settle();
  assert.equal(switchRow(), true, "a shared phone again, with no reload");
  await account({ userId: "u-1", role: "owner" });
  await app.settle();
  assert.equal(switchRow(), false);
});

// The real sign-in (POST /auth/login), one after the other on the same phone. The same userId each time:
// another person's sign-in to the shop is refused on a phone (src/db/shopOpener.js).
async function login(role, userId) {
  m.setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ ...LOGIN, role, userId, shopIds: [shopId], accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 9_000_000 })
  }));
  await m.setApiUrl("http://fake.test");
  await m.login({ phone: "0244123456", pin: "482913" });
}

test("sign-ins one after the other: the owner forgets the chosen seller and a waiting sale; the salesperson's list is there again", async () => {
  await keepList();
  await account({ userId: "u-1", role: "salesperson" });
  await login("salesperson", "u-1");
  assert.equal(shared(), true);
  m.sellingAs.chooseSeller(KOFI, shopId);
  let continued = 0;
  m.sellingAs.askWhoIsSelling(() => { continued += 1; });

  await login("owner", "u-1");
  assert.equal(shared(), false);
  assert.equal(m.sellingAs.chosenSeller(shopId), null);
  assert.deepEqual([m.sellingAs.getSellingAs().asking, continued], [false, 0], "the question is gone and nothing is saved as the owner");
  assert.equal("soldBy" in await sale(), false);

  await login("salesperson", "u-1");
  assert.equal(shared(), true);
  assert.equal(m.sellingAs.chosenSeller(shopId), null, "nobody is chosen: it asks again");
  assert.equal(m.sellingAs.askSellerFirst(() => {}), true);
  m.sellingAs.chooseSeller(AMA, shopId);
  assert.equal((await sale()).soldBy, "c4");
});
