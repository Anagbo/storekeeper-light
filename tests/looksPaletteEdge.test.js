import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.looks_setting in real Edge, through the app's own start (App.jsx): the open shop's palette on <html>,
// and the Colours row of 47 at 340px and 1280px. LOOKS_SHOTS=<folder> keeps pictures of the row.
const SHOTS = process.env.LOOKS_SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const NO_LOOKS = ALL.filter((name) => !["choose_palette", "choose_export_look"].includes(name));

// As main.jsx starts the app, and what the checks reach in the page.
const EACH_LOAD = `
  const { applyPalette } = await import("./src/theme/applyPalette.js");
  const { devPalette } = await import("./src/theme/devPalette.js");
  const { ACTIVE_PALETTE } = await import("./src/theme/palettes.js");
  applyPalette(import.meta.env.DEV ? devPalette() : ACTIVE_PALETTE);
  window.__sk = { db, shops: await import("./src/db/shops.js"), pull: await import("./src/sync/pull.js"), lock: await import("./src/sync/ownerLock.js") };`;

// A signed-in session on the open shop (and on two more: Adum with Earth, Tema with nothing chosen).
const seed = ({ role = "owner", capabilities = ALL, planCapabilities, look }) => `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  await shops.saveShopName("Kejetia shop");
  await createProduct({ name: "Rice", pricePesewas: 500 });
  const adum = (await shops.createShop("Adum shop")).id;
  const tema = (await shops.createShop("Tema shop")).id;
  await shops.withShopDatabase(adum, (database) => database.shop.update(adum, { appPalette: "earth" }));
  ${look ? `await db.shop.update(shopId, { appPalette: ${JSON.stringify(look)} });` : ""}
  const plan = { capabilities: ${JSON.stringify(capabilities)}, limits: {}, ${planCapabilities ? `planCapabilities: ${JSON.stringify(planCapabilities)}, ` : ""}planId: "any" };
  const shopIds = [shopId, adum, tema];
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "${role}", shopIds, phone: "+233244123456", name: "Ama", ...plan });
  await rememberShopAccounts(shopIds, { userId: "u-1", role: "${role}", ...plan }, { replace: true });
  await (await import("./src/sync/auth.js")).loadAuth();
  window.__ids = { shopId, adum, tema };`;

const SELLER = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).roles.salesperson;
const seeds = {
  owner: seed({ planCapabilities: ALL }),
  locked: seed({ capabilities: NO_LOOKS, planCapabilities: NO_LOOKS, look: "teal" }),
  noAnswer: seed({ look: "teal" }),
  seller: seed({ role: "salesperson", capabilities: SELLER, planCapabilities: ALL }),
  teal: seed({ planCapabilities: ALL, look: "teal" })
};

const ON_HTML = `Object.fromEntries([...document.documentElement.style].filter((name) => name.startsWith("--color-")).map((name) => [name, document.documentElement.style.getPropertyValue(name).trim()]))`;
const ROW = `!!document.querySelector("[data-colours-row]")`;
const inOrder = (variables) => JSON.stringify(Object.entries(variables).sort(([a], [b]) => (a < b ? -1 : 1)));
const expected = (key) => inOrder(key === "default" ? {} : paletteVariables(key));

// Waits until <html> has exactly the variables of a palette (none for default).
async function drawn(app, key, when) {
  let last;
  await waitFor(async () => { last = inOrder(await app.evaluate(ON_HTML)); return last === expected(key); }, `${when}: ${key} on <html>`, 8_000)
    .catch((error) => { throw new Error(`${error.message}, it has ${Object.keys(PALETTES).find((name) => expected(name) === last) ?? last}`); });
}

async function settings(app, width) {
  if (width < 768) await app.menuRow("Settings");
  else await app.click("^Settings$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-account]")`), "Settings");
}

const openList = async (app) => {
  await waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-palette-dropdown]"); if (!b || b.disabled) return false; b.click(); return true; })()`), "the Colours button");
  await waitFor(() => app.evaluate(`document.querySelectorAll("[data-palette-option]").length === 8`), "the eight palettes");
};
const pick = async (app, key) => {
  await openList(app);
  await app.evaluate(`(document.querySelector('[data-palette-option="${key}"]').click(), true)`);
};
const shownName = (app) => app.evaluate(`document.querySelector("[data-palette-current]")?.textContent`);

