import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor } from "./helpers/edgeApp.js";
import { homeOf, homeStands, withViewerApp } from "./helpers/viewerShopsApp.js";

// The shops of the owner who may only look load by themselves while he looks (rules_global.view_only_owner points 6 and
// 8), seen on his Home: the first load, closed in the middle of it, a third shop, the profit switch, and no network.

const LONG_NAME = "Kwabena Ofori-Atta and Daughters Wholesale Provisions";
const server = (app, changes) => app.evaluate(`window.__server.set(${JSON.stringify(changes)})`);
const refresh = (app) => app.evaluate(`window.__server.refresh()`);
const sales = async (app) => (await homeOf(app)).cards[0]?.[2];
const until = (app, check, what) => waitFor(async () => check(await homeOf(app)), what, 30_000);
// How many costs are left in every shop database on the phone.
const COSTS = `(async () => {
  let costs = 0;
  for (const { name } of await indexedDB.databases()) {
    const database = await new Promise((resolve, reject) => { const open = indexedDB.open(name); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    if (database.objectStoreNames.contains("products")) {
      const rows = await new Promise((resolve) => { const all = database.transaction("products").objectStore("products").getAll(); all.onsuccess = () => resolve(all.result); });
      costs += rows.filter((row) => row.cost_price_pesewas !== undefined && row.cost_price_pesewas !== null).length;
    }
    database.close();
  }
  return costs;
})()`;

// Every state Home goes through from now on, for what only shows for a moment.
const WATCH = `(() => {
  window.__seen = [];
  const look = () => {
    const lines = [...document.querySelectorAll("[data-shop-line]")].map((line) => line.textContent);
    window.__seen.push({
      cards: document.querySelectorAll("[data-viewer-card]").length,
      noProfitYet: Boolean(document.querySelector("[data-no-profit-yet]")),
      updated: lines.length > 0 && lines.every((line) => line.startsWith("Updated")),
      profit: document.querySelector('[data-viewer-card="profit"] [data-viewer-figure]')?.textContent ?? null
    });
  };
  look();
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  return true;
})()`;

test("his shops load in front of him: the first opens Home, the next says Loading… until it is there; closed halfway it goes on", { skip: !browser, timeout: 300_000 }, async () => {
  await withViewerApp({ first: { whole: false, shops: 2, pageSize: 10, stopAfter: 1, stopShop: 1 }, half: { whole: false, shops: 2, pageSize: 5, stopAfter: 1, stopShop: 0 } }, async (app) => {
    await app.open("first", 412, 915);
    // The run that starts when Home opens brings Madina up to date again (Updating… for a moment), so what is looked at
    // is the very reading that was waited for, not a second one.
    const one = await waitFor(async () => { const seen = await homeOf(app); return seen.cards.length === 3 && seen.shops[0]?.[1] === "Updated TIME" && seen; }, "Home with the first shop", 30_000);
    assert.equal(one.cards[0][2], "₵1,234,588.00", "the cards add the shops that are there");
    assert.deepEqual(one.shops.map(([name, line]) => [name, line]), [["Madina", "Updated TIME"], [LONG_NAME, "Loading…"]]);
    await server(app, { stopAfter: null });
    await app.reload();
    await homeStands(app);
    assert.equal(await sales(app), "₵1,240,829.00", "the second shop went on where it was");

    // Closed while the first shop was loading: no page of another shop and no first set-up, only that it is loading.
    await app.open("half", 412, 915);
    await sleep(1_500);
    assert.match(await app.evaluate(`document.querySelector("main").textContent`), /^Loading/);
    await server(app, { stopAfter: null, pageSize: 500 });
    await app.reload();
    await homeStands(app);
    assert.equal(await sales(app), "₵1,240,829.00");
  });
});

test("a third shop appears after a refresh; the profit switch off hides profit at once and takes every cost off the phone, on again brings it back; no network: what is there, with its time", { skip: !browser, timeout: 300_000 }, async () => {
  await withViewerApp({ two: { shops: 2 } }, async (app) => {
    await app.open("two", 412, 915);
    await homeStands(app);
    await server(app, { shops: 3 });
    await refresh(app);
    await until(app, ({ shops }) => shops.length === 3 && shops.every(([, line]) => line === "Updated TIME"), "the third shop");
    assert.equal((await homeOf(app)).shops[2][0], "Osu");

    // Off, and the server too slow to load anything anew yet: the profit is gone already.
    assert.ok(await app.evaluate(COSTS) > 0);
    await app.evaluate(WATCH);
    await server(app, { profit: false });
    await refresh(app);
    await until(app, ({ cards, text }) => cards.length === 2 && !/profit/i.test(text), "Home without profit");
    await waitFor(async () => (await app.evaluate(COSTS)) === 0, "no cost on the phone", 30_000);
    await homeStands(app);
    const without = await homeOf(app);
    assert.deepEqual(without.cards, [["sales", "Sales", "₵1,247,170.00"], ["stock", "Stock", "36 items"]]);

    await server(app, { profit: true });
    await refresh(app);
    await until(app, ({ cards, shops }) => cards.length === 3 && cards[1][1] === "Profit from items" && shops.every(([, line]) => line === "Updated TIME"), "Home with profit again");

    // No network, and the app closed and opened: his figures are there, each shop with its time.
    await homeStands(app);
    const before = await homeOf(app);
    // While the shops were loaded anew, each way of the switch: Home emptied only when what he may see changed, it never
    // said No profit yet, and no profit worked out from a copy without costs stood under rows that say Updated.
    const seen = await app.evaluate("window.__seen");
    const emptied = seen.filter(({ cards }, index) => cards === 0 && seen[index - 1]?.cards > 0).length;
    assert.ok(emptied <= 2, `Home emptied ${emptied} times`);
    assert.equal(seen.filter(({ noProfitYet }) => noProfitYet).length, 0, "no No profit yet on the way");
    assert.deepEqual([...new Set(seen.filter(({ updated, profit }) => updated && profit !== null).map(({ profit }) => profit))], [before.cards[1][2]]);
    await server(app, { offline: true });
    await app.reload();
    await until(app, ({ cards }) => cards.length === 3, "Home without a network");
    await homeStands(app);
    const offline = await homeOf(app);
    assert.deepEqual(offline.cards, before.cards);
    assert.equal(offline.shops.length, 3);
    assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("main button")].filter((el) => /Sell|Add|Save|Delete/.test(el.textContent)).length`), 0);
  });
});
