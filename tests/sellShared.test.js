import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Shared phone, item 5 on 15: the chip "Selling as {name}" with Switch; with nobody chosen, Next (was Done)
// and Add items open 87 first, keep the draft, and go on once a person is chosen. A phone that is not shared
// shows nothing new.
const KOFI = { userId: "c3", name: "Kofi", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 };
let app;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/sellSharedEntry.js");
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await app.startShops();
  app.resetSellerListMemory();
  app.resetSellingAs();
});

async function settle(view, rounds = 4) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

const nodes = (view) => [...walk(view.tree)];
const button = (view, label) => nodes(view).find((node) => node.type === "button" && textOf(node).trim().replace(/^\+\s*/, "") === label);
const chip = (view) => nodes(view).find((node) => node.props?.["data-selling-as"] !== undefined);

async function openSell(layout) {
  const sales = [];
  const went = [];
  const updates = [];
  const view = render({ type: app.Sell, props: {
    params: { amountText: "12", amountPesewas: 1200, paymentMethod: "cash" },
    onNavigate: (...args) => went.push(args),
    onUpdateParams: (changes) => updates.push(changes),
    recordSale: async (sale) => { sales.push(sale); return { id: "t1" }; },
    loadLastSale: async () => null,
    ...(layout && { layout })
  } });
  await settle(view);
  return { view, sales, went, updates };
}

// one_path_select_first (ITEM 27): the bottom button on 15 is Next · {total}; it opens 55, where the sale
// is saved. 15 itself never saves.
const next = (view) => nodes(view).find((node) => node.type === "button" && /^Next · /.test(textOf(node).trim()));
const TO_55 = ["ReviewAndPay", { amountPesewas: 1200, saleItems: [] }];

test("a phone that is not shared: no chip, Next opens 55 at once", async () => {
  const { view, sales, went } = await openSell();
  assert.equal(chip(view), undefined);
  assert.doesNotMatch(textOf(view.tree), /Selling as/);
  next(view).props.onClick();
  await settle(view);
  assert.deepEqual(went, [TO_55]);
  assert.equal(sales.length, 0, "15 saves nothing");
  assert.equal(app.getSellingAs().asking, false);
});

test("shared, nobody chosen: Next opens 87 first, keeps the draft, and opens 55 once a person is chosen", async () => {
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [KOFI] });
  const { view, went, updates } = await openSell();
  assert.equal(chip(view), undefined, "no chip while nobody is chosen");
  next(view).props.onClick();
  await settle(view);
  assert.deepEqual(went, [], "55 is not opened yet");
  assert.equal(app.getSellingAs().asking, true, "87 asks");
  assert.ok(!updates.some((changes) => changes.amountPesewas !== 1200), "the draft is kept");
  app.chooseSeller(KOFI, app.currentShopId());
  await settle(view);
  assert.deepEqual(went, [TO_55], "the sale goes on to 55, once");
});

test("shared, nobody chosen: Items opens 87 first, then the items", async () => {
  await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [KOFI] });
  const { view, went } = await openSell();
  button(view, "Items").props.onClick();
  assert.deepEqual(went, []);
  assert.equal(app.getSellingAs().asking, true);
  app.chooseSeller(KOFI, app.currentShopId());
  assert.equal(went[0][0], "SellWithItems");
  assert.equal(went[0][1].amountPesewas, 1200);
});

for (const [name, layout] of [["phone", undefined], ["wide", { wide: true, mode: "sidebar" }]]) {
  test(`${name}: the chip "Selling as Kofi" with Switch; Switch clears the choice and asks 87`, async () => {
    await app.writeStoredSellers(app.currentShopDatabase(), { shared: true, sellers: [KOFI] });
    app.chooseSeller(KOFI, app.currentShopId());
    const { view, went } = await openSell(layout);
    assert.equal(textOf(chip(view)), "Selling as KofiSwitch");
    const switchButton = button(view, "Switch");
    assert.match(switchButton.props.className, /min-h-12/, "48px target");
    next(view).props.onClick();
    await settle(view);
    assert.deepEqual(went, [TO_55], "a chosen person goes on without being asked");
    switchButton.props.onClick();
    await settle(view);
    assert.equal(app.getSellingAs().seller, null);
    assert.equal(app.getSellingAs().asking, true);
    assert.equal(chip(view), undefined);
  });
}
