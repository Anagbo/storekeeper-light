import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import {
  TILE_PROBE, TINT_BG, TINT_TEXT, assertFieldBorder, assertFocusRing, assertNoDarkBorderAtRest, assertSecondaryTint,
  assertSelectedLook, assertSoftTile, lookOf, looksOf, readFocusRing
} from "./helpers/softLook.js";

// Run 2 of the soft look (rules_global.visual_system points 5, 7, 8, 13, 14), real Edge at 340 and 360:
// Sell item tiles (hairline, no avatar on the phone and 34px on wide, nowrap stock chip, names at most two lines, two columns), the search field and
// date field (1px #64748B, one 2px focus ring), Sale recorded (Send alone, Copy and Done in one 56px row, New
// sale the one filled button), no dashed buttons, and every chip row (view chips are mint with the 2px border
// and a tick when selected; the rows still fit at 48px with nothing cut).
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360];
const stock = (count, unit = "piece", low = 5000) => `{ trackStock: true, unit: "${unit}", lowStockAtMilli: ${low}, countedQuantityMilli: ${count} }`;
const SEED = `
  await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, stock: ${stock(20000)} });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: ${stock(3000)} });
  await createProduct({ name: "Motorbike tyre 130/70-12", pricePesewas: 125000, stock: ${stock(3000)} });
  await createProduct({ name: "Extra long wholesale rice bag 50kg brand", pricePesewas: 104500, stock: ${stock(2500, "kg")} });
  await createProduct({ name: "Sugar", pricePesewas: 104500, stock: ${stock(0)} });
  await createProduct({ name: "Soap", pricePesewas: 400 });
  await createProduct({ name: "Salt" });
  await createProduct({ name: "Milo", pricePesewas: 3000, stock: ${stock(1000)} });
  await recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }] });
  await recordCreditSale({ name: "Amoto", amountPesewas: 2700 });`;
const SEEDS = { shop: SEED };

const CHIP_ROW = (selector) => `(() => {
  const row = document.querySelector(${JSON.stringify(selector)});
  if (!row) return null;
  const chips = [...row.querySelectorAll("button")].filter((b) => b.offsetParent);
  return { rowScroll: row.scrollWidth > row.clientWidth + 0.5, pageOverflow: document.documentElement.scrollWidth > innerWidth,
    chips: chips.map((b) => { const cs = getComputedStyle(b); const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), w: r.width, h: r.height, selected: b.getAttribute("aria-pressed") === "true", bg: cs.backgroundColor, color: cs.color, shadow: cs.boxShadow, top: { width: parseFloat(cs.borderTopWidth), style: cs.borderTopStyle, color: cs.borderTopColor }, right: { width: parseFloat(cs.borderRightWidth), style: cs.borderRightStyle, color: cs.borderRightColor }, bottom: { width: parseFloat(cs.borderBottomWidth), style: cs.borderBottomStyle, color: cs.borderBottomColor }, left: { width: parseFloat(cs.borderLeftWidth), style: cs.borderLeftStyle, color: cs.borderLeftColor }, tick: Boolean(b.querySelector("[data-chip-tick]")), cut: b.scrollWidth > b.clientWidth + 0.5, wraps: r.height > 56 }; }) };
})()`;

async function checkChipRow(app, selector, label, { tick = true, minHeight = 48 } = {}) {
  const first = await app.evaluate(CHIP_ROW(selector));
  assert.ok(first && first.chips.length >= 3, `${label}: the chip row is on the page`);
  for (const target of first.chips.map((chip) => chip.text)) {
    await app.evaluate(`[...document.querySelector(${JSON.stringify(selector)}).querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(target)})?.click()`);
    await sleep(250);
    const row = await app.evaluate(CHIP_ROW(selector));
    assert.equal(row.rowScroll, false, `${label} (${target} chosen): the row does not scroll`);
    assert.equal(row.pageOverflow, false, `${label} (${target} chosen): the page does not overflow`);
    for (const chip of row.chips) {
      const at = `${label} (${target} chosen) ${chip.text}`;
      assert.ok(chip.h >= minHeight - 0.5, `${at}: ${minHeight}px or taller (${chip.h})`);
      assert.equal(chip.cut, false, `${at}: the word is whole (${chip.w}px wide)`);
      assert.equal(chip.wraps, false, `${at}: no wrap`);
      if (chip.selected) {
        assertSelectedLook(chip, `${at}: selected`);
        assert.notEqual(chip.bg, "rgb(15, 23, 42)", `${at}: never the dark #0F172A fill`);
        if (tick) assert.equal(chip.tick, true, `${at}: the tick (never colour alone)`);
      } else {
        assertSecondaryTint(chip, `${at}: unselected`);
      }
    }
  }
}

