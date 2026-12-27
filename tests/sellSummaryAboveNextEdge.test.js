import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, sellSeed } from "./helpers/sellBar.js";

// SLOW tier. Wiring 20 SUMMARY BUTTON ABOVE NEXT (27 Dec 2026), real Edge at 340, 360 and 393px: the bar of 20 is
// 100px in every state, a 30px slot above a full-width 56px Next. With no lines the slot is the 13px reason line; with
// lines it is the summary button, Next's description, in the look of a selected tile, with a 48px tap area that
// reaches at most 9px above the bar. Next keeps its label with the total on one line, and never moves, here or on the
// Amount tab.
const skip = !browser && "no browser";
const SIZES = [[340, 667], [360, 740], [393, 852]];

// Item 01.. at these prices, in pesewas.
const seed = (...prices) => `await setPreference("posSetupCompleted", true);
  const prices = ${JSON.stringify(prices)};
  for (let n = 0; n < prices.length; n += 1) await createProduct({ name: "Item 0" + (n + 1), pricePesewas: prices[n] });`;
const SEEDS = { small: seed(500, 500, 500), big: seed(123456789), bigThree: seed(123455789, 500, 500), many: sellSeed(30) };

const STATES = [
  { state: "1 line", shop: "small", add: ["Item 01"], total: "5.00", words: "1 item in this sale" },
  { state: "3 lines", shop: "small", add: ["Item 01", "Item 02", "Item 03"], total: "15.00", words: "3 items in this sale" },
  { state: "big total, 1 line", shop: "big", add: ["Item 01"], total: "1,234,567.89", words: "1 item in this sale" },
  { state: "big total, 3 lines", shop: "bigThree", add: ["Item 01", "Item 02", "Item 03"], total: "1,234,567.89", words: "3 items in this sale" }
];

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const textLines = (el) => { const tops = new Set(), walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) { const range = document.createRange(); range.selectNodeContents(node); for (const rect of range.getClientRects()) tops.add(Math.round(rect.top)); }
    return tops.size; };
  const bar = document.querySelector("[data-sell-bar]");
  const next = bar.querySelector("button[data-look=main]");
  const style = getComputedStyle(bar);
  const id = next.getAttribute("aria-describedby");
  const line = id && document.getElementById(id);
  return {
    bar: box(bar), inner: bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    next: box(next), label: next.textContent.trim(), nextLines: textLines(next), nextCut: next.scrollWidth > next.clientWidth + 0.5,
    line: line && { ...box(line), text: line.textContent, lines: textLines(line), inBar: bar.contains(line), size: parseFloat(getComputedStyle(line).fontSize), cut: line.scrollWidth > line.clientWidth + 0.5 },
    summaries: bar.querySelectorAll("[data-sale-summary]").length,
    slot: box(bar.querySelector("[data-sell-bar-line]")),
    overflow: document.documentElement.scrollWidth - innerWidth
  };
})()`;

// The summary button as drawn, a selected tile's colours, and where a finger hits the button: probed every half pixel
// up from Next, down the middle and near both ends.
const SUMMARY = `(() => {
  const bar = document.querySelector("[data-sell-bar]");
  const row = bar.querySelector("[data-sale-summary]");
  const next = bar.querySelector("button[data-look=main]");
  const tile = document.querySelector('[data-item-tile="Item 01"]');
  const s = getComputedStyle(row), t = getComputedStyle(tile), r = row.getBoundingClientRect();
  const end = next.getBoundingClientRect().top, top = bar.getBoundingClientRect().top;
  const reach = (x) => { const hits = []; for (let y = end + 4; y > end - 70; y -= 0.5) { if (row.contains(document.elementFromPoint(x, y))) hits.push(y); }
    return { first: Math.min(...hits), last: Math.max(...hits), height: hits.length / 2, above: top - Math.min(...hits), intoNext: Math.max(...hits) - end }; };
  return {
    name: row.getAttribute("aria-label"), width: r.width, height: r.height, weight: s.fontWeight, nextWeight: getComputedStyle(next).fontWeight,
    fill: s.backgroundColor, border: s.borderTopColor, borderWidth: s.borderTopWidth, color: s.color, chevrons: row.querySelectorAll("svg").length,
    tileFill: t.backgroundColor, tileBorder: t.borderTopColor, tileBorderWidth: t.borderTopWidth,
    taps: [reach(r.left + r.width / 2), reach(r.left + 16), reach(r.right - 16)]
  };
})()`;

// A canvas turns any CSS colour (the tokens are oklch) into red, green and blue, for the contrast.
const contrast = (app, a, b) => app.evaluate(`(() => {
  const paint = document.createElement("canvas").getContext("2d");
  const lum = (colour) => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = colour; paint.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [light, dark] = [lum(${JSON.stringify(a)}), lum(${JSON.stringify(b)})].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
})()`);

const near = (a, b) => Math.abs(a - b) <= 1;

async function typeAmount(app, keys) {
  for (const key of keys) {
    await app.evaluate(`[...document.querySelectorAll("[data-amount-keypad] button")].find((b) => b.textContent.trim() === "${key}").click()`);
    await sleep(60);
  }
}

// The page's own scroller (the bar sticks to its foot).
const SCROLLER = `(() => { let el = document.querySelector("[data-sell-bar]").parentElement;
  while (el && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
  return el ?? document.scrollingElement; })()`;

async function measure(app, at) {
  await sleep(200);
  const m = await app.evaluate(MEASURE);
  assert.ok(near(m.bar.height, 100), `${at}: the bar is 100px (${m.bar.height})`);
  assert.ok(near(m.slot.height, 30) && m.slot.bottom <= m.next.top && m.slot.top >= m.bar.top, `${at}: a 30px slot above Next (${JSON.stringify(m.slot)})`);
  assert.ok(near(m.next.height, 56) && near(m.next.width, m.inner), `${at}: Next is 56px and as wide as the bar inside its padding (${m.next.width} of ${m.inner})`);
  assert.ok(m.nextLines === 1 && !m.nextCut, `${at}: the label is whole, on one line (${m.label})`);
  assert.ok(m.overflow <= 0, `${at}: nothing scrolls sideways (${m.overflow})`);
  return m;
}

test("20: the summary button above a full-width Next that does not move (340, 360, 393)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const report = [];
    const note = (at, state, m, button) => report.push(`${at} ${state}: bar ${m.bar.height}, slot ${m.slot.height}, summary ${button ? `${button.width.toFixed(1)} x ${button.height}` : "none"}, Next width ${m.next.width.toFixed(1)}, top ${m.next.top.toFixed(1)}`);
    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      await app.open("small", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "20 (items)");
      const empty = await measure(app, `${at} empty`);
      note(at, "empty", empty);
      assert.equal(empty.summaries, 0, `${at}: no summary with nothing in the sale`);
      assert.equal(empty.line.text, "Add an item to continue.");
      assert.equal(empty.line.size, 13, `${at}: the reason as plain 13px text`);
      await app.sellByAmount();
      const zero = await measure(app, `${at} Amount, empty`);
      note(at, "Amount, empty", zero);
      assert.ok(near(zero.next.top, empty.next.top), `${at}: Next does not move on the Amount tab, empty`);
      await typeAmount(app, "12.5");
      const typed = await measure(app, `${at} Amount, with an amount`);
      note(at, "Amount, with an amount", typed);
      assert.ok(near(typed.next.top, empty.next.top), `${at}: nor with an amount typed`);

      for (const { state, shop, add, total, words } of STATES) {
        const where = `${at} ${state}`;
        await app.open(shop, width, height);
        await app.toSell();
        for (const name of add) await addItem(app, name);
        const m = await measure(app, where);
        const button = await app.evaluate(SUMMARY);
        note(at, state, m, button);
        assert.equal(button.name, "Show this sale");
        assert.ok(near(button.height, 30) && near(button.width, m.inner), `${where}: a 30px button as wide as the bar inside its padding (${button.width} x ${button.height}, ${m.inner})`);
        assert.deepEqual([button.fill, button.border, button.borderWidth], [button.tileFill, button.tileBorder, button.tileBorderWidth], `${where}: the fill and border of a selected tile`);
        assert.equal(button.borderWidth, "2px");
        assert.equal(button.color, button.tileBorder, `${where}: text in the tile's dark green`);
        assert.equal(button.chevrons, 1, `${where}: the chevron`);
        assert.equal(button.weight, button.nextWeight, `${where}: the weight of Next's label`);
        const readable = await contrast(app, button.color, button.fill);
        assert.ok(readable >= 4.5, `${where}: contrast ${readable.toFixed(2)}`);
        for (const tap of button.taps) assert.ok(tap.height >= 47.5 && tap.above > 0 && tap.above <= 9 && tap.intoNext <= 0.01, `${where}: a 48px tap area, at most 9px above the bar and never into Next (${JSON.stringify(tap)})`);
        if (state === "1 line") report.push(`${at} colours: fill ${button.fill}, border ${button.borderWidth} ${button.border}, text ${button.color}, contrast ${readable.toFixed(2)}, weight ${button.weight}; tap ${button.taps[0].height}px, ${button.taps[0].above}px above the bar`);
        assert.equal(m.label.replace(/^Next · (GH)?₵/, ""), total, `${where}: Next keeps the total`);
        assert.ok(near(m.next.top, empty.next.top), `${where}: Next where the empty bar has it (${m.next.top} / ${empty.next.top})`);
        assert.equal(m.summaries, 1, `${where}: the summary`);
        assert.equal(m.line.text, words, `${where}: the summary is Next's description`);
        assert.ok(m.line.lines === 1 && !m.line.cut && m.line.size === 13, `${where}: one 13px line (${JSON.stringify(m.line)})`);
        assert.ok(m.line.inBar && m.line.bottom <= m.next.top && m.line.top >= m.bar.top, `${where}: above Next, inside the bar`);
        await app.sellByAmount();
        const amount = await measure(app, `${where}, Amount`);
        assert.ok(near(amount.next.top, m.next.top) && near(amount.next.width, m.next.width), `${where}: Next does not move on the Amount tab (${JSON.stringify(amount.next)})`);
      }

      // A long list: a tile whose foot is just above the bar still adds its item, and every tile scrolls clear of it.
      await app.open("many", width, height);
      await app.toSell();
      await addItem(app, "Item 01");
      await app.click("^Show more$");
      await waitFor(() => app.evaluate(`!!document.querySelector('[data-item-tile="Item 30"]')`), `${at}: the whole list`);
      await sleep(300);
      const place = await app.evaluate(`(() => {
        const tile = document.querySelector('[data-item-tile="Item 15"]'), bar = document.querySelector("[data-sell-bar]");
        ${SCROLLER}.scrollTop += tile.getBoundingClientRect().bottom - (bar.getBoundingClientRect().top - 1);
        const r = tile.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, gap: bar.getBoundingClientRect().top - r.bottom };
      })()`);
      assert.ok(place.gap >= 0 && place.gap <= 2, `${at}: the tile ends just above the bar (${place.gap})`);
      for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x: place.x, y: place.y, button: "left", clickCount: 1 });
      await waitFor(() => app.evaluate(`!!document.querySelector('[data-item-tile="Item 15"] [data-count-badge]')`), `${at}: the tap on the tile adds it`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-sale-sheet]")`), false, `${at}: the sheet stays shut`);
      const end = await app.evaluate(`(() => {
        const scroller = ${SCROLLER};
        scroller.scrollTop = scroller.scrollHeight;
        const tile = [...document.querySelectorAll("[data-item-tile]")].reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a)), r = tile.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 1);
        return { name: tile.getAttribute("data-item-tile"), gap: document.querySelector("[data-sell-bar]").getBoundingClientRect().top - r.bottom, hit: tile.contains(hit) };
      })()`);
      assert.ok(end.gap >= 9 && end.hit, `${at}: the last tile scrolls clear of the bar and its tap area (${JSON.stringify(end)})`);
      report.push(`${at} lowest tile (${end.name}): ${end.gap.toFixed(1)}px above the bar at the end of the list`);
    }
    console.log(report.join("\n"));
  });
});
