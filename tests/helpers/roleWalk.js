import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { sleep, waitFor, withEdgeApp } from "./edgeApp.js";

// One walk through the screens of a role in real Edge (viewerWalk*Edge.test.js, roleWalk*Edge.test.js): the start, Home,
// Items, an item, Owed, a debtor, My money, More details, Today's transactions and Settings, with the names of every
// button on each.
const { roles } = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));

// 1280 is the sidebar open and folded.
export const SIZES = [[340, 667], [412, 915], [768, 1024], [1032, 1376], [1280, 800], [1280, 800, "folded"], [1440, 900]];
export const sizeName = ([width, height, folded]) => `${width}x${height}${folded ? " folded" : ""}`;

const LONG_ITEM = "Golden Tree Premium Dark Chocolate with Roasted Cashew Nuts 100g";
const LONG_PERSON = "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah";

// role: owner, salesperson or viewer. items: how many. empty: nothing sold and nobody owes.
export function shopSeed(role, { items = 40, empty = false } = {}) {
  const capabilities = role === "viewer" ? `, capabilities: ${JSON.stringify(roles.viewer)}, limits: {}, planId: "test"` : "";
  return `
  const shopId = await openFreshShop();
  const { saveHideAmounts } = await import("./src/db/preferences.js");
  await saveHideAmounts(false);
  for (let index = 0; index < ${items}; index += 1) {
    const count = index % 3 === 0 ? 1_000 : 60_000;
    await createProduct({ name: index === 0 ? ${JSON.stringify(LONG_ITEM)} : "Item " + String(index).padStart(2, "0"), price: String(5 + index), cost: "3", stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5_000, countedQuantityMilli: count } });
  }
  if (${!empty}) {
    await recordCashSale({ amountPesewas: 1_250_000, attemptId: "walk-1" });
    await recordCreditSale({ amountPesewas: 12_345_600, name: ${JSON.stringify(LONG_PERSON)}, phone: "0244123456" });
    await recordCreditSale({ amountPesewas: 9_000, name: "Kofi" });
    await recordExpense({ amountPesewas: 90_000, paidAmountPesewas: 10_000, paidWith: "cash", category: "stock", newSupplier: { name: "Mensah and Sons Wholesale Provisions", phone: "0244123456" } });
  }
  // Every record of the shop, and what waits to be sent (meta has the phone's own clock).
  window.__records = async () => JSON.stringify(await Promise.all(db.tables.filter(({ name }) => name !== "meta").map(async (table) => [table.name, await table.toArray()])));
  await rememberShopAccounts([shopId], { userId: "u-1", role: ${JSON.stringify(role)}${capabilities} }, { replace: true });${role === "viewer" ? SESSION : ""}`;
}

// He is always signed in (nobody can look at a shop without it). The server answers his refresh and has nothing new; what
// it was asked is kept (window.__asked).
const SESSION = `
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "viewer", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await auth.setApiUrl("http://fake.test");
  window.__asked = [];
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    window.__asked.push(init.method + " " + path);
    if (path !== "/v1/auth/refresh") return { ok: false, status: 404, text: async () => JSON.stringify({ error: "not_found" }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ accessToken: "a", refreshToken: "stub", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "viewer", shopIds: [shopId] }) };
  });`;

// A name that is the same on every day and at every time.
const steady = (name) => name.replace(/\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, "DAY")
  .replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, "MONTH")
  .replace(/\d{1,2}[/:]\d{2}(\/\d{4})?( ?[ap]m)?/gi, "TIME");

const NAMES = `[...document.querySelectorAll("button, a[href], [role=radio], [role=switch], input[type=checkbox]")]
  .filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]"))
  .map((el) => (el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || el.type).replace(/\\s+/g, " ").trim())`;

// Reads the names until the screen stands still.
async function still(app) {
  let last = "";
  let same = 0;
  await waitFor(async () => {
    const now = await app.evaluate(`JSON.stringify([document.querySelector("main")?.textContent, ${NAMES}])`);
    same = now === last ? same + 1 : 0;
    last = now;
    return same >= 2 &&!/Loading/.test(now);
  }, "the screen to stand still");
  return JSON.parse(last)[1];
}

export const namesOn = async (app) => (await still(app)).map(steady);

