import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { screensAtEverySize } from "./helpers/edgeEverySize.js";
import { CASH, choose, credit, has, openCashSale, press, record, sees, shopWith, textOf } from "./helpers/edgeReturns.js";
import { ENV } from "./helpers/lookChecks.js";
import { homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

// Returns (2.5.0), the last fixes, in real Edge with real clicks: the sum under the profit, the title of the page Debtors,
// a sold-out delivery that opens again, and the question Undo this return? while the window changes.
// With $env:RETURN_PICTURES = "1" every screen is kept in agent-handoff/pictures/returns-4 at every size.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const { everySize, sheets } = screensAtEverySize(process.env.RETURN_PICTURES ? "agent-handoff/pictures/returns-4" : "");

const SPENT = `
  await recordExpense({ amountPesewas: 5000, paidAmountPesewas: 5000, category: "stock", newSupplier: { name: "Kofi" }, paidWith: "cash" });
  await recordExpense({ amountPesewas: 2000, paidAmountPesewas: 2000, category: "transport", paidWith: "cash" });`;
const COSTS = `
  await db.transactions.toCollection().modify((record) => {
    if (record.type !== "expense" && record.items_json && record.items_json !== "[]") record.items_json = JSON.stringify(JSON.parse(record.items_json).map((line) => ({ ...line, cost_at_sale_pesewas: 3000 })));
  });`;
const TYRE = "Motorcycle rear tyre 14 inch heavy duty tubeless";
const SEEDS = {
  estimated: `${shopWith(1)} ${CASH} ${SPENT}`,
  counted: `${shopWith(1)} ${CASH} ${SPENT} ${COSTS}`,
  credit: `${shopWith(1)} ${credit("Ama Boateng")}`,
  // Ten arrived five days ago at 30.00 each and all ten were sold today for 45.00 each.
  soldOut: `
    const shopId = await openFreshShop();
    window.__db = db;
    await becomeRole(shopId, "owner");
    const { recordStockArrived } = await import("./src/db/stock.js");
    const item = await createProduct({ name: "${TYRE}", pricePesewas: 4500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10000, unitCostPesewas: 3000 }], now: Date.now() - 5 * 86400000 });
    await recordCashSale({ amountPesewas: 45000, saleItems: [{ productId: item.id, name: "${TYRE}", quantityMilli: 10000, unit: "piece", unitPricePesewas: 4500 }] });`
};

const amountIn = (app, selector) => textOf(app, selector).then((text) => text?.match(/−?₵[\d,.]+/)?.[0] ?? null);
const pesewas = (text) => Number(text.replace(/[₵,.]/g, "").replace("−", "-"));
// The sum says the profit above it: the first amount less all the others.
function assertAddsUp(sum, profit) {
  const [sales, ...off] = sum.match(/₵[\d,.]+/g).map(pesewas);
  assert.equal(off.reduce((left, amount) => left - amount, sales), pesewas(profit), `${sum} = ${profit}`);
}
async function returnTwo(app) {
  await openCashSale(app);
  await choose(app, 2);
  await record(app);
}
async function resize(app, width, height, layout) {
  await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
  await waitFor(() => app.evaluate(`document.querySelector(".pos-app").dataset.layout === "${layout}"`), `${width}: ${layout}`);
}
const undone = (app) => app.evaluate(`window.__db.transactions.where("type").equals("return_undo").count()`);

test("My money with a return: the sum under the profit names it and adds up; the page behind Debtors says so", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("estimated", 412, 915);
    await returnTwo(app);
    await press(app, "[data-return-done]");
    await app.click("^Done$");
    await app.tab("Money");
    await sees(app, "[data-profit-sum]");
    const sum = await textOf(app, "[data-profit-sum]");
    assert.equal(sum, "Sales ₵270.00 − returned ₵90.00 − stock ₵50.00 − other costs ₵20.00");
    assertAddsUp(sum, await amountIn(app, "[data-profit-view=estimated] .font-amount-big"));
    await everySize(app, "money-profit-estimated", "[data-profit-sum]");

    // Every line counted: the profit is worked out from costs, which has no sum under it.
    await app.open("counted", 412, 915);
    await returnTwo(app);
    await press(app, "[data-return-done]");
    await app.click("^Done$");
    await app.tab("Money");
    await sees(app, "[data-profit-view=items]");
    assert.equal(await has(app, "[data-profit-sum]"), false);
    await everySize(app, "money-profit-counted", "[data-profit-view=items]");

    await app.open("credit", 412, 915);
    await app.tab("Owed");
    await everySize(app, "debtors", "[data-owed-summary]");
    for (const [width, height, layout] of [[768, 1024, "rail"], [1280, 800, "sidebar"]]) {
      await resize(app, width, height, layout);
      await waitFor(async () => (await textOf(app, "[data-owed-top] h1")) === "Debtors", `${width}: the title`);
    }
    await sheets(app);
  });
});

