import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { PINNED_ROWS, checkPinnedAboveTabs } from "./helpers/pinnedRows.js";
import { addItem } from "./helpers/sellBar.js";
import { CIRCLE_STATE, checkCircle } from "./helpers/sellCircle.js";

// layout_v2 points 5 and 10 (V2-3b, 18 Dec 2026), real Edge at 340x667 and 360x740: the five slots in order with
// Sell exactly in the centre, the circle 44px floating 8px, its label 6px above the bar's edge, aria-current, the
// badge on the circle, and THE FLOAT NEVER COVERS ANYTHING on every screen with the bar (the five roots, 24, 25),
// with the pinned rows' buttons still taking their own taps. A salesperson sees Home, Items, Sell; a Free owner no
// Money. TABS_SHOTS_DIR=<folder> saves a screenshot of each, the circle marked with a dashed red box.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const items = `for (let n = 1; n <= 30; n += 1) {
      await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 20000 } });
    }`;
const SEEDS = {
  shop: `await setPreference("posSetupCompleted", true);
    await recordCreditSale({ name: "Amoto", phone: "0241234567", amountPesewas: 2700, now: Date.now() - 86400000 });
    ${items}
    await recordCashSale({ amountPesewas: 500, saleItems: [], now: Date.now() - 60000 });`,
  salesperson: `const shopId = await openFreshShop();
    ${items}
    await becomeRole(shopId, "salesperson");`,
  free: `const shopId = await openFreshShop();
    ${items}
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(ALL.filter((name) => name !== "view_reports"))}, limits: {}, planId: "free" }, { replace: true });`,
  // A role with neither Owed nor Money: the right side of Sell is empty and Sell does not move.
  noRight: `const shopId = await openFreshShop();
    ${items}
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(ALL.filter((name) => name !== "view_reports" && name !== "view_owed"))}, limits: {}, planId: "free" }, { replace: true });`
};
const skip = !browser && "no browser";
const SHOTS = process.env.TABS_SHOTS_DIR;
const OWNER_TABS = ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"];
const settle = (app, what, check) => waitFor(() => app.evaluate(`!document.querySelector('main [role="status"]') && (${check})`), what);
const mainHas = (re) => `${re}.test(document.querySelector("main")?.textContent ?? "")`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await app.evaluate(`(() => { const c = document.querySelector("[data-sell-circle]"); if (!c) return true; const r = c.getBoundingClientRect(); const m = document.createElement("div"); m.id = "circle-mark"; m.style.cssText = "position:fixed;pointer-events:none;z-index:9999;border:2px dashed #DC2626;left:" + (r.left - 5) + "px;top:" + (r.top - 5) + "px;width:" + (r.width + 10) + "px;height:" + (r.height + 10) + "px;border-radius:8px"; document.body.appendChild(m); return true; })()`);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
  await app.evaluate(`(document.getElementById("circle-mark")?.remove(), true)`);
}

// Reads the circle (and the pinned rows) after every scroll box is at its end and at its start: the circle must
// cover nothing in either place.
async function check(app, at, expected, { rows = 0 } = {}) {
  await sleep(200);
  checkPinnedAboveTabs(await app.evaluate(PINNED_ROWS), at, { wantRows: rows });
  checkCircle(await app.evaluate(CIRCLE_STATE), `${at} (scrolled to the end)`, expected);
  await app.evaluate(`(() => { for (const el of [document.scrollingElement, ...document.querySelectorAll("*")]) el.scrollTop = 0; return true; })()`);
  await sleep(100);
  checkCircle(await app.evaluate(CIRCLE_STATE), `${at} (at the top)`, expected);
}

const OWNER_SCREENS = [
  { name: "20 Sell with 3 in the cart", current: "Sell", rows: 1, go: async (app) => {
    await settle(app, "20", `document.querySelectorAll("[data-item-tile]").length > 0`);
    for (const name of ["Item 01", "Item 02", "Item 03"]) await addItem(app, name);
  } },
  { name: "15 Sell (keypad)", current: "Sell", rows: 1, go: (app) => app.sellByAmount() },
  { name: "22 Home with the sale badge", current: "Home", go: async (app) => {
    await settle(app, "20", `document.querySelectorAll("[data-item-tile]").length > 0`);
    for (const name of ["Item 01", "Item 02", "Item 03"]) await addItem(app, name);
    await app.tab("Home");
    await settle(app, "22", `!!document.querySelector('[data-tab="Home"][aria-current="page"]') && ${mainHas("/Amoto/")}`);
    const badge = (await app.evaluate(CIRCLE_STATE)).badge;
    assert.ok(badge && badge.kind === "items" && badge.inCircle, `the badge sits on the circle (${JSON.stringify(badge)})`);
    const circle = (await app.evaluate(CIRCLE_STATE)).circle;
    assert.ok(badge.right > circle.right - 12 && badge.top >= circle.top - 0.5, "the badge is at the circle's top right, inside the float clearance");
    assert.equal(await app.evaluate(`document.querySelector("[data-sell-slot]").getAttribute("aria-label")`), "Sell, 3 items in this sale", "the badge's words are in Sell's name");
  } },
  // rules_global.list_limit: 5 of the 30 items at first, then Show more.
  { name: "39 Items", current: "MyItems", rows: 1, go: async (app) => { await app.tab("Items"); await settle(app, "39", `document.querySelectorAll("[data-stock-chip]").length === 5`); } },
  { name: "32 Owed", current: "PeopleWhoOweYou", go: async (app) => { await app.tab("Owed"); await settle(app, "32", mainHas("/Amoto/")); } },
  { name: "33 Money (My money)", current: "MyMoney", go: async (app) => { await app.tab("Money"); await settle(app, "33", `!!document.querySelector('[data-tab="MyMoney"][aria-current="page"]') && document.querySelectorAll("main button").length > 2`); } },
  { name: "24 Today’s transactions", current: "Home", go: async (app) => { await app.menuRow("Today’s transactions"); await settle(app, "24", `/Today/.test(document.querySelector("main h1")?.textContent ?? "")`); } },
  { name: "25 Collect", current: "Home", underSheet: true, go: async (app) => {
    await app.tab("Home");
    await app.click("^Collect payment from Amoto$");
    // 25 is a sheet over Home, the bar under it.
    await waitFor(() => app.evaluate(`!!document.querySelector("section[role=dialog]")`), "25");
    await sleep(400);
  } }
];

test("V2-3b: the five slots, the Sell circle, and the float never covers anything on any screen with the bar (340x667, 360x740)", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      for (const screen of OWNER_SCREENS) {
        await app.open("shop", width, height);
        await screen.go(app);
        await sleep(200);
        await shot(app, `${width}-${screen.name.replace(/[^\w]+/g, "-")}`);
        await check(app, `${screen.name} ${width}x${height}`, { tabs: OWNER_TABS, current: screen.current, underSheet: screen.underSheet }, { rows: screen.rows ?? 0 });
      }
      // The Review and pay sheet covers the bar (V2-3): no bar, so no circle, while it is open.
      await app.open("shop", width, height);
      await settle(app, "20", `document.querySelectorAll("[data-item-tile]").length > 0`);
      await addItem(app, "Item 01");
      await app.click("^Next · ");
      await waitFor(() => app.evaluate(`!!document.querySelector("[role=dialog]")`), "the Review and pay sheet");
      await sleep(300);
      await shot(app, `${width}-55-sheet-open`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-sell-circle]")`), false, `55 sheet ${width}: no bar, no circle`);
    }
  });
});