// What sticks out or is cut: the page sideways, a control wider than it is, words cut without an ellipsis.
const LAYOUT = `(() => {
  const seen = [...document.querySelectorAll("body *")].filter((el) => el.getClientRects().length && !el.closest("svg, .sr-only"));
  const cut = seen.filter((el) => {
    const style = getComputedStyle(el);
    const words = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    return words && style.overflowX !== "visible" && style.overflowX !== "auto" && style.textOverflow !== "ellipsis" && style.webkitLineClamp === "none" && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1;
  });
  const over = [...document.querySelectorAll("button, a[href]")].filter((el) => el.getClientRects().length && !el.closest(".sr-only") && el.getBoundingClientRect().right > innerWidth + 0.5 && !el.closest("[data-scroll-x]"));
  return { sideways: document.documentElement.scrollWidth > innerWidth, cut: cut.map((el) => el.textContent), over: over.map((el) => el.getAttribute("aria-label") || el.textContent) };
})()`;
export const layoutOf = (app) => app.evaluate(LAYOUT);
export const GOOD_LAYOUT = { sideways: false, cut: [], over: [] };

const press = (app, selector, what) => waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent && !node.disabled); if (!el) return false; el.click(); return true; })()`), what);

// Where he is: the slot of the bar or the row of the rail and the sidebar that is the current page.
export const place = (app) => app.evaluate(`(() => { const el = document.querySelector("[data-tab-bar] [aria-current=page], [data-side-nav] [data-side-row][aria-current=page]"); return el && (el.getAttribute("data-tab") || el.getAttribute("data-side-row")); })()`);

export async function openWalk(app, seed, [width, height, folded]) {
  await app.open(seed, width, height);
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar], [data-side-nav]")`), "the bar or the sidebar");
  // The sidebar keeps its fold for the next time it opens: each walk sets its own.
  if (width >= 1280) {
    const FOLDED = `document.querySelector("[data-side-toggle]").getAttribute("aria-label") === "Expand menu"`;
    if (await app.evaluate(FOLDED) !== Boolean(folded)) await press(app, "[data-side-toggle]", "the fold button");
    await waitFor(async () => (await app.evaluate(FOLDED)) === Boolean(folded), "the fold");
  }
  await sleep(200);
}

// Every screen of the walk that this role has, in order: [name, how to get there].
export function stops(role, [width]) {
  const wide = width >= 768;
  const side = (route) => (app) => press(app, `[data-side-row="${route}"]`, `the ${route} row`);
  const money = role !== "salesperson";
  return [
    ["Start", async () => {}],
    ["Home", (app) => app.tab("Home")],
    role === "viewer" && ["Undone and changed", (app) => app.click("^Undone and changed")],
    ["Items", (app) => app.tab("Items")],
    // Without edit_items the rows of Items open nothing.
    role === "owner" && ["An item", async (app) => { if (!wide) await app.click("^Item 01"); }],
    ["Owed", (app) => app.tab("Owed")],
    ["A debtor", async (app) => { if (!wide) await app.click("^Open Nana"); }],
    money && ["My money", (app) => app.tab("Money")],
    money && ["More details", wide ? side("MoreDetails") : (app) => app.click("^More details")],
    // On the phone it is on Home; the owner who may only look has it in his menu.
    ["Today’s transactions", wide ? side("TodaysTransactions") : async (app) => {
      if (role === "viewer") await app.openMenu();
      else await app.tab("Home");
      await app.click("^Today’s transactions");
    }],
    ["Settings", wide ? side("SettingsProfitTools") : (app) => app.menuRow("Settings")]
  ].filter(Boolean);
}

// All stops in one go: [[name, the names of the buttons]]. onStop(name) runs on each screen.
export async function walkAll(app, role, size, onStop = async () => {}) {
  const found = [];
  for (const [name, go] of stops(role, size)) {
    await go(app);
    await sleep(150);
    found.push([name, await namesOn(app)]);
    await onStop(name);
  }
  return found;
}

// The names of every button on every screen of the walk, at each size, are what they were before the role viewer existed:
// the role's file was written by this check on the code of version 2.3.0 (WALK_WRITE=1). A button that is changed on
// purpose: write it again, and say so.
export async function sameButtonsAsBefore(role) {
  const file = `tests/fixtures/walkButtonsBefore.${role}.json`;
  const now = {};
  await withEdgeApp({ seeds: { shop: shopSeed(role) } }, async (app) => {
    for (const size of SIZES) {
      await openWalk(app, "shop", size);
      now[`${role} ${sizeName(size)}`] = Object.fromEntries(await walkAll(app, role, size));
    }
  });
  if (process.env.WALK_WRITE) {
    writeFileSync(file, `${JSON.stringify(now, null, 1)}\n`);
    return;
  }
  const before = JSON.parse(readFileSync(file, "utf8"));
  for (const [walk, screens] of Object.entries(now)) {
    assert.ok(Object.keys(screens).length >= 7, `${walk}: every screen of the walk`);
    assert.deepEqual(Object.keys(screens), Object.keys(before[walk]), walk);
    for (const [screen, names] of Object.entries(screens)) {
      assert.ok(names.length > 0, `${walk}, ${screen}: buttons`);
      assert.deepEqual(names, before[walk][screen], `${walk}, ${screen}`);
    }
  }
}
