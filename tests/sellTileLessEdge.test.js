import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 20 NEXT BAR FULL WIDTH WHEN EMPTY, AND LESS ON THE TILE (27 Dec 2026) in real Edge at 340, 360 and 393: the
// empty bar is a full-width Next under its reason line, as high as the bar with a sale; the pill's tap area is 48px,
// lies under no name or price, and takes one off. SHOTS=<folder> keeps the pictures (selltile-*.png).
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SHOTS;
const TYRE = "Motorbike inner tube heavy duty 3.00-18";
const SUGAR = "Brown sugar from the mill, loose";
const SEEDS = {
  shop: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: ${JSON.stringify(TYRE)}, pricePesewas: 145000, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 40000 } });
  await createProduct({ name: ${JSON.stringify(SUGAR)}, pricePesewas: 1045, stock: { trackStock: true, unit: "kg", countedQuantityMilli: 90000 } });
  await createProduct({ name: "Water", pricePesewas: 200 });`
};
const WIDTHS = [[340, 667], [360, 740], [393, 852]];

const BAR = `(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const bar = document.querySelector("[data-sell-bar]");
  const next = bar.querySelector("button[data-look=main]");
  const why = next.getAttribute("aria-describedby") && document.getElementById(next.getAttribute("aria-describedby"));
  const style = getComputedStyle(bar);
  return { bar: box(bar), next: box(next), disabled: next.disabled, why: box(why), whyText: why?.textContent ?? "", whyPx: why ? parseFloat(getComputedStyle(why).fontSize) : 0,
    padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight), summary: box(bar.querySelector("[data-sale-summary]")), overflow: document.documentElement.scrollWidth - innerWidth };
})()`;

// One tile in the sale: its box, the pill as drawn, the pill's tap area, the name, the price, and what a finger hits.
const tileState = (name) => `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const tile = document.querySelector('[data-item-tile=${JSON.stringify(name)}]');
  const pill = document.querySelector('[data-tile-less=${JSON.stringify(name)}]');
  // The grid may not be drawn yet (the keypad is still closing): no badge at all, not a null one, so every waitFor keeps waiting.
  if (!tile) return { notDrawn: true };
  const badge = tile.querySelector("[data-count-badge]");
  if (!pill || !badge) return { pill: null, badge: badge?.textContent ?? null, tile: box(tile) };
  const strong = tile.querySelector("[data-tile-name]"), price = tile.querySelector("[data-tile-price]");
  const hits = (x, y) => document.elementFromPoint(x, y)?.closest("button");
  const t = box(tile), p = box(pill), b = box(badge), n = box(strong), c = box(price);
  // The name's own lines of text (not its box): how many of them a pill, drawn or tapped, lies over.
  const words = document.createRange(), texts = document.createTreeWalker(strong, NodeFilter.SHOW_TEXT), lineRects = [];
  for (let node = texts.nextNode(); node; node = texts.nextNode()) { words.selectNodeContents(node); lineRects.push(...[...words.getClientRects()].filter((r) => r.width > 0 && r.top < n.bottom - 1)); }
  const under = lineRects.filter((r) => [b, p].some((area) => r.right > area.left + 0.5 && r.left < area.right && r.top + r.height / 2 > area.top && r.top + r.height / 2 < area.bottom)).length;
  return { tile: t, pill: p, drawn: b, name: n, price: c, under, badge: badge.textContent, label: pill.getAttribute("aria-label"), icon: badge.querySelectorAll("svg").length,
    lines: new Set(lineRects.map((r) => Math.round(r.top))).size,
    // Words cut in two: a word of the name drawn on more than one line.
    split: (() => { const cut = []; const all = document.createTreeWalker(strong, NodeFilter.SHOW_TEXT);
      for (let node = all.nextNode(); node; node = all.nextNode()) for (const word of node.textContent.matchAll(/\\S+/g)) { words.setStart(node, word.index); words.setEnd(node, word.index + word[0].length);
        const tops = new Set([...words.getClientRects()].filter((r) => r.width > 0 && r.top < n.bottom - 1).map((r) => Math.round(r.top))); if (tops.size > 1) cut.push(word[0]); }
      return cut; })(),
    pillOnTop: [[b.left + 3, b.top + b.height / 2], [b.right - 3, b.top + b.height / 2], [p.left + p.width / 2, p.top + 3], [p.left + p.width / 2, p.bottom - 3]].every(([x, y]) => hits(x, y) === pill),
    priceIsTile: hits(c.right - 2, c.top + c.height / 2) === tile, bodyIsTile: hits(t.left + 20, t.bottom - 10) === tile };
})()`;

test("the empty bar and the tile's pill at 340, 360 and 393", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `selltile-${name}.png`), Buffer.from(data, "base64"));
    };
    // A real finger-like click at the middle of the pill as it is drawn.
    const tapPill = async (name) => {
      const { drawn } = await app.evaluate(tileState(name));
      const at = { x: drawn.left + drawn.width / 2, y: drawn.top + drawn.height / 2, button: "left", clickCount: 1 };
      await app.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
      await app.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
      await sleep(250);
    };
    const rows = [];
    for (const [width, height] of WIDTHS) {
      const at = (what) => `${width}x${height}: ${what}`;
      await app.open("shop", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 4`), at("the tiles"));
      await sleep(300);

      const empty = await app.evaluate(BAR);
      assert.ok(empty.disabled, at("Next is off"));
      assert.ok(Math.abs(empty.next.width - (empty.bar.width - empty.padding)) <= 1, at(`Next is the bar less its padding (${empty.next.width}, bar ${empty.bar.width}, padding ${empty.padding})`));
      assert.ok(Math.abs(empty.next.height - 56) < 0.5, at(`Next is 56px (${empty.next.height})`));
      assert.equal(empty.whyText, "Add an item to continue.", at("the button's description"));
      assert.equal(empty.whyPx, 13, at("a 13px helper"));
      assert.ok(empty.why.bottom <= empty.next.top + 0.5 && empty.why.top >= empty.bar.top - 0.5, at(`the helper is above Next, inside the bar (${JSON.stringify(empty)})`));
      assert.ok(empty.overflow <= 0, at("nothing overflows"));
      if (width === 360) await shot("empty-bar-360x740");

      await app.click("^Bread, ");
      await app.click("^Bread, ");
      await waitFor(async () => (await app.evaluate(tileState("Bread"))).badge === "×2", at("×2"));
      await sleep(250);
      const two = await app.evaluate(tileState("Bread"));
      const sale = await app.evaluate(BAR);
      assert.ok(Math.abs(sale.bar.height - empty.bar.height) <= 1, at(`the bar keeps its height (${empty.bar.height}, ${sale.bar.height})`));
      assert.ok(Math.abs(sale.next.top - empty.next.top) <= 1, at("Next does not move up or down"));
      assert.ok(sale.summary && sale.summary.bottom <= sale.next.top + 0.5 && Math.abs(sale.next.width - empty.next.width) <= 1, at("the summary is above a full-width Next"));
      assert.equal(sale.whyText, "1 item in this sale", at("the summary is Next's description"));
      assert.equal(two.label, "Less Bread");
      assert.equal(two.icon, 1, at("the minus is an SVG"));
      assert.ok(two.pill.height >= 48 && two.pill.width >= 48, at(`the tap area is 48px (${two.pill.width} x ${two.pill.height})`));
      assert.ok(two.pillOnTop, at("the whole pill is the pill's to tap"));
      assert.equal(two.under, 0, at("no word of the name under the pill"));
      assert.ok(two.pill.bottom <= two.price.top + 0.5 && two.priceIsTile, at(`the tap area ends above the price (${two.pill.bottom}, ${two.price.top})`));
      assert.ok(two.bodyIsTile, at("the rest of the tile is the tile"));
      if (width === 360) await shot("one-item-360x740");

      await tapPill("Bread");
      await waitFor(async () => (await app.evaluate(tileState("Bread"))).badge === "×1", at("×2 to ×1"));
      await tapPill("Bread");
      await waitFor(async () => (await app.evaluate(tileState("Bread"))).badge === null, at("×1 removes the line"));
      const gone = await app.evaluate(BAR);
      assert.ok(gone.disabled && Math.abs(gone.next.width - empty.next.width) <= 1 && Math.abs(gone.bar.height - empty.bar.height) <= 1, at("the empty bar is back"));
      rows.push(`${width}: empty bar ${empty.bar.height}, one-item bar ${sale.bar.height}, Next ${empty.next.width} empty and ${sale.next.width} with a sale, pill area ${two.pill.width} x ${two.pill.height}`);

      // Long names, a long price and a kg quantity: two columns, nothing under a pill, one height for a row.
      await app.click(`^${TYRE}, `);
      await app.click("^Brown sugar from the mill, loose, ");
      await app.shows("Delete last digit");
      for (const key of ["1", "2", "\\.", "5"]) await app.click(`^${key}$`);
      await app.click("^Add 12\\.5 kg$");
      await waitFor(async () => (await app.evaluate(tileState(SUGAR))).badge === "12.5 kg", at("12.5 kg"));
      await sleep(300);
      for (const name of [TYRE, SUGAR]) {
        const long = await app.evaluate(tileState(name));
        assert.equal(long.lines, 2, at(`${name}: the name wraps to two lines`));
        assert.equal(long.under, 0, at(`${name}: no word under the pill`));
        assert.deepEqual(long.split, [], at(`${name}: no word is cut in two`));
        assert.ok(long.price.right <= long.tile.right + 0.5 && long.priceIsTile && long.pill.bottom <= long.price.top + 0.5, at(`${name}: the price is clear of the pill (${JSON.stringify(long)})`));
        assert.ok(long.pill.height >= 48 && long.pill.width >= 48 && long.pill.right <= width && long.pillOnTop, at(`${name}: the tap area (${JSON.stringify(long.pill)})`));
      }
      const uneven = await app.evaluate(`(() => { const rows = new Map();
        for (const tile of document.querySelectorAll("[data-item-tile]")) { const r = tile.getBoundingClientRect(); const key = Math.round(r.top); rows.set(key, [...(rows.get(key) ?? []), Math.round(r.height)]); }
        return [...rows.values()].filter((heights) => new Set(heights).size > 1); })()`);
      assert.deepEqual(uneven, [], at("the tiles of a row are one height"));
      assert.ok((await app.evaluate(BAR)).overflow <= 0, at("nothing overflows with long names"));
      if (width === 340) await shot("long-name-340x667");
    }
    console.log(rows.join("\n"));
  });
});
