import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { CASH, choose, credit, has, LONG_CUSTOMER, openCashSale, openCreditSale, press, record, sees, shopWith, textOf, undoReturn } from "./helpers/edgeReturns.js";
import { ENV } from "./helpers/lookChecks.js";
import { atEverySize, LAYOUT } from "./helpers/uploadSizes.js";
import { openChanges } from "./helpers/viewerChangesWalk.js";
import { homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

// Returns (2.5.0) in the figures, in real Edge with real clicks: Home, My money, a customer's history and the owner who may
// only look. With $env:RETURN_PICTURES = "1" every screen is kept in agent-handoff/pictures/returns-3 at every size.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const PICTURES = process.env.RETURN_PICTURES ? "agent-handoff/pictures/returns-3" : "";

// Each piece cost 30.00 and was sold for 45.00.
const COSTS = `
  await db.transactions.toCollection().modify((record) => {
    if (record.items_json && record.items_json !== "[]") {
      record.items_json = JSON.stringify(JSON.parse(record.items_json).map((line) => ({ ...line, cost_at_sale_pesewas: 3000 })));
      record.receipt_no = "K7M2-A-0042";
    }
  });`;
const SEEDS = {
  cash: `${shopWith(1)} ${CASH} ${COSTS}`,
  credit: `${shopWith(1)} ${credit(LONG_CUSTOMER)} ${COSTS}
    const { loadMyMoneyReport } = await import("./src/pos/myMoneyReport.js");
    const { dailySummary } = await import("./src/export/dailySummary.js");
    const { buildCsv } = await import("./src/export/buildCsv.js");
    const { getFinancialTransactions } = await import("./src/lib/money.js");
    const { buildMyMoneyPeriod } = await import("./src/pos/myMoneyPeriod.js");
    window.__report = () => loadMyMoneyReport({ period: "day", database: db });
    window.__csv = async () => {
      const period = buildMyMoneyPeriod("day", new Date());
      return buildCsv(dailySummary({ shops: [{ name: "My shop", currency: "GHS", transactions: await getFinancialTransactions({ start: period.start, end: period.end }, db) }], period, profit: true }));
    };`,
  gone: `${shopWith(1)} ${CASH} ${COSTS} await (await import("./src/db/products.js")).removeProduct(lines[0].productId);`
};

const shown = (app, selector) => textOf(app, selector).then((text) => text?.match(/−?₵[\d,.]+/)?.[0] ?? null);
const until = (read, expected, what) => {
  let last;
  return waitFor(async () => { last = await read(); return JSON.stringify(last) === JSON.stringify(expected); }, what).catch(() => assert.deepEqual(last, expected, what));
};
const homeFigures = async (app) => ({
  left: await shown(app, "[data-block=money-left] .font-amount-big"), returned: await shown(app, "[data-home-returned]"),
  spent: await app.evaluate(`[...document.querySelectorAll("[data-block=money-left] div")].find((el) => el.firstElementChild?.textContent === "Spent")?.innerText.match(/₵[\\d,.]+/)?.[0] ?? null`)
});
const moneyFigures = async (app) => Object.fromEntries(await Promise.all([
  ["left", "[data-block=money-left] .font-amount-big"], ["returned", "[data-card=money-in] [data-row=returned]"], ["refunds", "[data-card=money-spent] [data-row=refunds]"],
  ["cash", "[data-card=money-spent] [data-row=refunds-cash]"], ["counted", "[data-profit-view=items] .font-amount-big"], ["estimated", "[data-profit-view=estimated] .font-amount-big"]
].map(async ([name, selector]) => [name, await shown(app, selector)])));

test("two of six come back in cash: Home and My money change by exactly that, and are as before when it is undone later", { skip, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("cash", 412, 915);
    const home = { left: "₵270.00", returned: null, spent: "₵0.00" };
    const money = { left: "₵270.00", returned: null, refunds: null, cash: null, counted: "₵90.00", estimated: "₵90.00" };
    await app.tab("Home");
    await until(() => homeFigures(app), home, "Home before");
    await app.tab("Money");
    await until(() => moneyFigures(app), money, "My money before");

    await openCashSale(app);
    await choose(app, 2);
    await record(app);
    await press(app, "[data-return-done]");
    await app.click("^Done$");
    await app.tab("Home");
    await until(() => homeFigures(app), { left: "₵180.00", returned: "₵90.00", spent: "₵90.00" }, "Home with the return");
    await app.tab("Money");
    // Two breads less, each with a profit of 15.00.
    await until(() => moneyFigures(app), { left: "₵180.00", returned: "₵90.00", refunds: "₵90.00", cash: "₵90.00", counted: "₵60.00", estimated: "₵60.00" }, "My money with the return");

    await openCashSale(app);
    await undoReturn(app);
    await waitFor(async () => !(await has(app, "[data-return-undo]")), "nothing left to undo");
    await app.click("^Done$");
    await app.tab("Home");
    await until(() => homeFigures(app), home, "Home as before");
    await app.tab("Money");
    await until(() => moneyFigures(app), money, "My money as before");
  });
});

