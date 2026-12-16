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
  { name: "20 Sell with items, empty sale", steps: ["sell:amount", "Sell with items"], words: "Add an item to continue." },
  { name: "16 Split payment, money left", steps: ["sell:amount", "^8$", "^0$", "^Split$", "^Edit Cash amount$", "type:30", "^Save$"], words: "Complete the split payment first." }
];

test("disabled reasons sit under the main button at 340 and 393 (20, 16)", { skip: SKIP, timeout: 900_000 }, async () => {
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
