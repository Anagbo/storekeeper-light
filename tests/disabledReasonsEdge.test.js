import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.disabled_control_reason (ITEM 46), real Edge at 340 and 393 (height 640): on 20 Sell with an
// empty sale and on 16 Split payment with money left, the reason sits under the disabled main button, in
// its column, inside the pinned row, in view, nothing overflows, targets are 48px or more.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const MEASURE = `(() => {
  const row = document.querySelector("[data-pos-bottom-row]");
  const main = row && row.querySelector("button[data-look='main']");
  const back = row && [...row.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Back");
  const reason = row && row.querySelector("[data-bottom-reason] p, [data-bottom-reason]");
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  return {
    row: row && box(row), main: main && box(main), back: back && box(back), reason: reason && box(reason),
    text: reason ? reason.textContent.trim() : null,
    describedBy: main ? main.getAttribute("aria-describedby") : null,
    targetIds: reason ? [...reason.querySelectorAll("[id]")].map((e) => e.id).concat(reason.id) : [],
    mainDisabled: main ? main.disabled : null, height: innerHeight,
    noSideScroll: document.documentElement.scrollWidth <= innerWidth
  };
})()`;

const SCREENS = [
  { name: "16 Split payment, money left", steps: ["sell:amount", "^8$", "^0$", "^Split$", "^Edit Cash amount$", "type:30", "^Save$"], words: "Complete the split payment first." }
];

// V2-2 (layout_v2 point 7): on the Sell tab root 20 the bar is one row (no Back), so the reason line sits LEFT of the
// disabled Next inside the 72px bar instead of under it (the rule allows it in the bar or as the summary's second line).
const BAR = `(() => {
  const bar = document.querySelector("[data-sell-bar]");
  const main = bar && bar.querySelector("button[data-look='main']");
  const id = main && main.getAttribute("aria-describedby");
  const reason = id && document.getElementById(id);
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  return { bar: bar && box(bar), main: main && box(main), reason: reason && box(reason), inBar: Boolean(reason && bar.contains(reason)), text: reason ? reason.textContent.trim() : null,
    mainDisabled: main ? main.disabled : null, height: innerHeight, noSideScroll: document.documentElement.scrollWidth <= innerWidth };
})()`;

test("20 Sell with items, empty sale: the reason sits in the bar, left of the disabled Next, at 340 and 393", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 393]) {
      await app.open("base", width, 640);
      await app.steps(["sell:amount", "Sell with items"]);
      const m = await waitFor(async () => { const r = await app.evaluate(BAR); return r.text === "Add an item to continue." && r; }, `20 at ${width}: the reason line`);
      const at = `20 at ${width}`;
      assert.ok(m.mainDisabled && m.inBar, `${at}: Next disabled, its reason in the bar`);
      assert.ok(m.reason.right <= m.main.left + 0.5, `${at}: left of Next`);
      assert.ok(m.reason.top >= m.bar.top - 0.5 && m.reason.bottom <= m.bar.bottom + 0.5 && m.bar.height <= 72.5, `${at}: inside the 72px bar (${JSON.stringify(m)})`);
      assert.ok(m.bar.bottom <= m.height + 0.5 && m.main.height >= 48, `${at}: in view, 48px target`);
      assert.ok(m.noSideScroll, `${at}: no sideways scroll`);
    }
  });
});

test("disabled reasons sit under the main button at 340 and 393 (16)", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      for (const width of [340, 393]) {
        await app.open("base", width, 640);
        await app.steps(screen.steps);
        const m = await waitFor(async () => { const r = await app.evaluate(MEASURE); return r.text === screen.words && r; }, `${screen.name} at ${width}: the reason line`);
        await sleep(300);
        const at = `${screen.name} at ${width}`;
        assert.ok(m.mainDisabled, `${at}: the main button is disabled`);
        assert.ok(m.reason.top >= m.main.bottom - 0.5, `${at}: under the main button`);
        assert.ok(m.reason.left >= m.main.left - 0.5 && m.reason.right <= m.main.right + 0.5, `${at}: inside the button’s column`);
        assert.ok(m.reason.left >= m.back.right - 0.5, `${at}: nothing under Back`);
        assert.ok(m.row.bottom <= m.height + 0.5 && m.reason.bottom <= m.height + 0.5, `${at}: row and reason in view`);
        assert.ok(m.main.height >= 48 && m.back.height >= 48, `${at}: 48px targets`);
        assert.ok(m.noSideScroll, `${at}: no sideways scroll`);
        assert.ok(m.describedBy && m.targetIds.includes(m.describedBy), `${at}: described by the reason (${m.describedBy})`);
      }
    }
  });
});
