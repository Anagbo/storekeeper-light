import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { checkHeader, HEADER_STATE } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 13 (the wide-only parts), in real Edge at 800 and 1280: Items, Owed,
// Today’s transactions and Sell with items draw the shared ScreenHeader over the whole page (title an h1 at 30px, centred
// when it fits, the page controls on a row under it); the item editor pane, the Settings panes and This sale use the
// shared card title (18px). These parts exist only from 768px: at 340 the phone screens are drawn, and the earlier
// batches check those.
const skip = !browser && "no browser";
const WIDTHS = [[800, 1000], [1280, 800]];

const SEEDS = {
  items: `await setPreference("posSetupCompleted", true);
    await createProduct({ name: "Bread", pricePesewas: 500 });
    await createProduct({ name: "Soap", pricePesewas: 800 });`,
  settings: `await setPreference("posSetupCompleted", true);`,
  c2a: `await setPreference("posSetupCompleted", true); await setPreference("hideAmounts", false);
    await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2000000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 5 });`
};

const cardTitle = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const s = getComputedStyle(el); return { card: el.hasAttribute("data-card-title"), tag: el.tagName, size: parseFloat(s.fontSize), weight: Number(s.fontWeight), text: el.textContent.trim() }; })()`;
const visible = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);

async function header(app, at, title, { back }) {
  await waitFor(() => app.evaluate(`[...document.querySelectorAll("h1")].some((h) => h.getClientRects().length > 0 && ${title}.test(h.textContent.trim()))`), `${at}: the title`);
  await sleep(300);
  const state = await app.evaluate(HEADER_STATE);
  assert.match(state.title, title, `${at}: the same words`);
  assert.equal(state.size, 30, `${at}: wide title size`);
  assert.equal(state.weight >= 600, true, `${at}: title weight (${state.weight})`);
  const how = checkHeader(state, at, { back });
  assert.equal(how, "centred", `${at}: a short title is centred`);
  assert.ok(state.bar.width >= (await app.evaluate(`innerWidth`)) * 0.5, `${at}: the header is wide, over the page`);
  return state;
}

test("batch 13 at 800 and 1280: Items and the item editor pane use the shared header and card title", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      const at = `${width}px Items`;
      await app.open("items", width, height);
      await app.click("^Items$");
      await header(app, at, /^Items$/, { back: false });
      // The count and the buttons are on the row under the header, 48px or taller, New item 240px at most.
      const row = await app.evaluate(`(() => { const top = document.querySelector("[data-items-top]"); const bar = top.querySelector("[data-header-bar]").getBoundingClientRect(); return [...top.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect(); return { name: b.getAttribute("aria-label") || b.textContent.trim(), h: r.height, w: r.width, under: r.top >= bar.bottom - 0.5 }; }); })()`);
      assert.ok(row.length >= 1, `${at}: buttons`);
      for (const b of row) assert.ok(b.under && b.h >= 48 && b.w <= 240, `${at}: ${b.name} under the header, 48px+, 240px at most (${JSON.stringify(b)})`);
      await app.click("^Bread");
      await waitFor(() => visible(app, "#item-pane-title"), `${at}: the pane`);
      const title = await app.evaluate(cardTitle("#item-pane-title"));
      assert.deepEqual({ card: title.card, tag: title.tag, size: title.size }, { card: true, tag: "H2", size: 18 }, `${at}: the pane title is a card title`);
      assert.equal(title.weight >= 600, true, `${at}: card title weight`);
      assert.equal(await app.evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `${at}: nothing overflows`);
    }
  });
});

test("batch 13 at 800 and 1280: Owed and Today’s transactions use the shared header", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("c2a", width, height);
      await app.steps(["^Owed$"]);
      await waitFor(() => visible(app, "[data-owed-top]"), `${width}px: Owed`);
      await header(app, `${width}px Owed`, /^Debtors$/, { back: false });
      // owed_redesign 1 (20 Dec 2026): Add debt moved from the row under the header into the summary card.
      const add = await app.evaluate(`(() => { const bar = document.querySelector("[data-owed-top] [data-header-bar]").getBoundingClientRect(); return [...document.querySelectorAll("[data-owed-summary] button")].map((b) => { const r = b.getBoundingClientRect(); return { h: r.height, w: r.width, under: r.top >= bar.bottom - 0.5 }; }); })()`);
      assert.ok(add.length === 1 && add[0].under && add[0].h >= 48 && add[0].w <= 240, `${width}px Owed: Add debt under the header, 48px+, 240px at most (${JSON.stringify(add)})`);
      assert.equal(await app.evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `${width}px Owed: nothing overflows`);

      await app.open("c2a", width, height);
      await app.toHome();
      await app.shows("^Collect|^Sell");
      await app.click("^Today’s transactions");
      await waitFor(() => visible(app, "[data-today-date]"), `${width}px: Today’s transactions`);
      await header(app, `${width}px Today’s transactions`, /ransactions/, { back: false });
      assert.equal(await app.evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `${width}px transactions: nothing overflows`);
    }
  });
});

test("batch 13 at 800 and 1280: Sell with items (wide) and the Settings panes", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("items", width, height);
      await app.sellByAmount();
      await app.steps(["Sell with items"]);
      await waitFor(() => visible(app, "[data-sell-items-wide]"), `${width}px: Sell with items`);
      // wide_v2 H: the Items and Amount choices are one Sell page, here the first page of the app: no Back.
      await header(app, `${width}px Sell with items`, /./, { back: false });
      const sale = await app.evaluate(cardTitle("#this-sale"));
      assert.deepEqual({ card: sale.card, tag: sale.tag, size: sale.size }, { card: true, tag: "H2", size: 18 }, `${width}px: This sale is a card title`);

      await app.open("settings", width, height);
      await app.click("^Settings$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-settings-row]").length === 5`), `${width}px: the five rows (82 is a pane, wide_v2 F)`);
      await app.click("^Shop");
      await waitFor(() => visible(app, "[data-settings-pane] [data-card-title]"), `${width}px: the Shop pane`);
      const pane = await app.evaluate(`(() => { const el = document.querySelector("[data-settings-pane] h2"); const s = getComputedStyle(el); return { card: el.hasAttribute("data-card-title"), size: parseFloat(s.fontSize), weight: Number(s.fontWeight) }; })()`);
      assert.deepEqual({ card: pane.card, size: pane.size }, { card: true, size: 18 }, `${width}px: the pane title is a card title`);
      assert.equal(pane.weight >= 600, true, `${width}px: pane title weight`);
      assert.equal(await app.evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `${width}px settings: nothing overflows`);
    }
  });
});
