import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 81 Count stock: typed numbers that match the stock show a grey hint between the list and the
// disabled Save count, at a phone width and a wide one.

const SEEDS = {
  count: `await setPreference("posSetupCompleted", true);
await createProduct({ name: "Coffee", stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 3000 } });`
};
const MEASURE = `(() => {
  const hint = document.querySelector("main [data-field-reason]");
  const row = document.querySelector("main [data-count-row]");
  const save = [...document.querySelectorAll("main button")].find((b) => /^Save count/.test(b.textContent) && b.offsetParent);
  if (!hint || !row || !save) return null;
  const cs = getComputedStyle(hint);
  const box = hint.getBoundingClientRect();
  return { text: hint.textContent, size: cs.fontSize, color: cs.color, top: box.top, bottom: box.bottom, rowBottom: row.getBoundingClientRect().bottom, saveTop: save.getBoundingClientRect().top, disabled: save.disabled, overflow: document.documentElement.scrollWidth - innerWidth };
})()`;

test("Count stock: the matching-number hint at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [360, 1280]) {
      await app.open("count", width, 800);
      await app.steps(["tab:Home", "^See low stock$", "^Count stock$"]);
      await waitFor(() => app.evaluate(`(() => { const field = document.querySelector('input[aria-label="Counted Coffee"]'); if (!field) return false; field.focus(); return true; })()`), "the Coffee box");
      await app.type("3");
      const m = await waitFor(() => app.evaluate(MEASURE), "the hint");
      if (process.env.SHOW_MEASURE) console.log(width, JSON.stringify(m));
      assert.equal(m.text, "These numbers match what you have.", `${width}: text`);
      // Helper lines are 13px (wide_v2, 23 Dec 2026).
      assert.equal(m.size, "13px", `${width}: size`);
      assert.equal(m.color, "rgb(71, 85, 105)", `${width}: helper colour`);
      assert.ok(m.top >= m.rowBottom && m.saveTop >= m.bottom, `${width}: between the list and Save count`);
      assert.equal(m.disabled, true, `${width}: Save count off`);
      assert.ok(m.overflow <= 0, `${width}: no sideways scroll`);
    }
  });
});
