import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, sellSeed } from "./helpers/sellBar.js";

// Wiring 15 SAME NEXT BAR AS ITEMS (27 Dec 2026), real Edge at 340, 360 and 393px: on the phone the bar of 15 is the
// bar of 20: 100px in every state, a 30px slot (here the 13px reason line) above a full-width 56px Next. Next does not
// move when an amount is typed or when the owner switches Items | Amount, with a sale too (wiring 20 SUMMARY BUTTON
// ABOVE NEXT).
const SEEDS = { shop: sellSeed(4) };
const skip = !browser && "no browser";
const SIZES = [[340, 667], [360, 740], [393, 852]];

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const bar = document.querySelector("[data-sell-bar]");
  const next = [...bar.querySelectorAll("button")].find((b) => /^Next/.test(b.textContent.trim()));
  const style = getComputedStyle(bar);
  const line = document.getElementById("sell-done-why");
  const tops = new Set();
  const walker = document.createTreeWalker(next, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) tops.add(Math.round(rect.top));
  }
  const keypad = document.querySelector("[data-amount-keypad]");
  return {
    bar: box(bar), inner: bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    next: box(next), text: next.textContent.trim(), disabled: next.disabled, describedBy: next.getAttribute("aria-describedby"),
    lines: tops.size, cut: next.scrollWidth > next.clientWidth + 0.5,
    line: line && { ...box(line), text: line.textContent, size: parseFloat(getComputedStyle(line).fontSize) },
    keypadTop: keypad ? keypad.getBoundingClientRect().top : null,
    scrollWidth: document.documentElement.scrollWidth, width: innerWidth
  };
})()`;

const near = (a, b) => Math.abs(a - b) <= 1;

async function measure(app, at) {
  await sleep(200);
  const m = await app.evaluate(MEASURE);
  assert.ok(near(m.bar.height, 100), `${at}: the bar is 100px (${m.bar.height})`);
  assert.ok(near(m.next.height, 56) && !m.cut, `${at}: Next is 56px and whole (${JSON.stringify(m.next)})`);
  assert.ok(m.scrollWidth <= m.width, `${at}: nothing scrolls sideways (${m.scrollWidth})`);
  return m;
}

const fullWidth = (m, at) => assert.ok(near(m.next.width, m.inner), `${at}: Next is as wide as the bar inside its padding (${m.next.width} of ${m.inner})`);

async function toItems(app) {
  await app.evaluate(`[...document.querySelectorAll('[role="radio"]')].find((b) => b.offsetParent && b.getAttribute("aria-label") !== "Sell by amount").click()`);
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "20 (items)");
}

async function type(app, keys) {
  for (const key of keys) {
    await app.evaluate(`[...document.querySelectorAll("[data-amount-keypad] button")].find((b) => b.textContent.trim() === "${key}").click()`);
    await sleep(60);
  }
}

test("15: the bar of 20, a full-width Next that does not move (340, 360, 393)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const report = [];
    const note = (at, state, m) => report.push(`${at} ${state}: bar ${m.bar.height}, Next width ${m.next.width.toFixed(1)}, top ${m.next.top.toFixed(1)}`);
    const same = (a, b, at) => assert.ok(near(a.next.top, b.next.top) && near(a.next.right, b.next.right), `${at}: Next did not move (${JSON.stringify(a.next)} / ${JSON.stringify(b.next)})`);

    for (const [width, height] of SIZES) {
      const at = `${width}px`;
      await app.open("shop", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "20 (items)");
      const itemsEmpty = await measure(app, `${at} Items, empty`);
      fullWidth(itemsEmpty, `${at} Items, empty`);
      note(at, "Items, empty", itemsEmpty);

      await app.sellByAmount();
      const empty = await measure(app, `${at} Amount, 0`);
      note(at, "Amount, 0", empty);
      fullWidth(empty, `${at} Amount, 0`);
      same(itemsEmpty, empty, `${at} Items to Amount, empty`);
      assert.ok(near(itemsEmpty.next.width, empty.next.width), `${at}: the same width on both tabs, empty`);
      assert.ok(empty.disabled, `${at}: Next is disabled at 0`);
      assert.equal(empty.describedBy, "sell-done-why", `${at}: the line is Next's description`);
      assert.equal(empty.line.text, "Type an amount first.");
      assert.equal(empty.line.size, 13, `${at}: the 13px helper line`);
      assert.ok(empty.line.bottom <= empty.next.top && empty.line.top >= empty.bar.top, `${at}: the line is above Next, in the bar (${JSON.stringify(empty.line)})`);

      await toItems(app);
      const back = await measure(app, `${at} Items again, empty`);
      same(empty, back, `${at} Amount to Items, empty`);
      assert.ok(near(empty.next.width, back.next.width), `${at}: the same width on both tabs, empty`);

      await app.sellByAmount();
      await type(app, "12345.67");
      const typed = await measure(app, `${at} Amount, typed`);
      note(at, "Amount, 12,345.67", typed);
      fullWidth(typed, `${at} Amount, typed`);
      same(empty, typed, `${at} typing an amount`);
      assert.ok(near(empty.next.width, typed.next.width), `${at}: Next keeps its width with an amount`);
      assert.ok(!typed.disabled && /^Next · (?<!GH)₵12,345\.67$/.test(typed.text), `${at}: Next · 12,345.67 (${typed.text})`);
      assert.equal(typed.lines, 1, `${at}: the label does not wrap`);
      assert.equal(typed.describedBy, null, `${at}: no description while Next is on`);
      assert.equal(typed.line.text, "", `${at}: the line is empty`);
      assert.ok(near(typed.line.height, empty.line.height), `${at}: the line keeps its height (${typed.line.height} / ${empty.line.height})`);
      assert.ok(near(typed.keypadTop, empty.keypadTop), `${at}: the keypad does not move`);

      // The typed amount is a line of the sale on 20.
      await toItems(app);
      const itemsTyped = await measure(app, `${at} Items, an amount typed`);
      note(at, "Items, an amount typed", itemsTyped);
      same(typed, itemsTyped, `${at} Amount to Items, typed`);
      fullWidth(itemsTyped, `${at} Items, an amount typed`);

      await app.open("shop", width, height);
      await app.toSell();
      await addItem(app, "Item 01");
      const itemsSelected = await measure(app, `${at} Items, 1 selected`);
      note(at, "Items, 1 selected", itemsSelected);
      await app.sellByAmount();
      const amountSelected = await measure(app, `${at} Amount, 1 selected`);
      note(at, "Amount, 1 selected", amountSelected);
      fullWidth(amountSelected, `${at} Amount, 1 selected`);
      same(itemsSelected, amountSelected, `${at} Items to Amount, selected`);
      fullWidth(itemsSelected, `${at} Items, 1 selected`);
      assert.ok(!amountSelected.disabled && amountSelected.line.text === "", `${at}: Next on, the line empty`);
    }
    console.log(report.join("\n"));
  });
});
