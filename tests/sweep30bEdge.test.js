import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sweep_30b (the shared looks, run S1) in real Edge at 340 and 1280px: the outline of white buttons, chips
// that do not move, 48px controls, one green button, dialog buttons, the recovery code and a large amount in one piece,
// Settings drawn in one go, and the remembered palette at the start.
// SWEEP30B_SHOTS_DIR=<folder> also writes the pictures (340, 360 and 1280).
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SWEEP30B_SHOTS_DIR ?? "";
const SIZES = [[340, 667], [1280, 800]];
const ALL = JSON.parse(readFileSync(new URL("./fixtures/contract/capabilities.json", import.meta.url), "utf8")).capabilities;
const BIG = 123456700;

// A signed-in owner whose plan has everything, so Settings has every row it can have.
const SHOP = `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Ama’s Provision Store");
  await shops.updateShopFields({ address: "Makola, Accra", phone: "0244123456" });
  await setPreference("hideAmounts", false);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  const { appDb } = await import("./src/db/appDb.js");
  const plan = { capabilities: ${JSON.stringify(ALL)}, limits: {}, planCapabilities: ${JSON.stringify(ALL)}, planId: "any" };
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah", ...plan });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner", ...plan }, { replace: true });
  await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
  const DAY = 86400000;
  const day = (offset) => { const d = new Date(Date.now() + offset * DAY); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };`;
const RECORDS = `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const bread = await createProduct({ name: "Bread", pricePesewas: 1500, costPricePesewas: 1200, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000, countedQuantityMilli: null } });
  await createProduct({ name: "Sugar", pricePesewas: 1800 });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 10000, unitCostPesewas: 1200 }], now: Date.now() - DAY });
  await recordCashSale({ amountPesewas: 1500, saleItems: [{ productId: bread.id, name: "Bread", unit: "piece", quantityMilli: 1000, unitPricePesewas: 1500, total_amount: 1500 }] });
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: ${BIG}, dueDate: day(-3), creditReason: "Generator", now: Date.now() - 9 * DAY });
  await recordCreditSale({ name: "Yaw Darko", amountPesewas: 6750, dueDate: day(12), now: Date.now() - DAY });
  await recordExpense({ amountPesewas: 185000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale", phone: "0244999888" }, payBy: day(-4), paidWith: "cash", now: Date.now() - 20 * DAY });
  await recordExpense({ amountPesewas: 96000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Makola Rice Traders" }, payBy: day(2), paidWith: "cash", now: Date.now() - 5 * DAY });`;
const SEEDS = {
  shop: `${SHOP}${RECORDS}`,
  teal: `${SHOP}${RECORDS} await db.shop.update(shopId, { appPalette: "teal" });`
};

// The page's own clock of what is drawn. Settings: every state of the page from its title on.
const EACH_LOAD = `
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => (/^https?:\\/\\/127\\.0\\.0\\.1/.test(String(url)) || !/^http/.test(String(url)) ? realFetch(url, init) : new Response("{}", { status: 404 }));
  window.__settings = [];
  let tapped = 0;
  document.addEventListener("click", () => { tapped = performance.now(); }, true);
  const settingsState = () => {
    const title = [...document.querySelectorAll("main h1")].find((h) => h.textContent.trim() === "Settings");
    if (!title) return null;
    const main = title.closest("main");
    const controls = [...main.querySelectorAll("button, input, h2")].map((el) => (el.id || el.getAttribute("aria-label") || el.textContent.trim()) + (el.matches("[type=checkbox]") ? (el.checked ? " on" : " off") : "") + (el.disabled ? " off" : "") + (el.matches("input:not([type=checkbox])") ? "=" + el.value : ""));
    return { words: main.innerText.replace(/\\s+/g, " ").trim(), controls: controls.join("|"), rows: main.querySelectorAll("input, h2").length };
  };
  let lastSettings = "";
  const seeSettings = (painted) => {
    const now = settingsState();
    if (!now) { lastSettings = ""; return; }
    const key = JSON.stringify(now);
    if (key !== lastSettings) { lastSettings = key; window.__settings.push({ ...now, ms: Math.round(performance.now() - tapped), frames: 0 }); }
    if (painted) window.__settings.at(-1).frames += 1;
  };
  new MutationObserver(() => seeSettings(false)).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  const eachFrame = () => { seeSettings(true); requestAnimationFrame(eachFrame); };
  requestAnimationFrame(eachFrame);
  if (new URLSearchParams(location.search).has("code")) {
    const flow = await import("./src/sync/signInFlow.js");
    flow.holdRecoveryCode("K7MQ-4XPD-9TWE");
    flow.setStartRoute("RecoveryCode");
  }
`;

