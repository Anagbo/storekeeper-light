import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.home_layout (20 Dec 2026), real Edge, for VITE_HOME_TRANSACTIONS row and latest. 340px: the order
// (Today card, actions, Latest card, Needs attention, Still owed) for the owner, a salesperson and a locked phone;
// the row 52px or taller inside the Today card; Sell and Money spent 56px side by side, Sell the wider, one line;
// the Latest card with the last three of today, no money spent for a salesperson or a locked phone, no amount while
// Hide amounts is on; Needs attention only when needed; Sell, Money spent, See all and the row open their screens;
// nothing wider than the screen. 800 and 1280px: the same order but for the actions, which come first. HOME_LAYOUT_SHOTS_DIR=<folder>
// saves the 340px pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.HOME_LAYOUT_SHOTS_DIR;
const PIN = "4821";

const shop = (attention) => `const shopId = await openFreshShop();
  await setPreference("hideAmounts", HIDDEN);
  const { currentShopDatabase } = await import("./src/db/db.js");
  ${attention ? `await currentShopDatabase().products.add({ id: "yam", name: "Yam", active: true, trackStock: true, unit: "piece", onHandMilli: 1000, lowStockAtMilli: 5000, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });` : ""}
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 6000, now: Date.now() - 3 * 86400000 });
  for (let index = 0; index < 4; index += 1) await recordCashSale({ amountPesewas: 2500 + index * 100, cashReceivedPesewas: 2500 + index * 100 });
  await recordExpense({ amountPesewas: 1500, paidAmountPesewas: 1500, category: "transport", paidWith: "cash" });`;
const owner = (attention, hidden = false) => shop(attention).replace("HIDDEN", String(hidden));
const seeds = {
  owner: owner(true),
  calm: owner(false),
  hidden: owner(true, true),
  salesperson: `${owner(true)}
  await becomeRole(shopId, "salesperson");`,
  empty: `const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  await recordCreditSale({ name: "Ama Boateng", amountPesewas: 6000, now: Date.now() - 3 * 86400000 });`
};
const lockedSeed = `${owner(true)}
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  const { loadAuth } = await import("./src/sync/auth.js");
  await loadAuth();`;

