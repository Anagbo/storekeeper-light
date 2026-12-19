import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// D6 run 2 (rules_global.delivery_correction points 4 and 8g) in real Edge at 340 and 1280: Stock arrived, Save, Undo
// within its ten seconds on the item list, and the stock on hand is back; a strip left alone ends by itself.
const SHOTS = process.env.UNDO_SHOTS || "";
const SEEDS = { shop: `
  await openFreshShop();
  for (const [name, count] of [["Bread", 20000], ["Coffee", 3000], ["Gari", 4000], ["Milo", 7000], ["Oil", 1000], ["Rice", 9000], ["Salt", 2000], ["Soap", 5000], ["Sugar", 6000]]) {
    await createProduct({ name, pricePesewas: 500, costPricePesewas: 300, stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: count } });
  }
  window.__db = db;` };

const MEASURE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const undo = document.querySelector("[data-stock-undo]");
  const beside = [...document.querySelectorAll("main button, main label, [data-tab-bar]")].filter((el) => el !== undo && el.getClientRects().length && !el.closest("[data-items-rows]"));
  const u = box(undo);
  const list = document.querySelector("[data-items-list]");
  return {
    undo: u,
    text: undo.innerText.replace(/\\s+/g, " ").trim(),
    sizes: [...undo.querySelectorAll("span")].map((el) => parseFloat(getComputedStyle(el).fontSize)),
    cut: undo.scrollWidth > undo.clientWidth || undo.scrollHeight > undo.clientHeight,
    strip: box(document.querySelector("[data-stock-undo-strip]")),
    onTop: undo.contains(document.elementFromPoint((u.left + u.right) / 2, (u.top + u.bottom) / 2)),
    // Controls drawn in the page flow above or below it; the list's rows scroll behind the phone's pinned row.
    covers: beside.filter((el) => !el.closest("[data-stock-buttons]") ? false : (() => { const r = box(el); return r.left < u.right && r.right > u.left && r.top < u.bottom && r.bottom > u.top; })()).map((el) => el.textContent.trim()),
    list: list ? box(list) : null,
    page: document.documentElement.scrollWidth - innerWidth,
    height: innerHeight
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

test("Stock arrived, Save, Undo at 340 and 1280: the stock on hand is back", { skip: !browser && "no browser", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const until = (expression, what, ms) => waitFor(() => app.evaluate(`Boolean(${expression})`), what, ms);
    const onHand = () => app.evaluate(`window.__db.products.toArray().then((all) => Object.fromEntries(all.map((p) => [p.name, p.onHandMilli])))`);
    const arrive = async () => {
      await app.click("^Stock arrived$");
      await app.click("^Bread, ");
      await app.click("^Soap, ");
      await until(`document.querySelectorAll("[data-stock-line]").length === 2`, "the two lines");
      await app.click("^Save · 2 items$");
      await until(`document.querySelector("[data-stock-undo]")`, "Undo on the item list");
    };
    for (const [width, height] of [[340, 667], [1280, 800]]) {
      const at = (what) => `${width}: ${what}`;
      await app.open("shop", width, height);
      await app.tab("Items");
      const before = await onHand();

      await arrive();
      assert.deepEqual(await onHand(), { ...before, Bread: 21_000, Soap: 6_000 }, at("saved"));
      const found = await app.evaluate(MEASURE);
      await shot(app, `stock-undo-${width}`);
      assert.match(found.text, /^Undo \d+s$/, at("the word and the seconds"));
      assert.ok(found.undo.height >= 48 && found.undo.width >= 48, at(`Undo is ${found.undo.width} x ${found.undo.height}`));
      assert.ok(found.sizes.every((size) => size >= 17), at(`text sizes ${found.sizes}`));
      assert.equal(found.cut, false, at("nothing is cut"));
      assert.equal(found.onTop, true, at("nothing lies over Undo"));
      assert.deepEqual(found.covers, [], at("Undo covers no button"));
      assert.ok(found.page <= 0, at(`the page is ${found.page}px too wide`));
      assert.ok(found.strip.left >= -0.5 && found.strip.right <= width + 0.5 && found.strip.bottom <= found.height, at("the strip is inside the screen"));
      if (found.list) assert.ok(found.strip.left >= found.list.left - 0.5 && found.strip.right <= found.list.right + 0.5, at("inside the list column"));

      await app.click("^Undo$");
      await until(`!document.querySelector("[data-stock-undo-strip]")`, "the strip gone");
      await waitFor(async () => JSON.stringify(await onHand()) === JSON.stringify(before), "the stock on hand back");
      assert.equal(await app.evaluate(`window.__db.stockEvents.filter((event) => Boolean(event.reversalOf)).count()`), 2, at("one reversal per line"));
      assert.equal(await app.evaluate(`/undo|undone/i.test(document.querySelector("main").innerText)`), false, at("no notice"));
    }

    // Left alone: the ten seconds end and the strip goes; the goods stay.
    await arrive();
    const saved = await onHand();
    await until(`!document.querySelector("[data-stock-undo-strip]")`, "the ten seconds", 12_000);
    assert.deepEqual(await onHand(), saved);
  });
});