// The row, open or closed: nothing sideways, 17px words, 48px targets, and nothing cut by the card or the pane.
const FIT = `(() => {
  const row = document.querySelector("[data-colours-row]");
  row.scrollIntoView({ block: "center" });
  const card = row.closest("section").getBoundingClientRect();
  const parts = [...row.querySelectorAll("*")].filter((el) => el.getClientRects().length);
  const list = row.querySelector("[role=listbox]")?.getBoundingClientRect();
  const under = [...document.querySelectorAll("section[aria-labelledby=settings-payments]")][0]?.getBoundingClientRect();
  return {
    sideways: document.documentElement.scrollWidth > innerWidth,
    out: parts.filter((el) => { const r = el.getBoundingClientRect(); return r.left < card.left - 0.5 || r.right > card.right + 0.5 || r.bottom > card.bottom + 0.5; }).length,
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: parts.filter((el) => !el.closest(".text-helper") && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 17).map((el) => el.textContent),
    low: [...row.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().height < 48).map((el) => el.textContent),
    overlaps: !!(list && under && under.top < list.bottom)
  };
})()`;
const GOOD = { sideways: false, out: 0, small: [], low: [], overlaps: false };
const LOCKED = `(() => { const row = document.querySelector("[data-colours-row]"); return { text: row.innerText.replace(/\\s+/g, " ").trim(), disabled: row.querySelector("[data-palette-dropdown]").disabled, plan: !!row.querySelector("[data-colours-plan]") }; })()`;

async function picture(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function press(app, key, code) {
  for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
  await sleep(80);
}

test("a build with Mint: the owner's choice, a locked row, a salesperson and a locked phone", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, env: { VITE_PALETTE: "mint" }, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    for (const [width, height] of [[340, 667], [1280, 800]]) {
      const at = `${width}px`;
      // The plan has it: a pick is drawn at once, Green takes every variable away.
      await app.open("owner", width, height);
      await drawn(app, "mint", `${at}, nothing chosen`);
      await settings(app, width);
      await waitFor(() => app.evaluate(ROW), `${at}: the Colours row`);
      assert.equal(await shownName(app), "Mint", `${at}: the build's palette by name`);
      assert.deepEqual(await app.evaluate(FIT), GOOD, `${at}: closed`);
      await picture(app, `colours-closed-${width}`);
      await openList(app);
      assert.deepEqual(await app.evaluate(FIT), GOOD, `${at}: the list open`);
      await picture(app, `colours-open-${width}`);
      // The last row can be scrolled to, clear of the bottom bar: a tap in its middle lands on it.
      assert.equal(await app.evaluate(`(() => {
        const last = document.querySelector('[data-palette-option="moss"]');
        last.scrollIntoView({ block: "center" });
        const r = last.getBoundingClientRect();
        return last.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      })()`), true, `${at}: Moss can be tapped`);
      await press(app, "Escape", 27);
      assert.equal(await app.evaluate(`!document.querySelector("[role=listbox]") && document.activeElement.matches("[data-palette-dropdown]")`), true, `${at}: Escape closes`);
      await pick(app, "teal");
      await drawn(app, "teal", `${at}, Teal picked`);
      assert.equal(await shownName(app), "Teal");
      await pick(app, "moss");
      await drawn(app, "moss", `${at}, Moss picked`);
      assert.equal(await shownName(app), "Moss");
      await pick(app, "default");
      await drawn(app, "default", `${at}, Green picked`);
      assert.equal(await shownName(app), "Green");

      // The plan lacks it: the kept choice is not drawn, the row says why. Subscriptions are off: no My plan.
      await app.open("locked", width, height);
      await settings(app, width);
      await waitFor(() => app.evaluate(ROW), `${at}: the locked row`);
      await sleep(300);
      await drawn(app, "mint", `${at}, locked`);
      assert.deepEqual(await app.evaluate(LOCKED), { text: "Colours For every phone of this shop. Mint Your plan does not include this.", disabled: true, plan: false }, at);
      assert.deepEqual(await app.evaluate(FIT), GOOD, `${at}: locked`);
      await picture(app, `colours-locked-${width}`);
    }

    // No plan answer yet: no row, and the build's palette.
    await app.open("noAnswer", 340, 667);
    await settings(app, 340);
    await waitFor(() => app.evaluate(`!!document.getElementById("settings-require-items")`), "Preferences");
    await sleep(300);
    assert.equal(await app.evaluate(ROW), false, "no answer: no row");
    await drawn(app, "mint", "no answer");

    // A salesperson: no row; a look pulled from the owner's phone is drawn in the app as it is.
    await app.open("seller", 340, 667);
    await settings(app, 340);
    await drawn(app, "mint", "salesperson");
    assert.equal(await app.evaluate(ROW), false, "salesperson: no row");
    await app.evaluate(`(async () => {
      window.__same = document.querySelector("[data-settings-account]");
      const { shopId } = window.__ids;
      const at = Date.now() + 1000;
      await window.__sk.pull.applyPullPage(window.__sk.db, { events: [], cursor: 1, things: [{ id: shopId, shopId, kind: "shop", updatedAt: at, data: { appPalette: "earth" }, fieldClock: { appPalette: { t: at, d: "other-phone" } } }] });
      return true;
    })()`);
    await drawn(app, "earth", "a pulled look");
    assert.equal(await app.evaluate(`window.__same.isConnected`), true, "the same screen: nothing was opened again");

    // The owner's phone, locked: no row, and the shop's look stays.
    await app.open("teal", 340, 667);
    await drawn(app, "teal", "before the lock");
    await app.evaluate(`window.__sk.lock.setLockPin("4821").then(() => true)`);
    assert.equal(await app.evaluate("window.__sk.lock.isLocked()"), true);
    await settings(app, 340);
    await sleep(300);
    assert.equal(await app.evaluate(ROW), false, "locked phone: no row");
    await drawn(app, "teal", "locked phone");
  });
});

