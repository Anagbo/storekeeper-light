import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// rules_global.owner_lock point 1 in the real PosApp: the lock is turned on through the API while the app is
// open (no screen can do it yet). What shows closes at once, and opens again after Unlock.
const PIN = "4821";

let m;
let shopId;
let app;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  m.ownerLock.resetOwnerLockMemory();
  await m.ownerLock.loadOwnerLock();
  await m.preferences.saveHideAmounts(false);
  await m.sales.recordCashSale({ amountPesewas: 5000 });
  // A second shop of the owner, so Your shops shows; then a stored session, read as at the start.
  const second = await m.shops.createShop("Adum");
  await m.rememberShopAccounts([shopId, second.id], { userId: "u-1", role: "owner" }, { replace: true });
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId, second.id], name: "Ama" });
  await m.loadAuth();
});
afterEach(async () => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});

const sideRows = () => [...walk(app.sideNav())].filter((node) => node.type === "button" && node.props["data-side-row"]).map((node) => node.props["data-side-row"]);
const shopsButton = () => [...walk(app.view.tree)].some((node) => node.type === "button" && node.props?.["data-side-shop-block"] !== undefined);
const tabNames = () => [...walk(app.tabBar())].filter((node) => node.type === "button").map((node) => textOf(node).trim());

test("phone: locking on My money closes it at once; the owner screens stay closed, Sell works, Unlock opens them", async () => {
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MyMoney");
  assert.equal(app.route, "MyMoney");
  await m.ownerLock.setLockPin(PIN);
  await app.settle();
  app.expectAtStart("My money closes");
  assert.equal(tabNames().includes("Money"), false, "no Money slot");
  for (const route of ["MyMoney", "WhatSells", "CustomersAndSellers", "SpentMoney","BackupRestore", "StaffAndDevices", "CountStock", "NewItem"]) {
    await goTo(app, route);
    app.expectAtStart(`${route} stays closed`);
  }
  await app.toHome();
  assert.equal(has(app, /^My money/), false);
  assert.doesNotMatch(app.text(), /Money left today/);
  await app.sellByAmount();
  await app.keys(["8"]);
  await app.tap("Done");
  const sales = await m.db.transactions.toArray();
  assert.equal(sales.length, 2, "a sale is saved while locked");
  assert.ok(sales.every((sale) => sale.actorId === sales[0].actorId && !("soldBy" in sale)));
  assert.equal([...walk(app.view.tree)].some((node) => node.props?.["data-sale-undo"] !== undefined), false, "no Undo on the strip");

  assert.deepEqual(await m.ownerLock.unlock(PIN), { status: "ok" });
  await app.settle();
  await goTo(app, "MyMoney");
  assert.equal(app.route, "MyMoney");
});

test("wide: the owner rows and Your shops go with the lock and come back after Unlock", async () => {
  app = await openAs(m, shopId, "owner", { width: 1280 });
  const open = ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MoreDetails", "MyItems", "Customers", "SettingsProfitTools"];
  assert.deepEqual([sideRows(), shopsButton()], [open, true]);
  await m.ownerLock.setLockPin(PIN);
  await app.settle();
  assert.deepEqual([sideRows(), shopsButton()], [["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyItems", "Customers", "SettingsProfitTools"], false]);
  await m.ownerLock.unlock(PIN);
  await app.settle();
  assert.deepEqual([sideRows(), shopsButton()], [open, true]);
});
