import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem } from "./helpers/sellBar.js";

// V2-5a check of the v2 screens on wide and for a salesperson, real Edge (layout_v2 points 2, 5, 9, 10, 11, 13):
// - wide 1280x800 and 1024x768 (owner): the app opens on Sell (D9) with the sidebar, no tab bar and no Sell circle;
//   a cash sale ends on 30 with New sale and no strip; the record D9 stores is the record the phone stores for the
//   same sale; Today's transactions (24) has no row button; Home, My money and Owed open from the sidebar.
// - wide with a salesperson: no My money row, no money spent on Home, Owed opens from the sidebar.
// - a salesperson's phone at 340x667: no Money slot, no My money row in the account sheet, no My money on Home.
// Covered elsewhere and not repeated: the phone bars of a salesperson and a Free owner with Sell in the centre
// (fiveSlotBarEdge), the wide salesperson's sidebar rows at 800 and 1280 (salespersonEdge), the route guard on 33
// (salespersonMoney, freePlan).
const skip = !browser && "no browser";

const seed = (role) => `
  const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  for (const name of ["Item 01", "Item 02", "Item 03"]) await createProduct({ name, pricePesewas: 500 });
  await recordCreditSale({ name: "Ama Mensah", amountPesewas: 2500 });
  await recordExpense({ amountPesewas: 1234, paidAmountPesewas: 1234, category: "transport", paidWith: "cash" });
  await becomeRole(shopId, ${JSON.stringify(role)});
  window.__lastSale = async () => (await db.transactions.toArray()).filter((row) => row.type === "sale").sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1)).at(-1);
`;
const SEEDS = { owner: seed("owner"), salesperson: seed("salesperson") };

const WIDE = [[1280, 800], [1024, 768]];
// The wide Sell page (D9): with items (20 on wide), or the keypad (15 on wide) when the shop has none.
const WIDE_SELL = "[data-sell-items-wide], [data-sell-wide]";
const text = (app) => app.evaluate(`document.querySelector("main").innerText`);
const sideRows = (app) => app.evaluate(`[...document.querySelectorAll("[data-side-row]")].map((b) => b.getAttribute("data-side-row"))`);

// A stored sale with the values that differ between two runs (ids, times, receipt numbers) masked; the keys stay,
// so a field one layout writes and the other does not still shows. A JSON text field (items_json) is read as JSON.
const VOLATILE = /(^id$|Id$|At$|^receipt|^attempt|^device|^seq)/i;
function masked(value) {
  if (typeof value === "string" && /^[[{]/.test(value)) {
    try { return { json: masked(JSON.parse(value)) }; } catch { return value; }
  }
  if (Array.isArray(value)) return value.map(masked);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, VOLATILE.test(key) ? "<varies>" : masked(value[key])]));
  return value;
}

test("wide 1280 and 1024: opens on Sell with the sidebar, no bar, no circle; a cash sale ends on 30 with New sale and no strip; D9 stores what the phone stores", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    // The phone's record of the sale: one Item 01, Cash, through the Review and pay sheet; it ends on the strip.
    await app.open("owner", 340, 667);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "340: Sell");
    await addItem(app, "Item 01");
    await app.steps(["^Next · ", "^Cash$", "^Done$"]);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), "340: the strip");
    const phoneSale = masked(await app.evaluate("window.__lastSale()"));
    assert.equal(phoneSale.amountPesewas ?? phoneSale.total_amount, 500, "340: the phone sale is ₵5.00");

    for (const [width, height] of WIDE) {
      const at = `${width}x${height}`;
      await app.open("owner", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("${WIDE_SELL}") && !!document.querySelector("[data-item-tile]")`), `${at}: the app opens on Sell (D9)`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-home-transactions]")`), false, `${at}: not Home`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-side-nav]")?.offsetParent`), true, `${at}: the sidebar`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-tab-bar]")`), false, `${at}: no tab bar`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-sell-circle]")`), false, `${at}: no Sell circle`);

      // The same sale on D9: the tile (How many? when it asks), Cash, Done.
      await app.click("^Item 01, ");
      await sleep(300);
      if (await app.evaluate(`[...document.querySelectorAll("button")].some((b) => /^Add 1$/.test(b.textContent.trim()) && b.offsetParent)`)) {
        await app.click("^1$");
        await app.click("^Add 1$");
      }
      await app.steps(["^Cash$", "^Done$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-result-amount]")`), `${at}: 30 Sale recorded`);
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("main button")].some((b) => b.offsetParent && b.textContent.trim() === "New sale")`), `${at}: New sale on 30`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-sale-strip]")`), false, `${at}: no strip on wide`);
      assert.deepEqual(masked(await app.evaluate("window.__lastSale()")), phoneSale, `${at}: D9 stores what the phone stores`);
    }
  });
});

