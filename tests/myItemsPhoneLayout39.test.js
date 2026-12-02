import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 39, PHONE LAYOUT (decided 2 Dec 2026, option B), in a real browser.
const setup = `await setPreference("posSetupCompleted", true);`;
const items = (count) => `${setup}
  for (let n = 1; n <= ${count}; n += 1) {
    await createProduct({ name: "Item " + String(n).padStart(2, "0"), pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: n === 1 ? 0 : 20000 } });
  }`;
const SEEDS = { none: setup, five: items(5), thirty: items(30) };
const skip = !browser && "no browser";

const openItems = async (app, seed, width, height = 800) => {
  await app.open(seed, width, height);
  await app.click("^Menu");
  await app.click("^Items");
  await waitFor(() => app.evaluate(`Boolean(document.querySelector("main h1")) && !document.querySelector('main [role="status"]') && Boolean(document.querySelector('main button[aria-label="New item"]'))`), "39");
};

const TITLE_ROW = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const row = document.querySelector("[data-screen-header]");
  const [back, title, add] = [row.querySelector("button"), row.querySelector("h1"), row.querySelector('button[aria-label="New item"]')];
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, cut: el.scrollWidth > el.clientWidth + 0.5 || el.scrollHeight > el.clientHeight + 0.5 }; };
  const style = getComputedStyle(add);
  return {
    back: box(back), title: box(title), add: box(add),
    lineHeight: parseFloat(getComputedStyle(title).lineHeight),
    text: add.innerText.replace(/\\s+/g, " ").trim(),
    background: style.backgroundColor,
    count: [...document.querySelectorAll("main button")].filter((b) => /New( item)?$/.test(b.textContent.trim())).length,
    page: document.documentElement.scrollWidth - innerWidth,
    width: innerWidth
  };
})()`;

test("39 phone title row: Back, My items and the 48px New item button on one line at 340, 390 and 411px", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const seed of ["five", "none"]) {
      for (const width of [340, 390, 411]) {
        const at = `${seed} ${width}px`;
        await openItems(app, seed, width);
        const row = await app.evaluate(TITLE_ROW);
        assert.ok(row.back.right <= row.title.left && row.title.right <= row.add.left, `${at}: in order, no overlap (${JSON.stringify(row)})`);
        assert.ok(row.title.height <= row.lineHeight + 1, `${at}: the title is one line (${row.title.height})`);
        assert.ok(row.title.top < row.add.bottom && row.title.bottom > row.add.top, `${at}: one row`);
        for (const part of ["back", "title", "add"]) assert.ok(!row[part].cut && row[part].left >= 0 && row[part].right <= row.width + 0.5, `${at}: ${part} is whole (${JSON.stringify(row[part])})`);
        assert.ok(Math.abs(row.add.height - 48) < 0.5, `${at}: 48px (${row.add.height})`);
        assert.equal(row.text, width < 400 ? "+ New" : "+ New item", at);
        assert.equal(row.background, "rgb(255, 255, 255)", `${at}: white`);
        assert.equal(row.count, 1, `${at}: one New item button`);
        assert.ok(row.page <= 0, `${at}: no sideways scroll`);
        await app.click("^New item$");
        await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent === "New item" && Boolean(document.querySelector("main form"))`), `${at}: the New item form`);
      }
    }
  });
});