// A salesperson has view_owed (Owed to you on Home, wiring 22) but not view_reports: Home, Items, Sell, Today, Owed.
test("V2-3b: a salesperson and a Free owner have Today and no Money, a role without Owed and Money sees Home, Items, Sell, Today; Sell stays in the centre (340x667, 360x740)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [360, 740]]) {
      for (const [seed, tabs] of [["salesperson", ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"]], ["free", ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"]], ["noRight", ["Home", "MyItems", "Sell", "TodaysTransactions"]]]) {
        await app.open(seed, width, height);
        await settle(app, "Sell", `document.querySelectorAll("[data-item-tile]").length > 0`);
        await shot(app, `${width}-${seed}-sell`);
        await check(app, `${seed} Sell ${width}x${height}`, { tabs, current: "Sell" }, { rows: 1 });
        await app.tab("Home");
        await settle(app, "22", `!!document.querySelector('[data-tab="Home"][aria-current="page"]')`);
        await shot(app, `${width}-${seed}-home`);
        await check(app, `${seed} Home ${width}x${height}`, { tabs, current: "Home" });
        await app.tab("Items");
        await settle(app, "39", `document.querySelectorAll("[data-stock-chip]").length === 5 || document.querySelectorAll("main button").length > 3`);
        await check(app, `${seed} Items ${width}x${height}`, { tabs, current: "MyItems" }, { rows: 0 });
      }
    }
  });
});
