import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { CASH, choose, credit, has, openCashSale, openCreditSale, press, record, sees, shopWith, textOf, undoReturn } from "./helpers/edgeReturns.js";
import { ENV } from "./helpers/lookChecks.js";

// Returning goods of a sale (2.5.0) in real Edge at 412px, with real clicks and the real database.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const ALLOW = `await (await import("./src/db/shops.js")).updateShopFields({ returnsSalespersonsAllowed: true });`;
const SEEDS = {
  cash: `${shopWith(1)} ${CASH}`,
  credit: `${shopWith(1)} ${credit("Yaw Mensah")}`,
  off: `${shopWith(1)} ${CASH} await role("salesperson");`,
  on: `${shopWith(1)} ${CASH} ${ALLOW} await role("salesperson");`
};
const onHand = (app) => app.evaluate(`window.__db.products.toArray().then(([item]) => item.onHandMilli)`);
const count = (app, type) => app.evaluate(`window.__db.transactions.where("type").equals(${JSON.stringify(type)}).count()`);
const moneyOn = async (app, tab) => {
  await app.tab(tab);
  const read = () => app.evaluate(`(document.querySelector("main").innerText.match(/₵[\\d,.]+/g) ?? []).join(" ")`);
  let last = "";
  // The same twice: every figure has been read from the database.
  return waitFor(async () => { const now = await read(); const same = now && now === last; last = now; return same && now; }, `the money of ${tab}`);
};

test("the owner returns two of six of a cash sale and undoes it: stock, Home and My money as before; one that stands hides Undo this sale", { skip, timeout: 120_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("cash", 412, 915);
    const [stock, money, home] = [await onHand(app), await moneyOn(app, "Money"), await moneyOn(app, "Home")];
    assert.equal(stock, 4000);
    await openCashSale(app);
    await sees(app, "[data-sale-undo]");
    await choose(app, 2);
    assert.match(await textOf(app, '[data-return-row="paid-back"]'), /₵90\.00$/);
    await record(app);
    assert.equal(await onHand(app), 6000, "back on the shelf");
    await undoReturn(app);
    await sees(app, "[data-return-items]");
    assert.equal(await count(app, "return_undo"), 1);
    assert.equal(await onHand(app), stock);
    await sees(app, "[data-sale-undo]");
    await app.click("^Done$");
    assert.equal(await moneyOn(app, "Home"), home, "Home as before");
    assert.equal(await moneyOn(app, "Money"), money, "My money as before");

    // The same once more, and it stays.
    await openCashSale(app);
    await choose(app, 2);
    await record(app);
    await press(app, "[data-return-done]");
    await sees(app, "[data-return-items]");
    await waitFor(async () => !(await has(app, "[data-sale-undo]")), "Undo this sale to go");
    // Home and My money have no line for a return yet (returns-design.md, REPORTS and S2): only the stock tells.
    assert.equal(await onHand(app), 6000);
  });
});

test("a part-paid credit sale from the customer’s page: the debt first, the rest by MoMo, and what they owe now", { skip, timeout: 120_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("credit", 412, 915);
    await openCreditSale(app);
    const row = (key) => textOf(app, `[data-return-row="${key}"]`);
    assert.deepEqual([await row("total"), await row("paid"), await row("owed")].map((text) => text.replace(/^\D+/, "")), ["270.00", "230.00", "40.00"]);
    await choose(app, 2);
    assert.equal(await row("off-debt"), "Taken off what Yaw Mensah owes ₵40.00");
    assert.equal(await row("paid-back"), "Refunded to Yaw Mensah ₵50.00");
    await press(app, '[data-return-choice="momo"]');
    await waitFor(() => app.evaluate(`document.querySelector('[data-return-choice="momo"]').getAttribute("aria-checked") === "true" || document.querySelector('[data-return-choice="momo"]').getAttribute("aria-pressed") === "true"`), "MoMo chosen");
    await record(app);
    assert.equal(await row("paid-back"), "Refunded (MoMo) ₵50.00");
    await waitFor(async () => (await row("now-owes")) === "Yaw Mensah now owes ₵0.00", "what they owe now");
    assert.equal(await app.evaluate(`window.__db.debts.toArray().then(([debt]) => debt.amountPesewas)`), 0);
    await press(app, "[data-return-done]");
    await sees(app, "[data-credit-lines]");
    await app.click("^Back$");
    await sees(app, "[data-credit-open]");
  });
});

test("a salesperson: no button with the switch off, the button with it on", { skip, timeout: 120_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("off", 412, 915);
    await openCashSale(app);
    // Long enough for the file and the shop's settings to be read.
    await assert.rejects(waitFor(() => has(app, "[data-return-items]"), "the button", 2000));
    await app.open("on", 412, 915);
    await openCashSale(app);
    await choose(app, 1);
    await record(app);
    assert.equal(await has(app, "[data-return-undo]"), false, "the undo is the owner’s");
  });
});

test("a laptop: a row of Today’s transactions opens the sale by keyboard, Return items works, and the return is undone from the sale", { skip, timeout: 120_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("cash", 1280, 800);
    await app.menuRow("Today");
    await sees(app, "[data-wide-row] [data-row-open]");
    const row = await app.evaluate(`(() => {
      const button = document.querySelector("[data-row-open]");
      const box = button.closest("tr").getBoundingClientRect();
      // Every part of the row is the button's: also the amount at the far right.
      const hit = document.elementFromPoint(box.right - 20, box.top + box.height / 2);
      button.focus();
      return { height: box.height, hit: hit === button, focused: document.activeElement === button, tab: button.tabIndex };
    })()`);
    assert.ok(row.height >= 48, `a row of 48px or more (${row.height})`);
    assert.deepEqual([row.hit, row.focused, row.tab], [true, true, 0]);
    for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) });
    await sees(app, "[data-return-items]");
    await choose(app, 2);
    await record(app);
    await press(app, "[data-return-done]");
    await sees(app, "[data-return-undo]");
    assert.equal(await onHand(app), 6000);
    await undoReturn(app);
    await waitFor(async () => !(await has(app, "[data-return-undo]")), "nothing left to undo");
    assert.equal(await onHand(app), 4000);
    await sees(app, "[data-sale-undo]");
  });
});

test("flight mode: a return is recorded and waits to be sent, and Undo this sale is hidden", { skip, timeout: 120_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("cash", 412, 915);
    await app.send("Network.enable");
    await app.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await waitFor(() => app.evaluate("navigator.onLine === false"), "flight mode");
    await openCashSale(app);
    await sees(app, "[data-sale-undo]");
    await choose(app, 2);
    await record(app);
    assert.equal(await app.evaluate(`(async () => {
      const [saved] = await window.__db.transactions.where("type").equals("return").toArray();
      return (await window.__db.outbox.toArray()).some((row) => row.recordId === saved.id);
    })()`), true, "it waits to be sent");
    await press(app, "[data-return-done]");
    await sees(app, "[data-return-items]");
    await waitFor(async () => !(await has(app, "[data-sale-undo]")), "Undo this sale to go");
  });
});
