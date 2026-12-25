import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// D6 run 3 (rules_global.delivery_correction) in real Edge through the app's own start, at 340 and 1280: open
// Deliveries, Correct a line, Save: the line changes in its place, and is the same after a reload. A long name and
// long amounts, so anything that can run out of the card or the sheet does. CORRECT_SHOTS=<folder> keeps pictures.
const SHOTS = process.env.CORRECT_SHOTS || "";
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";
const seeds = { shop: `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const { appDb } = await import("./src/db/appDb.js");
  const { loadAuth } = await import("./src/sync/auth.js");
  const shopId = await openFreshShop();
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await becomeRole(shopId, "owner");
  await loadAuth();
  const item = await createProduct({ name: ${JSON.stringify(NAME)}, pricePesewas: 99_999_900, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: null } });
  for (const [day, units, cost] of [[1, 12, 99_000_000], [5, 14, 100_500_000]]) {
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas: cost }], now: new Date(2026, 10, day, 10).getTime() });
  }
` };

const CARDS = `[...document.querySelectorAll("[data-delivery]")].map((card) => [...card.querySelectorAll("h2 span, [data-delivery-line]")].slice(0, 3).map((el) => el.textContent.replace(/\\s+/g, " ").trim()))`;
const SHEET = `document.querySelector('[role="dialog"][aria-labelledby="correct-delivery-title"]')`;

// What is outside its box, under 17px, or too small to tap, in `root` (an expression).
const FIT = (root, box = root) => `(() => {
  const root = ${root};
  const edge = ${box}.getBoundingClientRect();
  const shown = [...root.querySelectorAll("*")].filter((el) => el.getClientRects().length);
  const text = (el) => (el.getAttribute("aria-label") || el.textContent).trim();
  return {
    page: document.documentElement.scrollWidth <= innerWidth,
    inside: edge.left >= 0 && edge.right <= innerWidth + 0.5,
    wider: shown.filter((el) => { const r = el.getBoundingClientRect(); return r.right > edge.right + 0.5 || r.left < edge.left - 0.5; }).map(text),
    small: shown.filter((el) => el.matches("button, [data-money-field]") || (el.matches("input") && !el.closest("[data-money-field]"))).filter((el) => el.getBoundingClientRect().height < 47.5).map(text),
    cut: shown.filter((el) => el.matches("button, input") && el.scrollWidth > el.clientWidth + 1).map((el) => text(el) + " " + el.scrollWidth + " in " + el.clientWidth),
    // Only what has text of its own. Helper lines are 13px (wide_v2, 23 Dec 2026): the shared text-helper class.
    sizes: [...new Set(shown.filter((el) => !el.closest(".text-helper, [data-strips]")).filter((el) => el.value || [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())).map((el) => parseFloat(getComputedStyle(el).fontSize)))].filter((size) => size < 17)
  };
})()`;
const GOOD = { page: true, inside: true, wider: [], small: [], cut: [], sizes: [] };

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

test("Correct a delivery line at 340 and 1280: the line changes in its place, and is the same after a reload", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      const at = (what) => `${width}: ${what}`;
      const is = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`).catch(() => false), at(what));
      const openDeliveries = async () => {
        // The app's own start comes first.
        await is(`document.querySelector("[data-tab-bar], [data-side-nav]")`, "the app has started");
        await app.tab("Items");
        await app.click(`^${NAME}`);
        await app.click("^Deliveries$");
        await is(`document.querySelectorAll("[data-correct-delivery]").length === 2`, "Correct on the two lines");
      };
      const field = (name) => is(`(() => { const input = [...${SHEET}.querySelectorAll("input")].find((el) => el.getAttribute("aria-label").startsWith("${name}")); input.focus(); input.select(); return document.activeElement === input; })()`, name);

      await app.open("shop", width, height);
      await openDeliveries();
      assert.deepEqual(await app.evaluate(CARDS), [
        ["Arrived 05/11/2026", "14 bottles", "Paid for one₵1,005,000.00"],
        ["Arrived 01/11/2026", "12 bottles", "Paid for one₵990,000.00"]
      ], at("before"));
      assert.deepEqual(await app.evaluate(FIT(`document.querySelector("[data-delivery]")`)), GOOD, at("a card"));
      const correct = await app.evaluate(`(() => { const card = document.querySelector("[data-delivery]").getBoundingClientRect(); const r = document.querySelector("[data-correct-delivery]").getBoundingClientRect(); return { width: r.width, share: r.width / card.width }; })()`);
      if (width === 340) assert.ok(correct.share > 0.8, at(`Correct fills the card (${correct.share})`));
      else assert.ok(correct.width >= 160 && correct.width <= 240, at(`Correct is ${correct.width}px wide`));
      await shot(app, `correct-cards-${width}`);

      // The older line, the second card.
      await app.evaluate(`(() => { const button = document.querySelectorAll("[data-correct-delivery]")[1]; button.focus(); button.click(); return true; })()`);
      await is(`${SHEET}?.innerText.includes("Correct this delivery")`, "the sheet");
      await is(`${SHEET}.contains(document.activeElement)`, "the focus is in the sheet");
      assert.deepEqual(await app.evaluate(FIT(SHEET)), GOOD, at("the sheet"));
      assert.equal(await app.evaluate(`(() => { const r = ${SHEET}.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 0.5; })()`), true, at("the whole sheet is on the screen"));
      const saveButton = await app.evaluate(`(() => { const save = document.querySelector("[data-correct-save]"); return { off: save.disabled, height: save.getBoundingClientRect().height }; })()`);
      assert.equal(saveButton.off, true, at("Save is off"));
      assert.ok(saveButton.height >= 56, at(`Save is ${saveButton.height}px tall`));
      await shot(app, `correct-sheet-${width}`);

      await field("Quantity ");
      await app.type("20");
      await field("Paid for one");
      await app.type("980000.50");
      assert.deepEqual(await app.evaluate(FIT(SHEET)), GOOD, at("the sheet with typed values"));
      await app.click("^Save$");
      await is(`!${SHEET}`, "the sheet goes");
      const after = [
        ["Arrived 05/11/2026", "14 bottles", "Paid for one₵1,005,000.00"],
        ["Arrived 01/11/2026", "20 bottles", "Paid for one₵980,000.50"]
      ];
      const changed = () => waitFor(async () => JSON.stringify(await app.evaluate(CARDS)) === JSON.stringify(after), at("the corrected line in its place"));
      await changed();
      assert.equal(await app.evaluate(`document.activeElement === document.querySelectorAll("[data-correct-delivery]")[1]`), true, at("the focus is on the same line's Correct"));
      await shot(app, `correct-after-${width}`);

      await app.reload();
      await openDeliveries();
      await changed();
    }
  });
});
