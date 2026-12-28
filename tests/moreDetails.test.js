import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// More details (rules_global.analysis_screens points 1 and 4) on the real PosApp: its row at the bottom of My
// money and its row in the Menu (account sheet, sidebar, rail) open the same list; both are the owner's alone.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
// The salesperson signed in on the shared phone (openAs "sellerWithEveryRight").
const AMA = { userId: "u-1", name: "Ama", role: "salesperson", hasOwnPin: true };
const KOFI = { userId: "u-2", name: "Kofi", role: "salesperson", hasOwnPin: true };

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
});
function close() {
  app?.unmount();
  app?.restoreConsole();
  app = null;
}

async function open({ width, role = "owner", without = [] } = {}) {
  app = await openAs(m, shopId, role, { width });
  if (without.length) {
    await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities: ALL.filter((name) => !without.includes(name)), limits: {}, planId: "test" }, { replace: true });
    await app.settle();
  }
}

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const moneyRow = () => marked("data-more-details-row");
const sideRoutes = () => marked("data-side-row").map((node) => node.props["data-side-row"]);
const sheetRoutes = () => marked("data-account-row").map((node) => node.props["data-account-row"]);
const groups = () => marked("data-details-group").map((node) => textOf(node).trim());
async function press(node) {
  node.props.onClick();
  await app.settle();
}

for (const width of [undefined, 800, 1280]) {
  test(`My money, ${width ?? "phone"}: More details is the last row, opens the list, and Back returns`, async () => {
    await open({ width });
    await goTo(app, "MyMoney");
    const [row, ...more] = moneyRow();
    assert.equal(more.length, 0);
    assert.equal(textOf(row).trim(), "More details");
    const buttons = [...walk([...walk(app.view.tree)].find((node) => node.type === "main"))].filter((node) => node.type === "button");
    assert.equal(buttons.at(-1), row, "the last control of the page");
    await press(row);
    assert.equal(app.route, "MoreDetails");
    assert.deepEqual(groups(), ["What sells", "Stock", "Customers and sellers"], "the three groups");
    await app.tap("Customers and sellers");
    assert.equal(app.route, "CustomersAndSellers");
    assert.match(app.text(), /Customers and sellers/);
    await app.tap("Back");
    assert.equal(app.route, "MoreDetails");
    await app.tap("Stock");
    assert.equal(app.route, "HowMyStockFared");
    assert.match(app.text(), /How my stock fared/);
    assert.match(app.text(), /Oldest stock is counted as sold first\./);
    await app.tap("Back");
    assert.equal(app.route, "MoreDetails");
    await app.tap("Back");
    assert.equal(app.route, "MyMoney");
  });
}

test("account sheet: under the person and shop, above Settings, with its line; opens the same list, Back returns", async () => {
  await open();
  await app.toHome();
  await app.openMenu();
  assert.deepEqual(sheetRoutes().slice(0, 4), ["shop", "Customers", "MoreDetails", "SettingsProfitTools"]);
  const row = marked("data-account-row").find((node) => node.props["data-account-row"] === "MoreDetails");
  assert.equal(textOf(row).replace(/\s+/g, " ").trim(), "More details What sells, stock, customers");
  await press(row);
  assert.equal(app.route, "MoreDetails");
  assert.equal(app.drawer(), null, "the sheet is closed");
  assert.deepEqual(groups(), ["What sells", "Stock", "Customers and sellers"]);
  await app.tap("Back");
  app.expectAtHome();
});

