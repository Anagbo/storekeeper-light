import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.wide_v2, points B, C, D and J, in real Edge at 1280x720 and 1024x768: every form is a white panel with ONE
// action bar at its bottom, always in the window; the main button is 240px (wider only when its words need it) at the
// right of the bar; the sign-in pages and the first run have the same panel; one green button while an item form is open.
// At 360 the phone keeps its full-width buttons.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[1280, 720], [1024, 768]];

const START = `localStorage.clear(); sessionStorage.clear();
  const shopId = await openFreshShop();
  await (await import("./src/db/shops.js")).saveShopName("Ama’s Provision Store");
  await setPreference("hideAmounts", false);
  const { appDb } = await import("./src/db/appDb.js");
  const signIn = async (me, role) => {
    await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, userId: me.userId, role, shopIds: [shopId], phone: "+233244123456", name: me.name });
    await rememberShopAccounts([shopId], { userId: me.userId, role }, { replace: true });
    await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
    await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
    sessionStorage.setItem("formServer", JSON.stringify({ userId: me.userId, name: me.name, role, shopIds: [shopId] }));
    await db.outbox.clear();
  };`;

const SEEDS = {
  // 12 counted items, two people who owe and 10 suppliers: the longest 45, 80 and 81.
  data: `${START}
  const { recordStockArrived } = await import("./src/db/stock.js");
  const items = [];
  for (let number = 1; number <= 12; number += 1) items.push(await createProduct({ name: "Item " + String(number).padStart(2, "0"), pricePesewas: 1500, costPricePesewas: 1200, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000, countedQuantityMilli: null } }));
  await recordStockArrived({ now: Date.now() - 86400000 * 9, lines: items.map((item) => ({ productId: item.id, quantityMilli: 20000, unitCostPesewas: 1200 })) });
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 25000, dueDate: "", now: Date.now() - 86400000 * 5 });
  await recordCreditSale({ name: "Yaw Darko", phone: "", amountPesewas: 6750, dueDate: "", now: Date.now() - 86400000 * 3 });
  for (let number = 1; number <= 10; number += 1) await recordExpense({ amountPesewas: 5000 + number, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Supplier " + String(number).padStart(2, "0"), phone: "" }, payBy: "", paidWith: "cash", now: Date.now() - 86400000 * number });
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await signIn({ userId: "owner-1", name: "Ama Mensah" }, "owner");`,
  // A phone that never connected (75), one whose owner signed out (74, 77), one that lost its shop (92), the first run.
  fresh: START,
  signedOut: `${START}
  await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  await (await import("./src/db/rememberedOwner.js")).rememberOwner({ id: shopId, name: "Ama’s Provision Store", country: "GH" }, { userId: "owner-1", role: "owner", name: "Ama Mensah", phone: "+233244123456", shopIds: [shopId] });`,
  lost: `${START}
  await signIn({ userId: "u-2", name: "Kofi Boateng" }, "salesperson");
  await appDb.meta.put({ key: "accessLost", reason: "removed_from_shop", shopId, shopName: "Ama’s Provision Store", userId: "u-2", at: Date.now() });`,
  first: `${START}
  await setPreference("posSetupCompleted", false);`
};

const EACH_LOAD = `
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    if (!String(url).startsWith("http://fake.test")) return realFetch(url, init);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const kept = sessionStorage.getItem("formServer");
    const path = new URL(url).pathname;
    if (/\\/shops\\/[^/]+\\/staff$/.test(path)) return json(200, [{ userId: "owner-1", name: "Ama Mensah", phone: "+233244123456", role: "owner", devices: [] }]);
    if (path.endsWith("/sellers")) return json(200, { shared: false, sellers: [] });
    if (path.endsWith("/devices")) return json(200, []);
    if (!kept || !path.endsWith("/auth/refresh")) return json(404, { error: "not_found" });
    return json(200, { accessToken: "a", accessExpiresAt: Date.now() + 9e5, refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, needsRecoveryCode: false, ...JSON.parse(kept) });
  };`;

