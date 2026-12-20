import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { CIRCLE_STATE, checkCircle } from "./helpers/sellCircle.js";

// rules_global.bottom_bar_today (20 Dec 2026), real Edge. 340px: the tabs and their order for the owner, a
// salesperson, a locked phone and a plan without Money, every tab the same width and Sell centred (1px), Today
// opening 24 with no Back and marked. 800 and 1280px: no bar; the rail and sidebar row. The Lock turning the bar
// over and back. TODAY_TAB_SHOTS_DIR=<folder> saves the 340px pictures.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const PIN = "4821";
const OWNER = ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"];
const NO_MONEY = ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"];
const shop = `const shopId = await openFreshShop();
  await createProduct({ name: "Rice", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 700 });`;
const signedInOwner = `${shop}
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  const { loadAuth } = await import("./src/sync/auth.js");
  await loadAuth();`;
const seeds = {
  owner: shop,
  salesperson: `${shop}
    await becomeRole(shopId, "salesperson");`,
  free: `${shop}
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${JSON.stringify(ALL.filter((name) => name !== "view_reports"))}, limits: {}, planId: "free" }, { replace: true });`
};
const skip = !browser && "no browser";
const SHOTS = process.env.TODAY_TAB_SHOTS_DIR;

const TABS = `[...document.querySelectorAll("[data-tab-bar] button")].filter((b) => b.offsetParent).map((b) => b.getAttribute("data-tab"))`;
const CURRENT = `[...document.querySelectorAll('[data-tab-bar] [aria-current="page"]')].map((b) => b.getAttribute("data-tab"))`;
const HEADING = `document.querySelector("main h1")?.textContent ?? ""`;
const BACK = `[...document.querySelectorAll("main button")].filter((b) => b.getAttribute("aria-label") === "Back" || b.textContent.trim() === "Back").length`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}

const waitTabs = (app, wanted, when) => waitFor(async () => JSON.stringify(await app.evaluate(TABS)) === JSON.stringify(wanted), `${when}: the tabs ${wanted}`, 10_000);

// Every tab a fifth of the bar (within 1px of Sell's width) and Sell centred, on the screen shown.
async function checkBar(app, at, tabs, current) {
  await sleep(200);
  const state = await app.evaluate(CIRCLE_STATE);
  checkCircle(state, at, { tabs, current });
  const sell = state.slots.find((slot) => slot.tab === "Sell");
  for (const slot of state.slots) assert.ok(Math.abs(slot.width - sell.width) <= 1, `${at}: ${slot.tab} is as wide as Sell (${state.slots.map((s) => s.width)})`);
}

async function openToday(app, at) {
  await app.tab("Today");
  await waitFor(() => app.evaluate(`/Today’s transactions/.test(${HEADING})`), `${at}: 24`);
}

test("340px: each person's tabs, equal widths, Sell centred; Today opens 24 with no Back and is marked", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    for (const [seed, tabs] of [["owner", OWNER], ["salesperson", NO_MONEY], ["free", NO_MONEY]]) {
      await app.open(seed, 340, 740);
      await waitTabs(app, tabs, seed);
      await app.tab("Home");
      await waitFor(() => app.evaluate(`!!document.querySelector('[data-tab="Home"][aria-current="page"]')`), `${seed}: Home`);
      await checkBar(app, `${seed} Home`, tabs, "Home");
      await shot(app, `340-${seed}-bar`);
      if (seed === "owner") continue;
      await openToday(app, seed);
      assert.deepEqual(await app.evaluate(CURRENT), ["TodaysTransactions"], `${seed}: marked`);
      assert.equal(await app.evaluate(BACK), 0, `${seed}: no Back on the tab screen`);
      assert.equal(await app.evaluate(`document.querySelector('[data-tab="TodaysTransactions"]').getAttribute("aria-label")`), "Today’s transactions");
      await checkBar(app, `${seed} 24`, tabs, "TodaysTransactions");
      await shot(app, `340-${seed}-today`);
    }
  });
});

test("800 and 1280px: no bar; the rail and sidebar give each person Today’s transactions, on one line", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    for (const [width, height] of [[800, 1100], [1280, 800]]) {
      for (const seed of ["owner", "salesperson", "free"]) {
        const at = `${seed} ${width}`;
        await app.open(seed, width, height);
        const row = `document.querySelector('[data-side-row="TodaysTransactions"]')`;
        await waitFor(() => app.evaluate(`!!${row}`), `${at}: the row`);
        assert.equal(await app.evaluate(`!!document.querySelector("[data-tab-bar]")`), false, `${at}: no bar`);
        const seen = await app.evaluate(`(() => { const b = ${row}; const word = b.querySelector("span"); return { name: b.getAttribute("aria-label") || b.textContent.trim(), cut: word ? word.scrollWidth > word.clientWidth : false, height: b.getBoundingClientRect().height }; })()`);
        assert.equal(seen.name, "Today’s transactions", at);
        assert.ok(!seen.cut && seen.height <= 61, `${at}: one line, not cut (${JSON.stringify(seen)})`);
        await app.evaluate(`(${row}.click(), true)`);
        await waitFor(() => app.evaluate(`/Today’s transactions/.test(${HEADING})`), `${at}: 24`);
        assert.equal(await app.evaluate(`${row}.getAttribute("aria-current")`), "page", `${at}: marked`);
        assert.equal(await app.evaluate(BACK), 0, `${at}: no Back`);
      }
    }
  });
});

test("340px: Lock on gives the five tabs with Today at once, Lock off gives the owner's bar back", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { owner: signedInOwner }, startUp: true, eachLoad: `window.__ownerLock = await import("./src/sync/ownerLock.js");` }, async (app) => {
    await app.open("owner", 340, 740);
    await waitTabs(app, OWNER, "unlocked");
    await app.evaluate(`window.__ownerLock.setLockPin("${PIN}").then(() => true)`);
    await waitTabs(app, NO_MONEY, "locked");
    await app.tab("Home");
    await checkBar(app, "locked Home", NO_MONEY, "Home");
    await shot(app, "340-locked-bar");
    await openToday(app, "locked");
    assert.equal(await app.evaluate(BACK), 0, "locked: no Back on the tab screen");
    assert.deepEqual(await app.evaluate(`window.__ownerLock.unlock("${PIN}")`), { status: "ok" });
    await waitTabs(app, OWNER, "unlocked again");
  });
});
