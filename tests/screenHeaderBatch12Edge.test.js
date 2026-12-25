import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS as LOOK_SEEDS } from "./helpers/lookChecks.js";
import { checkHeader, HEADER_STATE } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 12, in real Edge at 340, 800 and 1280: the sign-in family (Sign in, Forgot
// your PIN) and the Setup screens (How do you want to sell, What do you sell, More categories, How much is, How many)
// use the shared ScreenHeader: title an h1, centred when it fits, otherwise from the left on one line; Back icon only
// (48px, accessible name Back) where the screen has one, a spacer where Back sits in the bottom row or there is none.
// The start problem screen cannot be reached in Edge (the shop always opens): its unit test and source check cover it.
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set: after, or before on the base branch).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const NAME = process.env.HEADER_SHOTS_NAME ?? "after";
const BEFORE = NAME === "before";
const WIDTHS = [[340, 740], [800, 1000], [1280, 800]];

const signin = `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  const shop = await startShops();
  await setPreference("posSetupCompleted", true);
  await saveShopName("Ama’s Provision Store");
  await appDb.settings.put({ key: "connectedShopIds", value: [shop.id] });
`;
const unpriced = `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Soap" });`;
const SEEDS = { ...LOOK_SEEDS, signin, unpriced };

const has = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);
// The topmost shared header on the page (the dialog's, when a wide dialog is open).
const STATE = HEADER_STATE.replace(`document.querySelector("[data-header-bar]")`, `[...document.querySelectorAll("[data-header-bar]")].filter((el) => el.getClientRects().length > 0).at(-1)`);
const shoot = async (app, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}-340-${NAME}.png`, Buffer.from(data, "base64"));
};

// Waits for the screen's title, draws the picture at 340, and (after) checks the whole header rule.
async function check(app, width, name, title, { back }) {
  await waitFor(() => app.evaluate(`[...document.querySelectorAll("h1")].some((h) => h.getClientRects().length > 0 && ${title}.test(h.textContent.trim()))`), `${width}px: ${name}`);
  await sleep(300);
  if (width === 340) await shoot(app, `batch12-${name}`);
  if (BEFORE) return null;
  const state = await app.evaluate(STATE);
  assert.match(state.title, title, `${width}px ${name}: the same words`);
  assert.equal(state.size, 24, `${width}px ${name}: title size`);
  assert.equal(state.weight >= 600, true, `${width}px ${name}: title weight (${state.weight})`);
  return checkHeader(state, `${width}px ${name}`, { back });
}

test("batch 12 at 340, 800 and 1280: Sign in and Forgot your PIN use the shared header", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("signin", width, height);
      await app.click("^Sign in to sync$");
      await waitFor(() => has(app, "[data-auth-column]"), `${width}px: Sign in opens`);
      await check(app, width, "sign-in", /^Sign in/, { back: true });
      await app.click("^Forgot");
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("h1")].some((h) => /^Forgot/.test(h.textContent.trim()))`), `${width}px: Forgot your PIN opens`);
      await check(app, width, "forgot-pin", /^Forgot/, { back: true });
      if (!BEFORE) {
        await app.click("^Back$");
        await waitFor(() => app.evaluate(`[...document.querySelectorAll("h1")].some((h) => /^Sign in/.test(h.textContent.trim()))`), `${width}px: Back returns to Sign in`);
      }
    }
  });
});

test("batch 12 at 340, 800 and 1280: the first Setup screens use the shared header", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("fresh", width, height);
      await check(app, width, "setup-sell", /^How do you want to sell/, { back: false });
      await app.steps(["^With items", "^Continue$"]);
      await check(app, width, "setup-items", /^What do you sell/, { back: true });
      await app.steps(["^More categories$"]);
      // Back beside the title at every width, as on What do you sell (sweep_30b point U25; before, the phone had it in the
      // bottom row).
      await check(app, width, "setup-more", /^More categories$/, { back: true });
      if (!BEFORE) {
        const sections = await app.evaluate(`[...document.querySelectorAll("[data-section-heading]")].map((h) => parseFloat(getComputedStyle(h).fontSize))`);
        assert.ok(sections.length > 0 && sections.every((size) => size === 22), `${width}px: the group names are 22px section headings (${sections})`);
        assert.equal(await app.evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `${width}px: nothing overflows`);
      }
    }
  });
});

test("batch 12 at 340, 800 and 1280: How much is and How many use the shared header", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("unpriced", width, height);
      await app.toSell();
      await app.steps(["^Soap"]);
      const priceBack = !(await waitFor(() => has(app, "[data-pos-bottom-row]"), `${width}px: the screen`).then(() => true, () => false));
      await check(app, width, "how-much", /^How much is Soap/, { back: priceBack });
      await app.open("base", width, height);
      await app.toSell();
      // The tile adds one; How many opens from the quantity of its line (in the sale sheet on the phone).
      await app.steps(["^Rice", ...(width < 768 ? ["^Show this sale$"] : []), "^Quantity Rice$"]);
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("h1")].some((h) => h.getClientRects().length > 0 && /^How many Rice/.test(h.textContent.trim()))`), `${width}px: How many Rice`);
      const countBack = !(await has(app, "[data-pos-bottom-row]"));
      await check(app, width, "how-many", /^How many Rice/, { back: countBack });
    }
  });
});