const run = (body) => withEdgeApp({ seeds: SEEDS, env: ENV, startUp: true, eachLoad: EACH_LOAD }, body);
const setWindow = async (app, width, height) => {
  await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  await sleep(350);
};

// The bar, its main button and the panel. natural: how wide the button is for its words alone. scrolled: where the page is
// scrolled to before measuring (0 the top, 1 the end).
const measure = (scope, scrolled) => `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const shown = (el) => el.getClientRects().length > 0;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const bar = [...document.querySelectorAll(${JSON.stringify(scope)})].filter(shown).at(-1);
  if (!bar) return { bar: null, page: document.body.innerText.slice(0, 300) };
  // 92 covers the whole window, the sidebar too: its room is the window, not the page area behind it.
  const area = bar.closest("[data-page-area]");
  const scrolls = area ? area.scrollHeight - area.clientHeight : 0;
  if (area) area.scrollTop = ${scrolled} * scrolls;
  const buttons = [...bar.querySelectorAll("[data-action-buttons] > button, [data-action-secondary] > button")].filter(shown);
  const main = buttons.at(-1);
  const at = box(main);
  main.style.minWidth = "0";
  main.style.width = "max-content";
  const natural = main.getBoundingClientRect().width;
  main.style.minWidth = "";
  main.style.width = "";
  const style = getComputedStyle(bar);
  const inner = box(bar).right - parseFloat(style.paddingRight);
  const panel = bar.closest("[data-task-column]");
  const over = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
  const room = area ? { left: area.getBoundingClientRect().left, width: area.clientWidth } : { left: 0, width: document.documentElement.clientWidth };
  return {
    bar: bar.getAttribute("data-action-bar"), main: at, natural, inner, label: main.textContent.trim(), others: buttons.slice(0, -1).map(box),
    panel: panel && box(panel), roomCentre: room.left + room.width / 2, window: innerHeight, scrolls,
    onTop: Boolean(over && bar.contains(over)), sideways: document.documentElement.scrollWidth - innerWidth, areaSideways: area ? area.scrollWidth - area.clientWidth : 0
  };
})()`;

const PANEL_BAR = '[data-action-bar="panel"]';

// What every bar keeps, with the page at its top and at its end.
// shares: the main button shares a narrow row with two others (40: Delete item and Cancel) and is 160 to 240px.
async function goodBar(app, where, { scope = PANEL_BAR, panel = 640, shares = false } = {}) {
  let first = null;
  for (const scrolled of [0, 1]) {
    const seen = await app.evaluate(measure(scope, scrolled));
    const at = `${where}${scrolled ? ", scrolled to the end" : ""}`;
    assert.ok(seen.bar, `${at}: there is an action bar. The page showed: ${seen.page}`);
    const width = Math.max(240, seen.natural);
    if (shares) assert.ok(seen.others.length === 2 && seen.main.width >= 200 && seen.main.width <= 240.5 && seen.others.every((other) => Math.abs(other.top + other.height / 2 - seen.main.top - seen.main.height / 2) < 4), `${at}: three buttons in one row, “${seen.label}” up to 240px: ${seen.main.width}`);
    else assert.ok(Math.abs(seen.main.width - width) <= 1.5, `${at}: “${seen.label}” is 240px, or as wide as its words (${seen.natural}): ${seen.main.width}`);
    assert.ok(seen.main.width <= 400, `${at}: “${seen.label}” is not stretched: ${seen.main.width}`);
    assert.ok(seen.main.height >= 55.5, `${at}: “${seen.label}” is 56px tall: ${seen.main.height}`);
    assert.ok(Math.abs(seen.main.right - seen.inner) <= 1.5, `${at}: “${seen.label}” is at the right of the bar: ${seen.main.right} of ${seen.inner}`);
    for (const other of seen.others) assert.ok(other.right <= seen.main.left + 0.5, `${at}: the other action is to the left of the main one`);
    if (seen.bar === "panel") {
      assert.ok(seen.main.top >= 0 && seen.main.bottom <= seen.window, `${at}: “${seen.label}” is inside the window: ${seen.main.top} to ${seen.main.bottom} of ${seen.window}`);
      assert.ok(seen.onTop, `${at}: nothing covers “${seen.label}”`);
      if (panel) assert.ok(Math.abs(seen.panel.width - panel) <= 1, `${at}: the panel is ${panel}px: ${seen.panel.width}`);
      assert.ok(Math.abs(seen.panel.left + seen.panel.width / 2 - seen.roomCentre) <= 8, `${at}: the panel is centred: ${seen.panel.left + seen.panel.width / 2} of ${seen.roomCentre}`);
    }
    assert.ok(seen.sideways <= 0 && seen.areaSideways <= 0, `${at}: no sideways scroll`);
    first ??= seen;
  }
  return first;
}