// Home as drawn: its parts in page order, their boxes, and what is wider than the screen.
const LOOK = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const parts = { "[data-block]": "today", "[data-home-actions]": "actions", "[data-home-latest]": "latest", "[data-stock-notice]": "attention", "[data-owed-card]": "owed", "[data-home-transactions]": "table" };
  const found = Object.entries(parts).flatMap(([q, name]) => [...document.querySelectorAll("main " + q)].map((el) => ({ name, el })));
  found.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const row = document.querySelector("main [data-home-transactions-row]");
  const latest = document.querySelector("main [data-home-latest]");
  const spent = document.querySelector("main [data-home-spent]");
  const lines = (el) => { const tops = new Set(); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0) tops.add(Math.round(b.top / 4)); } return tops.size; };
  const banner = document.querySelector("main [data-stock-notice]");
  const main = document.querySelector("main");
  return {
    order: found.map(({ name }) => name),
    scrollWidth: document.documentElement.scrollWidth, innerWidth,
    wider: [...main.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5 && el.getClientRects().length && !el.closest("[aria-hidden=true], [inert]")).length,
    row: row && { ...box(row), inToday: !!row.closest("[data-block]"), last: row.closest("[data-home-today-footer]") === row.closest("[data-block]")?.lastElementChild },
    sell: box(document.querySelector("main [data-home-sell]")),
    spent: spent && { ...box(spent), lines: lines(spent) },
    latestRows: latest ? [...latest.querySelectorAll('[role="listitem"]')].map((el) => el.getAttribute("data-row-tone")) : null,
    banner: banner && { border: getComputedStyle(banner).borderTopWidth, icon: !!banner.querySelector("[data-stock-notice-icon]") },
    amounts: (main.innerText.match(/[0-9][0-9,]*[.][0-9]{2}/g) || []).length,
    labelAmounts: ([...main.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label")).join(" ").match(/[0-9][0-9,]*[.][0-9]{2}/g) || []).length
  };
})()`;
const HEADING = `document.querySelector("main h1")?.textContent ?? ""`;
const ON_SELL = `!!document.querySelector('[data-item-tile], [role="radio"][aria-label="Sell by amount"], [data-owner-needs-items]')`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // The whole page: the page area grows to its content for the picture, then goes back.
  const height = await app.evaluate(`Math.ceil(document.querySelector("[data-page-area]").scrollHeight + 200)`);
  await app.send("Emulation.setDeviceMetricsOverride", { width: 340, height: Math.max(740, height), deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
  await app.send("Emulation.setDeviceMetricsOverride", { width: 340, height: 740, deviceScaleFactor: 2, mobile: true });
  await sleep(200);
}

async function home(app, at, placement) {
  await app.toHome();
  await waitFor(() => app.evaluate(`!!document.querySelector("main [data-owed-card]")`), `${at}: Home`);
  if (placement === "latest") await waitFor(() => app.evaluate(`!!document.querySelector("main [data-home-latest] [role=listitem]") || !document.querySelector("main [data-home-latest]")`), `${at}: the Latest rows`);
  await sleep(300);
  return app.evaluate(LOOK);
}

function checkPhone(look, at, { placement, attention, spends }) {
  const want = ["today", "actions", ...(placement === "latest" ? ["latest"] : []), ...(attention ? ["attention"] : []), "owed"];
  assert.deepEqual(look.order, want, `${at}: the order`);
  assert.ok(look.scrollWidth <= look.innerWidth && look.wider === 0, `${at}: nothing wider than the screen (${look.wider})`);
  assert.equal(Math.round(look.sell.height), 56, `${at}: Sell is 56px`);
  if (spends) {
    assert.equal(Math.round(look.spent.height), 56, `${at}: Money spent is 56px`);
    assert.equal(look.spent.lines, 1, `${at}: Money spent on one line`);
    assert.ok(Math.abs(look.sell.top - look.spent.top) < 1, `${at}: side by side`);
    assert.ok(look.sell.width > look.spent.width, `${at}: Sell the wider (${look.sell.width} > ${look.spent.width})`);
  } else assert.equal(look.spent, null, `${at}: no Money spent`);
  if (placement === "row") {
    assert.ok(look.row && look.row.inToday && look.row.last, `${at}: the row is the last row of the Today card`);
    assert.ok(look.row.height >= 52, `${at}: the row is ${look.row.height}px`);
    assert.equal(look.latestRows, null, `${at}: no Latest card`);
  } else {
    assert.equal(look.row, null, `${at}: no row in the Today card`);
    assert.equal(look.latestRows.length, 3, `${at}: the last three`);
  }
  if (attention) assert.deepEqual(look.banner, { border: "1px", icon: true }, `${at}: the slim banner`);
}

for (const placement of ["row", "latest"]) {
  test(`340px, ${placement}: order, sizes and destinations for the owner, a salesperson, Hide amounts and no attention`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds, env: { ...ENV, VITE_HOME_TRANSACTIONS: placement } }, async (app) => {
      await app.open("owner", 340, 740);
      const look = await home(app, "owner", placement);
      checkPhone(look, `owner ${placement}`, { placement, attention: true, spends: true });
      if (placement === "latest") assert.equal(look.latestRows[0], "spent", "owner: the money spent is among the last three");
      assert.ok(look.amounts > 0, "owner: amounts shown with Hide amounts off");
      await shot(app, `340-${placement}-owner-attention`);
      // Destinations.
      await app.evaluate(`(document.querySelector("main [data-home-sell]").click(), true)`);
      await waitFor(() => app.evaluate(ON_SELL), "Sell opens Sell");
      await home(app, "owner", placement);
      await app.evaluate(`(document.querySelector("main [data-home-spent]").click(), true)`);
      await waitFor(() => app.evaluate(`${HEADING} === "Money spent"`), "Money spent opens Money spent");
      await home(app, "owner", placement);
      await app.evaluate(`(document.querySelector(${JSON.stringify(placement === "row" ? "main [data-home-transactions-row]" : "main [data-home-latest-head]")}).click(), true)`);
      await waitFor(() => app.evaluate(`/Today’s transactions/.test(${HEADING})`), `${placement} opens Today’s transactions`);

      await app.open("calm", 340, 740);
      checkPhone(await home(app, "calm", placement), `no attention ${placement}`, { placement, attention: false, spends: true });
      await shot(app, `340-${placement}-owner-calm`);

      await app.open("salesperson", 340, 740);
      const seller = await home(app, "salesperson", placement);
      checkPhone(seller, `salesperson ${placement}`, { placement, attention: true, spends: false });
      if (placement === "latest") assert.ok(!seller.latestRows.includes("spent"), "salesperson: no money spent in the card");
      await shot(app, `340-${placement}-salesperson`);

      await app.open("hidden", 340, 740);
      const hidden = await home(app, "hidden", placement);
      checkPhone(hidden, `hidden ${placement}`, { placement, attention: true, spends: true });
      assert.equal(hidden.amounts, 0, `hidden ${placement}: no amount on Home`);
      assert.equal(hidden.labelAmounts, 0, `hidden ${placement}: no amount in an accessible name`);
    });
  });

  test(`340px, ${placement}: a locked phone gets the salesperson's Home`, { skip, timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds: { owner: lockedSeed }, env: { ...ENV, VITE_HOME_TRANSACTIONS: placement }, startUp: true, eachLoad: `window.__ownerLock = await import("./src/sync/ownerLock.js");` }, async (app) => {
      await app.open("owner", 340, 740);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "the bottom bar", 60_000);
      await app.evaluate(`window.__ownerLock.setLockPin("${PIN}").then(() => true)`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-header-lock]")`), "locked");
      const look = await home(app, "locked", placement);
      checkPhone(look, `locked ${placement}`, { placement, attention: true, spends: false });
      if (placement === "latest") assert.ok(!look.latestRows.includes("spent"), "locked: no money spent in the card");
    });
  });

  test(`800 and 1280px, ${placement}: the actions first, then the same order, nothing wider than the screen`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds, env: { ...ENV, VITE_HOME_TRANSACTIONS: placement } }, async (app) => {
      for (const [width, height] of [[800, 1100], [1280, 800]]) {
        await app.open("owner", width, height);
        const look = await home(app, `${width}`, "wide");
        // wide_v2 HOME ROW (owner 23 Dec 2026): on wide the actions come first; the phone keeps its order.
        assert.deepEqual(look.order, ["actions", "today", "attention", "owed", "table"], `${width}: the order`);
        assert.ok(look.scrollWidth <= look.innerWidth && look.wider === 0, `${width}: nothing wider than the screen`);
        assert.deepEqual(look.banner, { border: "1px", icon: true }, `${width}: the slim banner`);
        assert.equal(look.row, null, `${width}: the wide table, no row`);
        assert.equal(look.latestRows, null, `${width}: the wide table, no Latest card`);
      }
      await app.open("empty", 340, 740);
      await home(app, "empty", placement);
      assert.equal(await app.evaluate(`!!document.querySelector("main [data-home-latest]")`), false, "no transaction today: no Latest card");
    });
  });
}