test("wide 1280 and 1024: 24 has no row button; Home, My money and Owed open from the sidebar", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDE) {
      const at = `${width}x${height}`;
      await app.open("owner", width, height);
      await app.tab("Home");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-block=money-left]") && !!document.querySelector("[data-home-transactions]")`), `${at}: Home from the sidebar`);

      await app.click("^Today’s transactions$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-home-transactions]") && document.querySelectorAll("tbody tr").length >= 2`), `${at}: 24’s table`);
      const focusable = await app.evaluate(`[...document.querySelectorAll("tbody tr")].filter((tr) => tr.matches("[role=button], [tabindex], [onclick]") || tr.querySelector("button, a[href], [role=button], [tabindex]")).length`);
      assert.equal(focusable, 0, `${at}: no row of 24 is a button or holds one`);

      await app.tab("Money");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-card=money-in]")`), `${at}: My money from the sidebar`);

      await app.tab("Owed");
      await waitFor(async () => /Ama Mensah/.test(await text(app)), `${at}: Owed from the sidebar`);
    }
  });
});

test("wide salesperson 1280 and 1024: no My money row, no money spent on Home, Owed opens from the sidebar", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDE) {
      const at = `${width}x${height}`;
      await app.open("salesperson", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("${WIDE_SELL}")`), `${at}: the app opens on Sell`);
      const rows = await sideRows(app);
      assert.ok(rows.includes("PeopleWhoOweYou") && !rows.includes("MyMoney"), `${at}: Owed and no My money (${rows})`);
      await app.tab("Home");
      await waitFor(async () => /Money in today/i.test(await text(app)), `${at}: Home`);
      for (const secret of [/12\.34/, /Spent/i, /Money left/i, /My money/i]) assert.doesNotMatch(await text(app), secret, `${at}: Home`);
      await app.tab("Owed");
      await waitFor(async () => /Ama Mensah/.test(await text(app)), `${at}: Owed from the sidebar`);
    }
  });
});

test("salesperson phone 340x667: no Money slot, no My money row in the account sheet, no My money on Home", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("salesperson", 340, 667);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "340: the bar");
    const tabs = await app.evaluate(`[...document.querySelectorAll("[data-tab-bar] button")].filter((b) => b.offsetParent).map((b) => b.getAttribute("data-tab"))`);
    // The salesperson's bar has five slots: a Today slot (Today's transactions) where the owner has Money.
    assert.deepEqual(tabs, ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"], "340: the bar has no Money slot");
    await app.openMenu();
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-account-sheet] button[data-account-row]")`), "340: the account sheet");
    const sheet = await app.evaluate(`document.querySelector("[data-account-sheet]").innerText`);
    assert.doesNotMatch(sheet, /My money|Money spent/i, "340: no money row in the account sheet");
    await app.evaluate("history.back(), true");
    await app.tab("Home");
    await waitFor(async () => /Money in today/i.test(await text(app)), "340: Home");
    assert.doesNotMatch(await text(app), /My money|12\.34|Spent/i, "340: Home has no My money and no money spent");
  });
});