const TITLE = (words) => `[...document.querySelectorAll("main h1, [data-access-lost] h1")].some((h) => h.getClientRects().length && ${words}.test(h.textContent.trim()))`;

async function reach(app, seed, { name, steps = [], see, before }, [width, height] = SIZES[0]) {
  await app.open(seed, width, height);
  await setWindow(app, width, height);
  await app.steps(steps).catch(async (error) => {
    throw new Error(`${name}: ${error.message}. The page showed: ${(await app.evaluate("document.body.innerText")).slice(0, 400)}`);
  });
  await before?.(app);
  await waitFor(() => app.evaluate(TITLE(see)), `${name}: its title ${see}`);
  await sleep(200);
}

async function bothSizes(app, seed, screen, check = goodBar) {
  await reach(app, seed, screen);
  for (const [width, height] of SIZES) {
    await setWindow(app, width, height);
    const seen = await check(app, `${screen.name} at ${width}x${height}`, screen);
    if (screen.long) assert.ok(seen.scrolls > 0, `${screen.name} at ${width}x${height}: the form is longer than the window (so the bar has to stick)`);
  }
}

const OWE = ["sell:amount", "^5$", "^Next · ", "^Owe$", "^Next$"];
const COLUMNS = [
  { name: "44 Money spent", steps: ["tab:Home", "^Money spent"], see: "/^Money spent$/" },
  { name: "16 Split payment", steps: ["sell:amount", "^5$", "^Next · ", "^Split payment$", "^Next$"], see: "/Split payment/" },
  { name: "17 Who owes you", steps: OWE, see: "/Who owes you/" },
  { name: "34 New person", steps: [...OWE, "New person"], see: "/New person/" },
  { name: "18 When will they pay", steps: [...OWE, "Ama Boateng", "^Next"], see: "/^When will/" },
  { name: "26 Collect, pay part", steps: ["tab:Owed", "Ama Boateng", "^Collect", "^Pay part$"], see: "/^Collect/" },
  { name: "62 Customer sends", steps: ["sell:amount", "^5$", "^Next · ", "^MoMo$", "^Next$", "Customer sends to my number"], see: "/Customer sends/" },
  { name: "84 Add a salesperson", steps: ["^Settings", "^Staff and devices", "Add a salesperson$"], see: "/Add a salesperson/" }
];

test("task columns: the main button is 240px at the right of a bar that is in the window (selling and credit)", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => { for (const screen of COLUMNS.slice(0, 5)) await bothSizes(app, "data", screen); });
});

test("task columns: the same on Collect, MoMo, staff and shops", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => { for (const screen of COLUMNS.slice(5)) await bothSizes(app, "data", screen); });
});

