import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.stock_leftovers point 3 in real Edge: the Items list row with the cost warning at 340 and wide (the
// rail's 260px list at 800, the pane's at 1280). A long name and a long price; the line wraps inside its row.
// SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";
const WARNING = "Selling price is not above the cost.";

async function seed(name) {
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  await createProduct({ name, pricePesewas: 99_999_900, costPricePesewas: 99_999_900, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: 1_234_000 } });
}

const MEASURE = `(() => {
  const line = document.querySelector("[data-cost-price-warning]");
  if (!line) return null;
  const row = line.closest(".min-h-\\\\[60px\\\\]");
  const box = (el) => el.getBoundingClientRect();
  const own = box(row);
  const words = line.querySelector("span");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth, text: line.textContent.trim(),
    size: parseFloat(getComputedStyle(words).fontSize), icon: !!line.querySelector("svg"), color: getComputedStyle(words).color,
    height: own.height, left: own.left, right: own.right,
    outside: [...row.querySelectorAll("*")].filter((el) => { const r = box(el); return r.left < own.left - 0.5 || r.right > own.right + 0.5 || r.top < own.top - 0.5 || r.bottom > own.bottom + 0.5; }).map((el) => el.textContent.trim()),
    clipped: words.scrollWidth > words.clientWidth + 1
  };
})()`;

test("the Items row with the cost warning in Edge at 340, 800 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { items: `await (${seed})(${JSON.stringify(NAME)});` }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("items", width, height);
      await app.tab("Items");
      const row = await waitFor(() => app.evaluate(MEASURE), `${at}: the warning on the row`);
      if (SHOTS) {
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(SHOTS, `items-${width}.png`), Buffer.from(data, "base64"));
      }
      assert.equal(row.text, WARNING, at);
      assert.equal(row.icon, true, `${at}: an icon, not colour alone`);
      assert.equal(row.color, "rgb(146, 64, 14)", `${at}: amber`);
      assert.ok(row.size >= 17, `${at}: 17px or larger (${row.size})`);
      assert.ok(row.height >= 60, `${at}: the row keeps its height (${row.height})`);
      assert.ok(row.left >= 0 && row.right <= width, `${at}: the row is inside the screen`);
      assert.deepEqual(row.outside, [], `${at}: nothing outside its row`);
      assert.equal(row.clipped, false, `${at}: the words wrap, none cut`);
      assert.ok(row.scrollWidth <= row.innerWidth, `${at}: no sideways scroll (${row.scrollWidth})`);
    }
  });
});