// rules_global.items_page point 8 (24 Dec 2026, the owner's words). The line of a locked phone: ownerLockScreens.test.js.
test("account sheet: Settings has its line for the owner alone; the sidebar has none", async () => {
  const words = (name) => textOf(marked(name).find((node) => node.props[name] === "SettingsProfitTools")).replace(/\s+/g, " ").trim();
  for (const [options, expected] of [[{}, "Settings Shop, sellers, how you sell"], [{ role: "salesperson" }, "Settings"], [{ without: ["manage_staff"] }, "Settings"]]) {
    await open(options);
    await app.openMenu();
    assert.equal(words("data-account-row"), expected, JSON.stringify(options));
    if (expected !== "Settings") {
      const line = (route) => marked("data-account-detail", marked("data-account-row").find((node) => node.props["data-account-row"] === route))[0].props.className;
      assert.equal(line("SettingsProfitTools"), line("MoreDetails"), "built like the line of More details");
    }
    close();
  }
  await open({ width: 1280 });
  assert.equal(words("data-side-row"), "Settings");
});

test("sidebar and rail: right under My money; no second line (wide_v2 A); opens the same list", async () => {
  for (const [width, words] of [[1280, "More details"], [800, ""]]) {
    await open({ width });
    const routes = sideRoutes();
    assert.equal(routes.indexOf("MoreDetails"), routes.indexOf("MyMoney") + 1);
    const row = marked("data-side-row").find((node) => node.props["data-side-row"] === "MoreDetails");
    assert.equal(textOf(row).replace(/\s+/g, " ").trim(), words);
    if (!words) assert.equal(row.props["aria-label"], "More details");
    await press(row);
    assert.equal(app.route, "MoreDetails");
    assert.deepEqual(groups(), ["What sells", "Stock", "Customers and sellers"]);
    close();
  }
});

test("a salesperson and a plan without view_reports: no row in the Menu or the sidebar, no list, no What sells, no Stock, no Customers and sellers", async () => {
  for (const options of [{ role: "salesperson" }, { without: ["view_reports"] }]) {
    const who = JSON.stringify(options);
    await open(options);
    await app.openMenu();
    assert.ok(sheetRoutes().includes("SettingsProfitTools"), who);
    assert.equal(sheetRoutes().includes("MoreDetails"), false, who);
    assert.doesNotMatch(app.text(), /More details/, who);
    for (const route of ["MyMoney", "MoreDetails", "WhatSells", "HowMyStockFared", "CustomersAndSellers"]) {
      await goTo(app, route);
      app.expectAtStart(`${who} ${route}`);
    }
    close();
    await open({ ...options, width: 1280 });
    assert.ok(sideRoutes().includes("SettingsProfitTools"), who);
    assert.equal(sideRoutes().includes("MoreDetails"), false, who);
    close();
  }
});

test("shared phone: no row anywhere while somebody else is chosen; back for the signed-in person", async () => {
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [AMA, KOFI] });
  m.sellingAs.chooseSeller(KOFI, shopId);
  await open({ role: "sellerWithEveryRight", width: 1280 });
  await goTo(app, "MyMoney");
  assert.equal(moneyRow().length, 0);
  assert.equal(sideRoutes().includes("MoreDetails"), false);
  m.sellingAs.chooseSeller(AMA, shopId);
  await app.settle();
  assert.equal(moneyRow().length, 1);
  assert.equal(sideRoutes().includes("MoreDetails"), true);
  close();
  m.sellingAs.chooseSeller(KOFI, shopId);
  await open({ role: "sellerWithEveryRight" });
  await app.openMenu();
  assert.equal(sheetRoutes().includes("MoreDetails"), false);
});

test("shared phone: the open list and its screens close when somebody else is chosen", async () => {
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [AMA, KOFI] });
  for (const [route, ...taps] of [["MoreDetails"], ["WhatSells", "What sells"], ["HowMyStockFared", "Stock"], ["CustomersAndSellers", "Customers and sellers"]]) {
    m.sellingAs.chooseSeller(AMA, shopId);
    await open({ role: "sellerWithEveryRight" });
    await goTo(app, "MyMoney");
    await press(moneyRow()[0]);
    for (const label of taps) await app.tap(label);
    assert.equal(app.route, route);
    m.sellingAs.chooseSeller(KOFI, shopId);
    await app.settle();
    assert.equal(app.route, "MyMoney");
    assert.equal(has(app, "More details"), false);
    close();
  }
});