// The sizes of each screen on two sheets, drawn by the same browser: the phones and tablets, and the laptops.
async function sheets(app) {
  if (!PICTURES) return;
  await app.send("Page.navigate", { url: "about:blank" });
  await sleep(200);
  for (const screen of new Set(taken.map(([name]) => name))) {
    for (const [part, width, height] of [["small", 2300, 940], ["wide", 2400, 1560]]) {
      await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await app.evaluate(`(document.body.innerHTML = "", document.body.style.cssText = "margin:0;display:flex;flex-wrap:wrap;gap:12px;background:#777;font:16px sans-serif;color:#fff", true)`);
      for (const [, size, data] of taken.filter(([name, size]) => name === screen && /^1[24]/.test(size) === (part === "wide"))) {
        await app.evaluate(`new Promise((resolve) => { const box = document.createElement("div"); box.textContent = ${JSON.stringify(size)}; const image = new Image(); image.style.cssText = "display:block;height:${part === "wide" ? 735 : 910}px"; image.onload = () => resolve(true); image.src = "data:image/png;base64,${data}"; box.append(image); document.body.append(box); })`);
      }
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${PICTURES}/sheet-${screen}-${part}.png`, Buffer.from(data, "base64"));
    }
  }
  taken.length = 0;
}
const taken = [];

// Nothing runs over and no word is cut, at every size; the picture of it.
async function everySize(app, screen, selector, { open = null } = {}) {
  await atEverySize(app, async (size) => {
    const where = `${screen} ${size}`;
    if (open && !(await has(app, selector))) await open();
    await sees(app, selector);
    const layout = await app.evaluate(LAYOUT);
    assert.ok(layout.pageWide <= layout.innerWidth && layout.areaOver <= 0, `${where}: runs over`);
    assert.deepEqual(layout.cut, [], `${where}: words that are cut`);
    // What it is about is wholly in view once it is scrolled to.
    const part = await app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth }; })()`);
    assert.ok(part.left >= 0 && part.right <= part.width + 0.5, `${where}: ${JSON.stringify(part)}`);
    if (!PICTURES) return;
    await sleep(200);
    const { data } = await app.send("Page.captureScreenshot", { format: "png" });
    mkdirSync(PICTURES, { recursive: true });
    writeFileSync(`${PICTURES}/${screen}-${size}.png`, Buffer.from(data, "base64"));
    taken.push([screen, size, data]);
  });
  await app.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
  await waitFor(() => app.evaluate(`document.querySelector(".pos-app").dataset.layout === "phone"`), "the phone again");
}

test("a credit sale: the customer’s history and the Owed sum know the return, and every screen of it fits at every size", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("credit", 412, 915);
    await openCreditSale(app);
    await choose(app, 2);
    await record(app);
    await press(app, "[data-return-done]");
    await sees(app, "[data-return-undo]");
    await everySize(app, "credit-undo", "[data-return-undo]");
    await app.click("^Back$");
    // 90.00 came back: 40.00 off the debt, 50.00 in cash.
    await until(() => shown(app, "[data-record-row=returned]"), "₵40.00", "the row Returned");
    await everySize(app, "history", "[data-record-row=returned]");
    await everySize(app, "customer-card", "[data-credit-open]");
    const sum = await app.evaluate(`(async () => {
      const { summary, owedAtStart, owedAtEnd, returnedOffDebt } = await window.__report();
      return [owedAtStart + summary.givenOnCredit, summary.collectedIn + summary.corrected + returnedOffDebt + owedAtEnd, returnedOffDebt, summary.returned];
    })()`);
    assert.deepEqual(sum.slice(2), [4000, 9000]);
    assert.equal(sum[0], sum[1], "Owed at start + given on credit = paid back + Corrected + Returned + Owed at end");

    await app.tab("Home");
    await everySize(app, "home", "[data-home-returned]");
    await app.tab("Money");
    await everySize(app, "money-returned", "[data-row=returned]");
    await everySize(app, "money-refunds", "[data-row=refunds]");
    // The Daily summary of the same day: Returned 90.00, and 50.00 of it in Money spent.
    const csv = await app.evaluate("window.__csv()");
    assert.match(csv, /Debts paid,Returned,Money spent,/);
    assert.match(csv, /,90\.00,50\.00,/);
    if (PICTURES) writeFileSync(`${PICTURES}/daily-summary.csv`, csv);

    // Undone from the sale: the row is gone. (They owe nothing after the return, so they have left the list of debtors:
    // the same again, without leaving their page.)
    await app.open("credit", 412, 915);
    await openCreditSale(app);
    await choose(app, 2);
    await record(app);
    await press(app, "[data-return-done]");
    await undoReturn(app);
    await waitFor(async () => !(await has(app, "[data-return-undo]")), "nothing left to undo");
    await app.click("^Back$");
    await sees(app, "[data-credit-open]");
    await waitFor(async () => !(await has(app, "[data-record-row=returned]")), "the row Returned to go");
    await sheets(app);
  });
});