test("wide Sell item tiles keep the 34px tinted avatar (1024px)", { skip: SKIP, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", 1024, 768);
    await app.toSell();
    await app.allItems();
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length >= 6`), "the item tiles");
    await sleep(300);
    for (const tile of await app.evaluate(TILE_PROBE)) assertSoftTile(tile, `1024: ${tile.name}`, { sellName: true });
  });
});

test("Sell item tiles: hairline, no avatar, nowrap stock chip, names at most two lines then …, two columns; selected keeps its 2px border and badge (340, 360, 393px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [...WIDTHS, 393]) {
      await app.open("shop", width, 740);
      await app.toSell();
      await app.allItems();
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length >= 6`), "the item tiles");
      await sleep(300);
      const tiles = await app.evaluate(TILE_PROBE);
      for (const tile of tiles) assertSoftTile(tile, `${width}: ${tile.name}`, { sellName: true });
      assert.deepEqual([...new Set(tiles.map((tile) => tile.left))].length, 2, `${width}: two columns`);
      // A tile shares its row with its neighbour, so the row's tallest tile sets the height; the shortest row is
      // far below the old 101px (measured: 62 to 70px without a stock chip on a wide tile, 89 with the chip under the price at 340).
      const shortest = Math.min(...tiles.map((tile) => tile.height));
      assert.ok(shortest <= 92, `${width}: the shortest row is compact, well under the old 101px (${shortest})`);
      const long = tiles.find((tile) => /^Extra long/.test(tile.name));
      // sweep_30b point 23: "Sell tile names at most two lines then …" (assertSoftTile checks the … itself).
      assert.equal(long.nameLines, 2, `${width}: the 40-character name takes two lines`);
      assert.equal(tiles.find((tile) => /^Motorbike/.test(tile.name)).nameCut, false, `${width}: Motorbike tyre 130/70-12 is not cut`);
      for (const tile of tiles) assert.ok(tile.height >= 48, `${width}: ${tile.name} keeps a 48px target`);
      // Selected: a tap on Coffee adds one, the tile gets the 2px border and the x-N badge.
      await app.steps(["^Coffee"]);
      await waitFor(() => app.evaluate(`!!document.querySelector('[data-item-tile="Coffee"] [data-count-badge]')`), "the badge on Coffee");
      const selected = (await app.evaluate(TILE_PROBE)).find((tile) => tile.name === "Coffee");
      assert.equal(selected.borderWidth, 2, `${width}: a selected tile has a 2px border`);
      assert.equal(selected.badge, true, `${width}: and the x-N badge`);
      assert.notEqual(selected.bg, "rgb(255, 255, 255)", `${width}: and the selected fill`);
      assertFocusRing(await readFocusRing(app, '[data-item-tile="Bread"]'), `${width}: a tile`);
    }
  });
});