test("the longest forms keep the main button in the window: 45 with 10 suppliers, 80 with 10 lines, 81, 53", { skip, timeout: 300_000 }, async () => {
  const lines = Array.from({ length: 10 }, (_, index) => `^Item ${String(index + 1).padStart(2, "0")}, `);
  await run(async (app) => {
    await bothSizes(app, "data", { name: "45 Stock on credit", long: true, steps: ["tab:Home", "^Money spent", "type:10", "^Stock$", "^No$", "^Show all"], see: "/Stock on credit/" });
    assert.equal(await app.evaluate(`document.querySelectorAll("[data-supplier-id]:not([data-supplier-id=new])").length`), 10, "45: ten suppliers");
    // Two parts like Sell (rules_global.stock_arrived_layout point 2): Save is in the foot of the right one, no bar.
    await bothSizes(app, "data", { name: "80 Stock arrived", steps: ["tab:Items", "^Stock arrived$", ...lines], see: "/Stock arrived/" }, async (at, where) => {
      const save = await at.evaluate(`(() => {
        const button = [...document.querySelectorAll("main button")].find((b) => b.getClientRects().length && /^Save/.test(b.textContent.trim()));
        const r = button.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, window: innerHeight, onTop: button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) };
      })()`);
      assert.ok(save.top >= 0 && save.bottom <= save.window && save.bottom - save.top >= 55.5 && save.onTop, `${where}: Save is in the window, 56px, with nothing over it (${JSON.stringify(save)})`);
    });
    assert.equal(await app.evaluate(`document.querySelectorAll("[data-stock-line]").length`), 10, "80: ten lines");
    await bothSizes(app, "data", { name: "81 Count stock", long: true, steps: ["tab:Items", "^Count stock$"], see: "/Count stock/" });
    await bothSizes(app, "data", { name: "53 How much do they owe", steps: ["tab:Owed", "Add debt$", "Ama Boateng", "^Next"], see: "/How much do they owe/" });
  });
});

test("the sign-in pages and 92 are the same centred 640px panel", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    await bothSizes(app, "signedOut", { name: "74 Sign in", steps: ["^Sign in to sync$"], see: "/./" });
    await bothSizes(app, "signedOut", { name: "77 Forgot your PIN", steps: ["^Sign in to sync$", "^Forgot"], see: "/^Forgot/" });
    await bothSizes(app, "fresh", { name: "75 Connect my shop", steps: ["^Settings", "^Connect my shop$"], see: "/Connect my shop/" });
    await bothSizes(app, "lost", { name: "92 Access lost", see: "/./" });
  });
});

const STARTER = ["^With items", "^Continue$"];
// How many different left edges the rows have, and how many of them stand beside the first.
const ROWS = (selector) => `(() => {
  const boxes = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect());
  return { all: boxes.length, columns: new Set(boxes.map((r) => Math.round(r.left))).size, beside: boxes.filter((r) => Math.abs(r.top - boxes[0].top) < 2).length };
})()`;

test("the first run: 36, 51 and 52 have their rows in columns and Continue or Done in the window", { skip, timeout: 300_000 }, async () => {
  const columns = (selector) => async (app, where) => {
    const seen = await goodBar(app, where, { panel: null });
    assert.ok(seen.panel.width <= 961, `${where}: the panel is at most 960px: ${seen.panel.width}`);
    const rows = await app.evaluate(ROWS(selector));
    assert.ok(rows.all > 3 && rows.columns >= 2 && rows.beside >= 2, `${where}: rows in two columns or more: ${JSON.stringify(rows)}`);
    return seen;
  };
  await run(async (app) => {
    const row = "[data-starter-rows] button[aria-pressed]";
    await bothSizes(app, "first", { name: "36 Your starter list", steps: [...STARTER, "^Provisions shop", "^Continue"], see: "/starter list|Your/i" }, columns(row));
    await bothSizes(app, "first", { name: "51 More categories", steps: [...STARTER, "^More categories$"], see: "/More categories/" }, columns("main section button[aria-pressed]"));
    await bothSizes(app, "first", { name: "52 Your starter list, grouped", steps: [...STARTER, "^Provisions shop", "^Food and drinks", "^Fresh produce", "^Hair and beauty", "^Continue"], see: "/starter list|Your/i" }, columns(row));
    assert.ok(await app.evaluate(`document.querySelectorAll("[data-starter-rows]").length`) >= 2, "52: a group for each category");
  });
});

