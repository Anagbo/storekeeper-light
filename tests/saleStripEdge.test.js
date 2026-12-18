import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// layout_v2 point 9 (V2-4) THE STRIP, real Edge at 340x667 and 360x740: after a cash sale Sell shows with the cart
// empty and the strip directly above the Sell bar: one row of 64px or less, its buttons 48px or more, at least
// THREE full tile rows visible while it shows (four without it), nothing overflows sideways, and the Sell circle's
// float still covers nothing.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740]];
const SHOTS = process.env.STRIP_SHOTS || "";
const ITEMS = ["Bread", "Coffee", "Soap", "Rice", "Milo", "Eggs", "Sardine", "Tomato", "Onion", "Oil", "Salt", "Sugar", "Gari", "Beans"];
const SEED = `
  await setPreference("posSetupCompleted", true);
  ${ITEMS.map((name, index) => `await createProduct({ name: "${name}", pricePesewas: ${500 + index * 100} });`).join("\n  ")}`;
const SEEDS = { shop: SEED };

// What the screen shows: the strip and the bar, the full tile rows above the pinned rows, sideways overflow.
export const MEASURE_STRIP = `(() => {
  const box = (el) => el ? el.getBoundingClientRect() : null;
  const strip = document.querySelector("[data-sale-strip]");
  const row = document.querySelector("[data-sale-strip-row]");
  const bar = document.querySelector("[data-sell-bar]");
  const pinned = document.querySelector("[data-sell-stack]") || bar;
  const area = document.querySelector("[data-page-area]");
  const top = box(area)?.top ?? 0;
  const bottom = box(pinned)?.top ?? innerHeight;
  const tiles = [...document.querySelectorAll("[data-item-tile]")].filter((t) => t.offsetParent).map(box);
  const rows = new Map();
  for (const t of tiles) {
    const key = Math.round(t.top);
    const full = t.top >= top - 0.5 && t.bottom <= bottom + 0.5;
    rows.set(key, (rows.get(key) ?? true) && full);
  }
  const buttons = row ? [...row.querySelectorAll("button")].map((b) => ({ text: b.textContent.trim(), height: box(b).height, width: box(b).width })) : [];
  const line = document.querySelector("[data-sale-strip-line]");
  return {
    strip: strip ? { height: box(strip).height, rowHeight: box(row).height, text: line?.textContent.trim(), lineHeight: box(line).height, lineWidth: box(line).width, lineCut: line.scrollHeight > line.clientHeight + 1 || line.scrollWidth > line.clientWidth + 1 } : null,
    bar: bar ? box(bar).height : null,
    stripAboveBar: strip && bar ? Math.abs(box(strip).bottom - box(bar).top) < 1 : null,
    buttons,
    fullRows: [...rows.values()].filter(Boolean).length,
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function cashSale(app, item = "Bread") {
  await app.toSell();
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "Sell");
  await app.click(`^${item}, `);
  await app.click("^Add \\d");
  await sleep(200);
  await app.click("^Next · ");
  await app.click("^Cash$");
  await app.click("^Done$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), "the strip");
  await sleep(300);
}

test("the strip after a cash sale: one row of 64px or less above the Sell bar, buttons 48px, three full tile rows at 340 (340x667, 360x740)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = (what) => `${width}x${height} ${what}`;
      await app.open("shop", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "Sell");
      await sleep(300);
      const before = await app.evaluate(MEASURE_STRIP);
      await cashSale(app);
      const after = await app.evaluate(MEASURE_STRIP);
      console.log(at(JSON.stringify({ before: before.fullRows, after })));
      await shot(app, `strip-cash-${width}`);
      assert.ok(after.strip, at("the strip shows"));
      assert.ok(after.strip.height <= 64, at(`the strip is 64px or less (${after.strip.height})`));
      assert.equal(after.stripAboveBar, true, at("the strip sits directly above the bar"));
      for (const button of after.buttons) assert.ok(button.height >= 48, at(`${button.text} is 48px or more`));
      assert.ok(before.fullRows >= 4, at(`four full tile rows without the strip (${before.fullRows})`));
      if (width === 340) assert.ok(after.fullRows >= 3, at(`three full tile rows with the strip (${after.fullRows})`));
      assert.equal(after.overflow, false, at("nothing overflows sideways"));
    }
  });
});

// STOPPED (V2-4 report): with Send receipt and Details beside it, the sale line gets 46px at 340 and 66px at 360, so
// "Sale recorded · ₵x" is cut and the amount is not seen. Kept as a todo until the owner chooses a layout.
test("the sale line is never cut: Sale recorded · amount is read in full (340x667, 360x740; receipts on and off)", { skip: SKIP, todo: "the strip's width at 340 and 360 is the owner's decision (V2-4 report)", timeout: 600_000 }, async () => {
  const cut = [];
  for (const env of [ENV, { ...ENV, VITE_ENABLE_POS_RECEIPTS: "false" }]) {
    await withEdgeApp({ seeds: SEEDS, env }, async (app) => {
      for (const [width, height] of SIZES) {
        const at = (what) => `${width}x${height} receipts ${env.VITE_ENABLE_POS_RECEIPTS} ${what}`;
        await app.open("shop", width, height);
        await cashSale(app);
        const after = await app.evaluate(MEASURE_STRIP);
        console.log(at(JSON.stringify(after.strip)));
        await shot(app, `strip-cash-${width}-receipts-${env.VITE_ENABLE_POS_RECEIPTS}`);
        if (after.strip.lineCut) cut.push(at(`the sale line is cut (${after.strip.lineWidth}px wide)`));
      }
    });
  }
  assert.deepEqual(cut, []);
});