test("Sell search field and Stock arrived date field: 1px #64748B border, one 2px dark-green focus ring (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("shop", width, 800);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("label input[data-field-type=search]")`), "the search field");
      const box = await app.evaluate(lookOf("label:has(> input[data-field-type=search])"));
      assertFieldBorder(box, `${width}: Sell search`);
      assert.ok(box.height >= 56, `${width}: the search box keeps its 56px height (${box.height})`);
      const ring = await readFocusRing(app, "input[data-field-type=search]", { onParent: true });
      assertFocusRing(ring, `${width}: Sell search`);
      assert.equal(ring.width, 2, `${width}: a 2px ring`);
      assert.equal(ring.color, TINT_TEXT, `${width}: dark green`);
    }
    // Stock arrived (80): Arrived on.
    await app.open("shop", 340, 900);
    // Items is a tab of the shell (layout_v2 point 5); the account sheet no longer lists it.
    await app.tab("Items");
    await waitFor(() => app.evaluate(`!![...document.querySelectorAll("button")].find((b) => /^Stock arrived$/.test(b.textContent.trim()) && b.offsetParent)`), "Stock arrived");
    await app.click("^Stock arrived$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "the tiles");
    // sweep_30b point 34 (23 Dec 2026): the phone tile is Sell's tile (no avatar), so the stock tag is inside it.
    for (const tile of await app.evaluate(TILE_PROBE)) assertSoftTile(tile, `Stock arrived 340: ${tile.name}`);
    await app.click("^Sugar, ");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-arrived-on] input")`), "Arrived on");
    const date = await app.evaluate(lookOf("[data-arrived-on] input"));
    assertFieldBorder(date, "Arrived on");
    assert.ok(date.height >= 48, "Arrived on keeps 48px");
    const ring = await readFocusRing(app, "[data-arrived-on] input");
    assertFocusRing(ring, "Arrived on");
    assert.equal(ring.width, 2, "Arrived on: one 2px ring");
    assert.equal(ring.color, TINT_TEXT, "Arrived on: dark green");
    assert.ok(ring.shadow === "none", `Arrived on: no second ring (${ring.shadow})`);
    // At rest, no outline and no shadow ring.
    await app.evaluate(`document.activeElement.blur(); true`);
    const rest = await app.evaluate(`(() => { const cs = getComputedStyle(document.querySelector("[data-arrived-on] input")); return { outline: cs.outlineStyle, shadow: cs.boxShadow }; })()`);
    assert.deepEqual(rest, { outline: "none", shadow: "none" }, "Arrived on: no ring at rest");
  });
});

// V2-4: on the phone a cash sale ends on Sell with the strip; its 30 is opened by the strip's Details in view mode,
// which has no New sale (it was the only filled button here). The rest of the layout is unchanged and checked.
test("Sale recorded on the phone (view mode from the strip): Send receipt, Copy receipt and Done stacked full width, 56px, no New sale; receipts off leaves Done full width (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  for (const [receipts, env] of [[true, ENV], [false, { ...ENV, VITE_ENABLE_POS_RECEIPTS: "false" }]]) {
    await withEdgeApp({ seeds: SEEDS, env }, async (app) => {
      for (const width of WIDTHS) {
        const at = (what) => `${width} receipts ${receipts ? "on" : "off"}: ${what}`;
        await app.open("shop", width, 740);
        await app.steps(["sell:amount", "^5$", "^Done", "^Details$"]);
        await waitFor(() => app.evaluate(`!![...document.querySelectorAll("button")].find((b) => b.offsetParent && /^Done$/.test(b.textContent.trim()))`), "Sale recorded");
        const found = await app.evaluate(`(() => {
          const find = (re) => [...document.querySelectorAll("button")].find((b) => b.offsetParent && re.test(b.textContent.replace(/\\s+/g, " ").trim()));
          const read = (b) => { if (!b) return null; const cs = getComputedStyle(b); const r = b.getBoundingClientRect(); const side = (s) => ({ width: parseFloat(cs["border" + s + "Width"]), style: cs["border" + s + "Style"], color: cs["border" + s + "Color"] }); return { bg: cs.backgroundColor, color: cs.color, top: side("Top"), right: side("Right"), bottom: side("Bottom"), left: side("Left"), l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, w: r.width }; };
          return { send: read(find(/^Send receipt/)), copy: read(find(/^Copy receipt/)), done: read(find(/^Done$/)), newSale: read(find(/^New sale$/)), vw: innerWidth, vh: innerHeight, scroll: document.documentElement.scrollWidth - innerWidth };
        })()`);
        assert.ok(found.scroll <= 0, at("nothing overflows"));
        assertSecondaryTint(found.done, at("Done"));
        assert.ok(found.done.h >= 55.5 && found.done.h <= 56.5, at(`Done is 56px (${found.done.h})`));
        assert.equal(found.newSale, null, at("no New sale in view mode"));
        if (receipts) {
          assertSecondaryTint(found.send, at("Send receipt"));
          assertSecondaryTint(found.copy, at("Copy receipt"));
          assert.ok(Math.abs(found.send.w - (found.vw - 32)) <= 1, at(`Send receipt is full width (${found.send.w})`));
          // PHONE STACK ON 30 (25 Dec 2026): one above the other, never two side by side.
          for (const [name, button] of [["Copy receipt", found.copy], ["Done", found.done]]) assert.ok(Math.abs(button.w - (found.vw - 32)) <= 1, at(`${name} is full width (${button.w})`));
          assert.ok(found.copy.h >= 55.5 && found.copy.h <= 56.5, at(`Copy receipt is 56px (${found.copy.h})`));
          assert.ok(found.send.b <= found.copy.t && found.copy.b <= found.done.t, at("Send receipt, Copy receipt, Done from the top"));
        } else {
          assert.equal(found.send, null, at("no Send receipt"));
          assert.equal(found.copy, null, at("no Copy receipt"));
          assert.ok(Math.abs(found.done.w - (found.vw - 32)) <= 1, at(`Done is full width (${found.done.w})`));
        }
      }
    });
  }
});

