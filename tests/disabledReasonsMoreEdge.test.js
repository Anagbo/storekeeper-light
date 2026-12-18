import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS as BASE_SEEDS } from "./helpers/lookChecks.js";

// rules_global.disabled_control_reason (ITEM 46), second Edge file, real browser at 340 and 393 (height 640):
// 26 with a zero amount, 62 with no MoMo number, Manual debt Next, Stock arrived (80) and Count stock. Each
// has its main button disabled and described by an element that exists, is visible, is in view without
// scrolling and carries the words; nothing overflows sideways; the main button is 48px or more.
// (19 Amount paid today is only on screen after a Split round trip, so it is covered by the static test.)

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SEEDS = {
  ...BASE_SEEDS,
  stock: `await setPreference("posSetupCompleted", true);
await createProduct({ name: "Sugar", pricePesewas: 104500, stock: { trackStock: true, unit: "kg", lowStockAtMilli: 5000, countedQuantityMilli: 2500 } });
await createProduct({ name: "Coffee", pricePesewas: 300, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 3000 } });`
};

const SCREENS = [
  { name: "26 Collect pay part, zero amount", seed: "base", steps: ["^Owed$", "^Collect from Amoto", "^Pay part$"], main: "Received$", words: "Enter payment amount" },
  { name: "62 Customer sends, no MoMo number", seed: "base", steps: ["sell:amount", "^5$", "^Next · ", "^MoMo$", "^Next$", "Customer sends"], main: "^Received$", words: "Your MoMo number is not set up yet" },
  { name: "Manual debt amount, no amount", seed: "base", steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next"], main: "^Next$", words: "Enter an amount" },
  { name: "80 Stock arrived, nothing tapped", seed: "stock", steps: ["tab:Home", "^See low stock$", "^Stock arrived$"], main: "^Save$", words: "Tap what you got today." },
  { name: "Count stock, nothing typed", seed: "stock", steps: ["tab:Home", "^See low stock$", "^Count stock$"], main: "^Save count", words: "Count what is on your shelf and type it in. We correct the numbers for you." }
];

const MEASURE = (main) => `(() => {
  const re = new RegExp(${JSON.stringify(main)});
  const button = [...document.querySelectorAll("button[data-look='main']")].find((b) => b.offsetParent && re.test(b.textContent.replace(/\\s+/g, " ").trim()));
  if (!button) return null;
  const id = button.getAttribute("aria-describedby");
  const reason = id ? document.getElementById(id.split(" ")[0]) : null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  return {
    disabled: button.disabled, describedBy: id, button: box(button),
    reason: reason && reason.offsetParent ? box(reason) : null,
    text: reason ? reason.textContent.replace(/\\s+/g, " ").trim() : null,
    height: innerHeight, width: innerWidth, noSideScroll: document.documentElement.scrollWidth <= innerWidth
  };
})()`;

test("disabled reasons at 340 and 393 on 26, 62, Manual debt, 80 and Count stock", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      for (const width of [340, 393]) {
        await app.open(screen.seed, width, 640);
        await app.steps(screen.steps);
        const m = await waitFor(async () => { const r = await app.evaluate(MEASURE(screen.main)); return r && r.disabled && r.text === screen.words && r; }, `${screen.name} at ${width}: the reason`);
        await sleep(300);
        const at = `${screen.name} at ${width}`;
        assert.ok(m.describedBy, `${at}: the button points at a reason`);
        assert.ok(m.reason, `${at}: the reason is visible`);
        assert.ok(m.reason.top >= 0 && m.reason.bottom <= m.height + 0.5, `${at}: the reason is in view without scrolling (${m.reason.top}-${m.reason.bottom} of ${m.height})`);
        assert.ok(m.button.height >= 48, `${at}: the main button is 48px or more (${m.button.height})`);
        assert.ok(m.noSideScroll, `${at}: no sideways scroll`);
      }
    }
  });
});