// The visible buttons with the main look on the page (the sidebar has none of them).
const GREEN = `[...document.querySelectorAll('main button[data-look="main"]')].filter((el) => el.getClientRects().length).map((el) => el.textContent.trim())`;

test("Settings Shop, 40 and 41: the bar of a pane, and one green button while an item form is open", { skip, timeout: 300_000 }, async () => {
  const oneGreen = async (app, where) => {
    // 40 has Delete item and Cancel too (rules_global.items_page point 2, 24 Dec 2026).
    const seen = await goodBar(app, where, { scope: "[data-items-detail] [data-action-bar]", shares: where.startsWith("40") });
    assert.deepEqual(await app.evaluate(GREEN), [seen.label], `${where}: only the form’s Save is green`);
    assert.ok(seen.main.bottom <= seen.window, `${where}: Save is inside the window at the top of the page: ${seen.main.bottom} of ${seen.window}`);
    return seen;
  };
  await run(async (app) => {
    await bothSizes(app, "data", { name: "47 Settings, Shop", steps: ["^Settings"], see: "/^Settings/" }, (at, where) => goodBar(at, where, { scope: '[data-action-bar="pane"]:has([data-settings-save])' }));
    // A pane of Settings since W3 (wide_v2 F), as the Shop pane.
    await bothSizes(app, "data", { name: "86 Add a shop", steps: ["^Settings", "^Add a shop"], see: "/^Settings/" }, (at, where) => goodBar(at, where, { scope: '[data-action-bar="pane"]:has([data-add-shop-submit])' }));
    await bothSizes(app, "data", { name: "41 New item", steps: ["tab:Items", "New item$"], see: "/Items/" }, oneGreen);
    await bothSizes(app, "data", { name: "40 Edit item", steps: ["tab:Items", "^Item 01"], see: "/Items/" }, oneGreen);
  });
});

test("the phone is as before at 360: no bar, full-width buttons on 44 and 75", { skip, timeout: 300_000 }, async () => {
  await run(async (app) => {
    const phone = [360, 740];
    const look = `(() => {
      const shown = (el) => el.getClientRects().length > 0;
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
      const main = [...document.querySelectorAll('main button[data-look="main"]')].filter(shown).at(-1);
      const row = main.closest("[data-pos-bottom-row]");
      const back = row?.querySelector('[aria-label="Back"]');
      return { bars: document.querySelectorAll("[data-action-bar]").length, main: box(main), back: back ? box(back) : null, sideways: document.documentElement.scrollWidth - innerWidth };
    })()`;
    await reach(app, "data", COLUMNS[0], phone);
    const spent = await app.evaluate(look);
    assert.equal(spent.bars, 0, "44: no wide bar");
    assert.deepEqual([spent.back.left, spent.back.width, spent.main.left, spent.main.right], [16, 56, 80, 344], "44: Back 56px, then Save to the page’s edge");
    assert.ok(spent.sideways <= 0, "44: no sideways scroll");

    await app.open("fresh", ...phone);
    await app.openMenu();
    await app.steps(["^Settings", "^Connect my shop$"]);
    await waitFor(() => app.evaluate(TITLE("/Connect my shop/")), "75 on the phone");
    await sleep(200);
    const connect = await app.evaluate(look);
    assert.equal(connect.bars, 0, "75: no wide bar");
    assert.deepEqual([connect.main.left, connect.main.right], [16, 344], "75: the button is as wide as the page");
    assert.ok(connect.sideways <= 0, "75: no sideways scroll");
  });
});
