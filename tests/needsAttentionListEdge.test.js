import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.needs_attention_list point 8, real Edge, 340, 800 and 1280px with very long item names (one of them
// without a space): nothing overflows; 3 rows of one line each, the name cut with an ellipsis, the tag whole inside
// the card; the total at the card's right; See low stock 48px or taller, 160 to 240px wide on wide.
// NEEDS_ATTENTION_SHOTS_DIR=<folder> saves the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.NEEDS_ATTENTION_SHOTS_DIR;
const LONG = "Tyre 265/65R17 all terrain reinforced sidewall with white lettering for heavy pickup trucks and vans";
const UNBROKEN = "W".repeat(60);

const seeds = {
  owner: `await openFreshShop();
  const { currentShopDatabase } = await import("./src/db/db.js");
  const add = (id, name, unit, onHandMilli, lowStockAtMilli) => currentShopDatabase().products.add({ id, name, unit, onHandMilli, lowStockAtMilli, active: true, trackStock: true, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });
  await add("a", ${JSON.stringify(LONG)}, "piece", 0, 5000);
  await add("b", ${JSON.stringify(UNBROKEN)}, "kg", 1234500, 9999000);
  await add("c", "Bread", "piece", 4000, 5000);
  await add("d", "Milk", "piece", 5000, 5000);`
};

// The card as drawn: its box, each row's name and tag, and what sticks out of the card.
const LOOK = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  const card = document.querySelector("main [data-stock-notice]");
  return {
    scrollWidth: document.documentElement.scrollWidth, innerWidth,
    card: box(card),
    outside: [...card.querySelectorAll("*")].filter((el) => !el.closest("[data-stock-name]") && el.getClientRects().length && el.getBoundingClientRect().right > card.getBoundingClientRect().right + 0.5).length,
    total: { ...box(card.querySelector("[data-stock-total]")), text: card.querySelector("[data-stock-total]").textContent },
    button: box(card.querySelector("button")),
    rows: [...card.querySelectorAll("[data-stock-row]")].map((row) => {
      const name = row.querySelector("[data-stock-name]");
      const tag = row.querySelector("[data-stock-chip]");
      return { height: box(row).height, name: { ...box(name), cut: name.scrollWidth > name.clientWidth, ellipsis: getComputedStyle(name).textOverflow, size: parseFloat(getComputedStyle(name).fontSize) }, tag: { ...box(tag), text: tag.textContent, size: parseFloat(getComputedStyle(tag).fontSize), whole: tag.scrollWidth <= tag.clientWidth } };
    })
  };
})()`;

test("340, 800 and 1280px: very long item names, nothing overflows", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1100], [1280, 800]]) {
      await app.open("owner", width, height);
      await app.toHome();
      await waitFor(() => app.evaluate(`!!document.querySelector("main [data-stock-notice]")`), `${width}: the card`);
      await sleep(300);
      const look = await app.evaluate(LOOK);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${SHOTS}/needs-attention-${width}.png`, Buffer.from(data, "base64"));
      }
      assert.ok(look.scrollWidth <= look.innerWidth, `${width}: the page is not wider than the screen`);
      assert.ok(look.card.right <= look.innerWidth, `${width}: the card is inside the screen`);
      assert.equal(look.outside, 0, `${width}: nothing sticks out of the card`);
      assert.equal(look.total.text, "4", `${width}: the total`);
      assert.ok(look.card.right - look.total.right <= 20, `${width}: the total is at the card's right`);
      assert.deepEqual(look.rows.map((row) => row.tag.text), ["None left", "1234.5 kg left", "4 left"], `${width}: three rows in order`);
      for (const [index, row] of look.rows.entries()) {
        assert.ok(row.height < 40, `${width}: row ${index} is one line (${row.height}px)`);
        assert.ok(row.tag.whole && row.name.right <= row.tag.left + 0.5, `${width}: row ${index}: the tag is whole, beside the name`);
        assert.ok(row.name.size >= 17 && row.tag.size >= 17, `${width}: row ${index}: 17px`);
        assert.equal(row.name.ellipsis, "ellipsis");
      }
      assert.ok(look.rows[1].name.cut, `${width}: the longest name is cut`);
      assert.ok(look.button.height >= 48, `${width}: the button is ${look.button.height}px`);
      if (width > 340) assert.ok(look.button.width >= 160 && look.button.width <= 240, `${width}: the button is ${look.button.width}px wide`);
    }
  });
});