test("subscriptions on: the locked row has the My plan button, and it opens My plan", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, env: { VITE_ENABLE_SUBSCRIPTION: "true" }, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    for (const [width, height] of [[340, 667], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("locked", width, height);
      await settings(app, width);
      await waitFor(() => app.evaluate(ROW), `${at}: the locked row`);
      assert.deepEqual(await app.evaluate(LOCKED), { text: "Colours For every phone of this shop. Green Your plan does not include this. My plan", disabled: true, plan: true }, at);
      assert.deepEqual(await app.evaluate(FIT), GOOD, `${at}: locked, with My plan`);
      await app.evaluate(`(document.querySelector("[data-colours-plan]").click(), true)`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-colours-row]") && [...document.querySelectorAll("h1, h2")].some((el) => el.offsetParent && el.textContent.trim() === "My plan")`), `${at}: My plan`);
    }
  });
});

test("a shop switch changes and clears the colours; ?palette= wins in development only", { skip, timeout: 300_000 }, async () => {
  const openWith = async (app, search) => {
    await app.evaluate("window.__seeded = false, true");
    await app.send("Page.navigate", { url: `${await app.evaluate("location.origin")}/?case=teal${search}` });
    await waitFor(() => app.evaluate("window.__seeded === true && !!document.querySelector('main')").catch(() => false), `the app with ${search}`, 60_000);
  };
  const switchTo = (app, name) => app.evaluate(`window.__sk.shops.openShop(window.__ids.${name}).then(() => true)`);
  await withEdgeApp({ seeds, env: { DEV: true }, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    await app.open("teal", 340, 667);
    await drawn(app, "teal", "the first shop");
    for (const [name, key] of [["adum", "earth"], ["tema", "default"], ["shopId", "teal"], ["tema", "default"], ["adum", "earth"]]) {
      await switchTo(app, name);
      await drawn(app, key, `switched to ${name}`);
    }
    await openWith(app, "&palette=charcoal");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "the app is drawn");
    await sleep(500);
    await drawn(app, "charcoal", "the preview");
    await switchTo(app, "adum");
    await sleep(500);
    await drawn(app, "charcoal", "the preview after a switch");
  });
});