test("a sold-out delivery opens again when goods come back to the shelf", { skip, timeout: 240_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const deliveries = async () => {
      await app.tab("Items");
      await app.click(`^${TYRE}`);
      await press(app, "[data-deliveries-row]");
      await sees(app, "[data-delivery]");
      return textOf(app, "[data-delivery]");
    };
    await app.open("soldOut", 412, 915);
    const before = await deliveries();
    assert.match(before, /Sold 10 Left 0 Sales ₵450\.00 Profit ₵150\.00 .*Sold out .*Days to sell out 5/);
    await everySize(app, "delivery-before", "[data-delivery]");
    await app.tab("Home");
    await returnTwo(app);
    await press(app, "[data-return-done]");
    await app.click("^Done$");
    const after = await deliveries();
    assert.match(after, /Sold 8 Left 2 Sales ₵360\.00 Profit ₵120\.00/);
    assert.doesNotMatch(after, /Sold out|Days to sell out/);
    await everySize(app, "delivery-after", "[data-delivery]");
    await sheets(app);
  });
});

test("Undo this return? stays open across 768px, on the return and on its sale; only its answer undoes", { skip, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("estimated", 412, 915);
    await returnTwo(app);
    const crossing = async (where) => {
      await press(app, "[data-return-undo]");
      for (const [width, height, layout] of [[768, 1024, "rail"], [767, 1024, "phone"], [1280, 800, "sidebar"], [412, 915, "phone"]]) {
        await resize(app, width, height, layout);
        await waitFor(async () => (await textOf(app, "#leave-draft-question")) === "Undo this return?", `${where}, ${width}: still asked`);
        assert.equal(await undone(app), 0, `${where}, ${width}: nothing is undone`);
      }
    };
    await crossing("Return recorded");
    // The phone's back closes the question and nothing else, also after the window changed.
    await sleep(300);
    await app.evaluate("history.back(), true");
    await waitFor(async () => !(await has(app, "[role=alertdialog]")), "the phone's back closes it");
    await sees(app, "[data-return-recorded]");
    await sleep(300);
    await resize(app, 768, 1024, "rail");
    await sees(app, "[data-return-undo]");
    assert.equal(await has(app, "[role=alertdialog]"), false, "and it does not come back");
    await resize(app, 412, 915, "phone");

    await press(app, "[data-return-done]");
    await crossing("the sale");
    await press(app, "[role=alertdialog] [data-look=leave]");
    await waitFor(async () => (await undone(app)) === 1, "undone by the answer");
    await waitFor(async () => !(await has(app, "[data-return-undo]")), "nothing left to undo");
  });
});

test("the Home of the owner who may only look: the same sum, and the counted profit without one", { skip, timeout: 240_000 }, async () => {
  await withViewerApp({ estimated: { shops: 1, each: true, costless: [0] }, counted: { shops: 1, each: true, cost: 333 } }, async (app) => {
    await app.open("estimated", 412, 915);
    await homeStands(app);
    const sum = await textOf(app, "[data-viewer-card=profit] [data-profit-sum]");
    assert.match(sum, /^Sales ₵[\d,.]+ − returned ₵1,234,567\.00 − stock ₵77\.00 − other costs ₵25\.00$/);
    assertAddsUp(sum, await amountIn(app, "[data-viewer-card=profit] [data-viewer-figure]"));
    await everySize(app, "viewer-home-estimated", "[data-profit-sum]");
    await app.open("counted", 412, 915);
    await homeStands(app);
    assert.equal(await has(app, "[data-profit-sum]"), false);
    await everySize(app, "viewer-home-counted", "[data-viewer-card=profit]");
    await sheets(app);
  });
});
