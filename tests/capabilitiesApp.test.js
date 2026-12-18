import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, has, openAs, refusesSave } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// A plan without one capability (the owner still the owner): that row and screen go, that save is refused.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));

let m;
let shopId;

const menuRows = (app) => [...walk(app.drawer())].filter((node) => node.type === "button" && !node.props["aria-label"]).map(textOf);
const tabNames = (app) => [...walk(app.tabBar())].filter((node) => node.type === "button").map((node) => textOf(node).trim());
const sideRows = (app) => [...walk(app.sideNav())].filter((node) => node.type === "button" && node.props["data-side-row"]).map((node) => node.props["data-side-row"]);

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  await m.sales.recordCashSale({ amountPesewas: 5000 });
});

// openAs sets the role again; the plan is set after it, on the same account.
async function openOnPlan(capabilities, options) {
  const app = await openAs(m, shopId, "owner", options);
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities, limits: {}, planId: "basic" }, { replace: true });
  await app.settle();
  return app;
}

test("plan without view_reports: no Money slot (phone), no My money button on Home, no row (sidebar), the screen goes to the start", async () => {
  const app = await openOnPlan(allBut("view_reports"));
  await app.toHome();
  assert.equal(has(app, /^My money/), false);
  // layout_v2 point 10 (V2-3b): Money is My money 33, so it goes with view_reports; Home stays.
  assert.equal(tabNames(app).includes("Money"), false, "no Money slot");
  assert.equal(tabNames(app).includes("Home"), true, "the Home slot is always there");
  assert.equal(tabNames(app).includes("Items"), true);
  await app.openMenu();
  assert.equal(menuRows(app).some((row) => /^(My money|Items|Home)/.test(row)), false, "the account sheet never lists them");
  await goTo(app, "MyMoney");
  app.expectAtStart();
  const wide = await openOnPlan(allBut("view_reports"), { width: 1280 });
  assert.equal(sideRows(wide).includes("MyMoney"), false);
  assert.equal(sideRows(wide).includes("MyItems"), true);
});

test("plan without record_expenses: no Money spent button, Spent money goes Home, the save is refused", async () => {
  const app = await openOnPlan(allBut("record_expenses"));
  await app.toHome();
  assert.equal(has(app, /Spent/i), false);
  assert.match(app.text(), /Money left today/, "the figures stay (view_today_spent)");
  await goTo(app, "SpentMoney", { amountPesewas: 1000, category: "stock", note: "" });
  app.expectAtStart();
  await refusesSave(m, () => m.suppliers.recordExpense({ amountPesewas: 100, paidAmountPesewas: 100, category: "rent", paidWith: "cash" }), "spent");
});

test("plan without set_costs: an item save with a cost is refused, one without is not", async () => {
  await ownerOnPlanAccount(allBut("set_costs"));
  await refusesSave(m, () => m.products.createProduct({ name: "Rice", pricePesewas: 1000, costPricePesewas: 700 }), "new item with a cost");
  const item = await m.products.createProduct({ name: "Rice", pricePesewas: 1000 });
  await refusesSave(m, () => m.products.updateProduct(item.id, { name: "Rice", pricePesewas: 1000, costPricePesewas: 700 }), "edit with a cost");
  await m.products.updateProduct(item.id, { name: "Rice", pricePesewas: 1200 });
});

test("plan without edit_items: items are view only and the item saves are refused", async () => {
  const app = await openOnPlan(allBut("edit_items"));
  await goTo(app, "MyItems");
  assert.equal(has(app, /New item/), false);
  assert.match(app.text(), /You can look at items here/);
  await goTo(app, "NewItem");
  app.expectAtStart();
  await refusesSave(m, () => m.products.createProduct({ name: "Sugar", pricePesewas: 1000 }), "new item");
});

async function ownerOnPlanAccount(capabilities) {
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities, limits: {}, planId: "basic" }, { replace: true });
}