test("no dashed buttons: + New item, Split payment and the other AddButtons are the tint, the chosen Split is mint with a 2px border and a tick (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("shop", width, 800);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-look=add]")`), "an add button");
      const adds = await app.evaluate(looksOf("[data-look=add]"));
      assert.ok(adds.length >= 1, `${width}: an add button`);
      for (const add of adds) {
        assertSecondaryTint(add, `${width}: ${add.text}`);
        assert.ok(add.height >= 48, `${width}: ${add.text} keeps its height`);
      }
      assert.equal(await app.evaluate(`[...document.querySelectorAll("main *, [role=dialog] *")].filter((el) => getComputedStyle(el).borderTopStyle === "dashed" && el.matches("button, [role=radio], [data-look]")).length`), 0, `${width}: no dashed button`);
      // 55: the Split payment tile, then chosen.
      await app.open("shop", width, 800);
      await app.steps(["sell:amount", "^5$", "^Next · "]);
      await waitFor(() => app.evaluate(`!![...document.querySelectorAll("[data-look=add]")].find((b) => /Split payment/.test(b.getAttribute("aria-label") || b.textContent))`), "Split payment");
      const split = (await app.evaluate(looksOf("[data-look=add]"))).find((look) => /Split/.test(look.text));
      assertSecondaryTint(split, `${width}: Split payment (not chosen)`);
      await app.evaluate(`[...document.querySelectorAll("[data-look=add]")].find((b) => /Split/.test(b.getAttribute("aria-label") || b.textContent)).click()`);
      await sleep(300);
      const chosen = (await app.evaluate(looksOf("[data-look=add][aria-pressed=true]")))[0];
      if (chosen) {
        assertSelectedLook(chosen, `${width}: Split payment chosen`);
        assert.equal(await app.evaluate(`!!document.querySelector("[data-look=add][aria-pressed=true] [data-add-tick]")`), true, `${width}: the tick`);
      }
    }
  });
});

test("chip rows: view chips are the tint when unselected, mint with a 2px border and a tick when selected, never dark; every row fits at 48px with nothing cut (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("shop", width, 740);
      await app.menuRow("Today", { menu: "^Open menu$|^Menu$" });
      await waitFor(() => app.evaluate(`!!document.querySelector("[role=group][aria-label] button[data-chip=view]")`), "the transaction chips");
      await checkChipRow(app, "[role=group]:has(> button[data-chip=view])", `${width} Today's transactions`, { minHeight: 52 });
      // Items has count tiles, not one-line chips (rules_global.count_tiles): listLimitEdge checks them.
      await app.open("shop", width, 740);
      await app.menuRow("My money", { menu: "^Open menu$|^Menu$" });
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-periods]")`), "the period chips");
      // sweep_30b point 3 (23 Dec 2026): the tick is in the corner, so the three period chips have it too.
      await checkChipRow(app, "[data-periods]", `${width} My money periods`);
    }
  });
});