const inApp = (work, more = {}) => withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD, ...more }, work);

async function openSettings(app, width) {
  if (width < 768) await app.steps(["menu:open", "^Settings"]);
  else await app.click("^Settings$");
}

// On the real production build: every frame of a start, with the palette it is painted in and how many coloured parts it shows.
const COLOURS = `(() => {
  window.__colours = [];
  const SHOWN = "[class*=bg-primary], [class*=text-primary], [class*=border-primary], [class*=bg-light], [class*=text-accent], [class*=border-accent], [class*=text-on-light]";
  const look = () => {
    const root = document.documentElement;
    if (root && document.body) {
      const now = { palette: root.style.getPropertyValue("--color-primary-ink").trim() ? "shop" : "build", coloured: [...document.querySelectorAll(SHOWN)].filter((el) => el.getClientRects().length).length, app: !!document.querySelector("[data-tab-bar]") };
      const last = window.__colours.at(-1);
      if (last && JSON.stringify(last.now) === JSON.stringify(now)) last.frames += 1;
      else window.__colours.push({ ms: Math.round(performance.now()), frames: 1, now });
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

test("the start paints the remembered palette from its first frame (cold, app kept, reload; also on a slow phone)", { skip, timeout: 300_000 }, async (t) => {
  const { buildApp, createSite, WORKER_READY } = await import("./helpers/builtApp.js");
  const site = createSite(await buildApp());
  await withEdgeApp({ seeds: SEEDS, site }, async (app) => {
    await app.open("teal", 340, 667);
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: COLOURS });
    // The build's colours on parts that are drawn, before the shop's (Teal).
    const wrongFrames = async (how) => {
      const frames = await waitFor(async () => {
        const all = await app.evaluate("window.__colours ?? []").catch(() => []);
        return all.at(-1)?.now.palette === "shop" && all.at(-1).now.app && all;
      }, `${how}: the shop's colours`, 30_000);
      const wrong = frames.filter(({ now }) => now.coloured > 0 && now.palette === "build");
      const right = frames.find(({ now }) => now.palette === "shop");
      const count = wrong.reduce((sum, one) => sum + one.frames, 0);
      t.diagnostic(`${how}: the build's colours for ${wrong.length ? right.ms - wrong[0].ms : 0} ms, ${count} frame(s)`);
      return count;
    };
    await app.visit();
    await wrongFrames("the very first start, nothing remembered");
    assert.equal(await app.evaluate(`localStorage.getItem("shop.palette")`), "teal", "only the palette's name is remembered");
    for (const slower of [1, 4]) {
      for (const time of [1, 2]) {
        const at = (how) => `${how}, ${slower}x slower, start ${time}`;
        // A frame before the app's script has run is an empty page: it has no coloured part and does not count.
        const check = async (how) => assert.equal(await wrongFrames(at(how)), 0, `${at(how)}: no frame with a part in the build's colours`);
        await app.forgetApp();
        await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
        await app.visit();
        await check("cold start");
        await app.evaluate(WORKER_READY);
        await app.visit();
        await check("start with the app kept");
        await app.evaluate("window.__colours = undefined, true");
        await app.send("Page.reload");
        await check("reload");
        await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      }
    }
  });
});

test("47 is drawn in one go: its title, then every row at once, at 340 and 1280 and on a slow phone", { skip, timeout: 300_000 }, async (t) => {
  await inApp(async (app) => {
    for (const [width, height] of SIZES) {
      for (const slower of [1, 4]) {
        for (const opening of [1, 2, 3]) {
          await app.open("shop", width, height);
          await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
          await openSettings(app, width);
          await waitFor(() => app.evaluate("window.__settings.at(-1)?.rows > 4"), `${width}: Settings`);
          await sleep(900);
          const states = await app.evaluate("window.__settings");
          await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          const withRows = states.filter((state) => state.rows > 0);
          const at = `${width}px, ${slower}x slower, opening ${opening}`;
          t.diagnostic(`${at}: title ${states[0].ms} ms, rows ${withRows[0].ms} ms, last change ${states.at(-1).ms} ms, ${withRows.length} state(s) with rows`);
          for (const id of ["settings-profit", "settings-require-items", "settings-colours", "settings-export-look", "Sign out"]) assert.ok(withRows.at(-1).controls.includes(id), `${at}: ${id} is there`);
          assert.equal(withRows.length, 1, `${at}: no row comes late or changes\n${withRows.map((state) => `${state.ms} ms ${state.controls}`).join("\n")}`);
        }
      }
    }
  });
});