test("the sale with Undo this return, its question, and an item that is no longer in the shop, at every size", { skip, timeout: 240_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("cash", 412, 915);
    await openCashSale(app);
    await choose(app, 2);
    await record(app);
    await press(app, "[data-return-done]");
    await sees(app, "[data-return-undo]");
    await everySize(app, "sale-undo", "[data-return-undo]");
    // The question closes when the window turns into another layout (nothing is undone): asked again at each size.
    await everySize(app, "undo-question", "[role=alertdialog]", { open: () => press(app, "[data-return-undo]") });
    assert.equal(await app.evaluate(`window.__db.transactions.where("type").equals("return_undo").count()`), 0, "asked, never answered");
    await app.open("gone", 412, 915);
    await openCashSale(app);
    await press(app, "[data-return-items]");
    await everySize(app, "item-gone", "[data-return-gone]");
    await sheets(app);
  });
});

test("the owner who may only look: Returned and Refunds with the switch on and off; off, no profit and no cost anywhere", { skip, timeout: 300_000 }, async () => {
  // The costs are in the records also with the switch off: the screens alone keep them from him.
  await withViewerApp({ on: { shops: 1, each: true, cost: 333 }, off: { shops: 1, each: true, cost: 333, profit: false, costsSent: true } }, async (app) => {
    for (const name of ["on", "off"]) {
      await app.open(name, 412, 915);
      await homeStands(app);
      const words = () => app.evaluate(`document.querySelector("main").innerText`);
      const noProfit = async (where) => { if (name === "off") assert.doesNotMatch(await words(), /profit|\bcosts?\b|₵3\.33|₵987,654/i, `${where}, switch off`); };
      await until(() => shown(app, "[data-home-returned]"), "₵1,234,567.00", `Home, switch ${name}`);
      await noProfit("Home");
      if (name === "on") assert.match(await words(), /profit/i, "the same words are found with the switch on");
      await everySize(app, `viewer-home-${name}`, "[data-home-returned]");
      await app.tab("Money");
      await until(() => shown(app, "[data-row=returned]"), "₵1,234,567.00", `My money, switch ${name}`);
      assert.equal(await shown(app, "[data-row=refunds]"), "₵1,234,567.00");
      await noProfit("My money");
      await app.tab("Items");
      await waitFor(async () => /Item 01/.test(await words()), "the items");
      await noProfit("Items");
      await app.tab("Home");
      await openChanges(app);
      assert.match(await words(), /Return undone/);
      await noProfit("Undone and changed");
      assert.equal(await has(app, "[data-return-items], [data-return-undo]"), false, "no button of returns");
      await everySize(app, `viewer-changes-${name}`, "[data-change-row=returnUndone]");
      await everySize(app, `viewer-changes-returned-${name}`, "[data-change-row=itemsReturned]", { open: () => press(app, "[data-show-more]") });
      // The last change of size draws the page anew, with the first rows only.
      await sees(app, "[data-change-row]");
      if (!(await has(app, "[data-change-row=itemsReturned]"))) await press(app, "[data-show-more]");
      await sees(app, "[data-change-row=itemsReturned]");
      assert.match(await words(), /Items returned/);
      await noProfit("Undone and changed, all of it");
    }
    await sheets(app);
  });
});
