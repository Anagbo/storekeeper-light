import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { OWNER_ONLY_ROUTES } from "../src/pos/ownerRoutes.js";
import { becomeRole, freshShop, goTo, has, openAs, refusesSave } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

let m;
let shopId;

const menuRows = (app) => [...walk(app.drawer())].filter((node) => node.type === "button" && !node.props["aria-label"] && node.props["data-menu-account-action"] === undefined).map(textOf);
const sideRows = (app) => [...walk(app.sideNav())].filter((node) => node.type === "button" && node.props["data-side-row"]).map((node) => node.props["data-side-row"]);

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  await m.sales.recordCashSale({ amountPesewas: 5000 });
  await m.suppliers.recordExpense({ amountPesewas: 1234, paidAmountPesewas: 1234, category: "transport", paidWith: "cash" });
});

// layout_v2 point 10 (V2-3b): My money is the owner's Money slot (33); Home has no My money button for anyone.
const moneySlot = (app) => [...walk(app.tabBar())].some((node) => node.type === "button" && node.props["data-tab"] === "MyMoney");

test("money: the account sheet has no money rows; My money is the owner's Money slot only", async () => {
  const app = await openAs(m, shopId, "salesperson");
  await app.openMenu();
  assert.equal(menuRows(app).some((row) => /^(My money|Home|Items|Today)/.test(row)), false);
  assert.deepEqual(menuRows(app).filter((row) => /^Settings/.test(row)).length, 1);
  await app.menuRow("Settings");
  await app.phoneBack();
  await app.toHome();
  assert.equal(has(app, /^My money/), false);
  assert.equal(moneySlot(app), false, "a salesperson has no Money slot");
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await owner.openMenu();
  assert.equal(menuRows(owner).some((row) => /^(My money|Home|Items|Today)/.test(row)), false);
  await owner.phoneBack();
  await owner.toHome();
  assert.equal(has(owner, /^My money/), false, "no My money button on Home");
  assert.equal(moneySlot(owner), true, "the owner has the Money slot");
  await owner.tab("Money");
  assert.equal(owner.route, "MyMoney");
  owner.restoreConsole();
});

test("money: the sidebar", async () => {
  const app = await openAs(m, shopId, "salesperson", { width: 1280 });
  assert.deepEqual(sideRows(app), ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyItems", "Customers", "SettingsProfitTools"]);
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner", { width: 1280 });
  assert.deepEqual(sideRows(owner), ["Home", "Sell", "PeopleWhoOweYou", "TodaysTransactions", "MyMoney", "MoreDetails", "MyItems", "Customers", "SettingsProfitTools"]);
  owner.restoreConsole();
});

for (const width of [undefined, 800, 1280]) {
  const where = width ?? "phone";
  for (const screen of ["Home", "TodaysTransactions"]) {
    test(`money, ${where}: ${screen} shows what came in, and nothing about money spent`, async () => {
      const app = await openAs(m, shopId, "salesperson", { width });
      if (screen === "Home") await app.toHome();
      else await goTo(app, screen);
      const text = app.text();
      assert.match(text, /50\.00/);
      for (const secret of [/12\.34/, /37\.66/, /Spent/i, /Money left/, /transport/i, /profit/i]) assert.doesNotMatch(text, secret);
      assert.equal(has(app, /Spent/i), false);
      app.restoreConsole();
      const owner = await openAs(m, shopId, "owner", { width });
      if (screen === "Home") await owner.toHome();
      else await goTo(owner, screen);
      assert.match(owner.text(), /12\.34/);
      assert.match(owner.text(), /Spent/);
      if (screen === "Home") {
        assert.match(owner.text(), /Money left today/);
        assert.match(owner.text(), /37\.66/);
      }
      owner.restoreConsole();
    });
  }
}

test("money: every owner-only screen goes to the start (Sell) for a salesperson; the owner opens them", async () => {
  const params = { amountPesewas: 1000, category: "stock", note: "" };
  const app = await openAs(m, shopId, "salesperson");
  for (const route of OWNER_ONLY_ROUTES.money) {
    await goTo(app, "MyItems");
    await goTo(app, route, params);
    app.expectAtStart(route);
  }
  app.restoreConsole();
  for (const route of OWNER_ONLY_ROUTES.money) {
    const owner = await openAs(m, shopId, "owner");
    await goTo(owner, route, params);
    assert.equal(owner.route, route);
    owner.restoreConsole();
  }
});

test("money: the saves are refused for a salesperson and allowed for the owner", async () => {
  const onCredit = { amountPesewas: 900, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi" } };
  const { supplierId } = await m.suppliers.recordExpense(onCredit);
  await becomeRole(m, shopId, "salesperson");
  await refusesSave(m, () => m.suppliers.recordExpense({ amountPesewas: 100, paidAmountPesewas: 100, category: "rent" }), "spent");
  await refusesSave(m, () => m.suppliers.recordExpense(onCredit), "stock on credit");
  await refusesSave(m, () => m.suppliers.recordSupplierPayment({ supplierId, amountPesewas: 100 }), "pay supplier");
  await becomeRole(m, shopId, "owner");
  await m.suppliers.recordSupplierPayment({ supplierId, amountPesewas: 100 });
});
