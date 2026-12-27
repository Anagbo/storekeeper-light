import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem } from "./helpers/sellBar.js";

// SLOW tier. Wiring 20 SUMMARY ABOVE NEXT (27 Dec 2026), real Edge at 340, 360 and 393px: the bar of 20 is 88px in
// every state, a 13px line above a full-width 56px Next. With lines the line is the sale summary and Next's
// description; Next keeps its label with the total on one line, and never moves, here or on the Amount tab.
const skip = !browser && "no browser";
const SIZES = [[340, 667], [360, 740], [393, 852]];

// Item 01.. at these prices, in pesewas.
const seed = (...prices) => `await setPreference("posSetupCompleted", true);
  const prices = ${JSON.stringify(prices)};
  for (let n = 0; n < prices.length; n += 1) await createProduct({ name: "Item 0" + (n + 1), pricePesewas: prices[n] });`;
const SEEDS = { small: seed(500, 500, 500), big: seed(123456789), bigThree: seed(123455789, 500, 500) };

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
    overflow: document.documentElement.scrollWidth - innerWidth
  };
})()`;

const near = (a, b) => Math.abs(a - b) <= 1;

async function measure(app, at) {
  await sleep(200);
  const m = await app.evaluate(MEASURE);
  assert.ok(near(m.bar.height, 88), `${at}: the bar is 88px (${m.bar.height})`);
  assert.ok(near(m.next.height, 56) && near(m.next.width, m.inner), `${at}: Next is 56px and as wide as the bar inside its padding (${m.next.width} of ${m.inner})`);
  assert.ok(m.nextLines === 1 && !m.nextCut, `${at}: the label is whole, on one line (${m.label})`);
  assert.ok(m.overflow <= 0, `${at}: nothing scrolls sideways (${m.overflow})`);
  return m;
}

test("20: the summary above a full-width Next that does not move (340, 360, 393)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const report = [];
    const note = (at, state, m) => report.push(`${at} ${state}: bar ${m.bar.height}, Next width ${m.next.width.toFixed(1)}, top ${m.next.top.toFixed(1)}, summary width ${m.summaries ? m.line.width.toFixed(1) : "none"}`);
    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      await app.open("small", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "20 (items)");
      const empty = await measure(app, `${at} empty`);
      note(at, "empty", empty);
      assert.equal(empty.summaries, 0, `${at}: no summary with nothing in the sale`);
      assert.equal(empty.line.text, "Add an item to continue.");

      for (const { state, shop, add, total, words } of STATES) {
        const where = `${at} ${state}`;
        await app.open(shop, width, height);
        await app.toSell();
        for (const name of add) await addItem(app, name);
        const m = await measure(app, where);
        note(at, state, m);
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
    }
    console.log(report.join("\n"));
  });
});
