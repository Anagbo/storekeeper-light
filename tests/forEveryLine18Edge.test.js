import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 18 FOR LISTS EVERY LINE OF THE SALE (14 Dec 2026, ITEM 22) in real Edge at 340: the owner's Set 2
// (Motorbike tyre, Bread, then 5.00 typed on the keypad) on credit to Ben. On 18 the For value names
// every line, wraps inside its column, the label keeps its place and nothing overflows.
const SEEDS = { shop: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Motorbike tyre 130/70-12", pricePesewas: 4500 });
  await createProduct({ name: "Bread", pricePesewas: 200 });
  await recordCreditSale({ name: "Ben", amountPesewas: 1300 });` };

const FOR_ROW = `(() => {
  const row = document.querySelector("[data-credit-for]");
  if (!row) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, height: r.height, width: r.width }; };
  const [label, value] = row.children;
  const style = getComputedStyle(row);
  return { innerWidth, scrollWidth: document.documentElement.scrollWidth, row: box(row), label: box(label), value: box(value),
    padLeft: parseFloat(style.paddingLeft), padRight: parseFloat(style.paddingRight), lineHeight: parseFloat(getComputedStyle(value).lineHeight),
    labelText: label.textContent, valueText: value.textContent, rowOverflow: row.scrollWidth > row.clientWidth + 0.5, labelOverflow: label.scrollWidth > label.clientWidth + 0.5 };
})()`;

test("18 at 340 in Edge: the long For list wraps inside its column and never pushes the label", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("shop", 340, 740);
    await app.click("^Sell$");
    // A second tap on 38 (How many) if the tile opened it.
    const addOne = `(() => { const b = [...document.querySelectorAll("button")].find((el) => /^Add 1/.test(el.textContent.trim()) && el.offsetParent); if (b) b.click(); return true; })()`;
    for (const item of ["^Motorbike tyre", "^Bread"]) {
      await app.click(item);
      await sleep(200);
      await app.evaluate(addOne);
      await sleep(200);
    }
    await app.shows("Next · ");
    await app.click("^Sell by amount$");
    await app.shows("Sell by amount");
    await app.click("^5$");
    await waitFor(async () => /52\.00/.test(await app.evaluate(`[...document.querySelectorAll("button")].find((b) => /^Next · /.test(b.textContent.trim()) && b.offsetParent)?.textContent ?? ""`)), "Next · 52.00");
    await app.click("^Next · ");
    await waitFor(async () => /Other amount/.test(await app.evaluate(`document.querySelector("main").textContent`)), "Review and pay with the Other amount line");
    await app.click("^Owe$");
    await app.click("^Next$");
    await app.click("Ben");
    await app.click("^Next$");
    const m = await waitFor(() => app.evaluate(FOR_ROW), "18 with the For row");
    assert.equal(m.labelText, "For");
    assert.equal(m.valueText, "Other amount, Motorbike tyre 130/70-12, Bread");
    assert.ok(m.scrollWidth <= m.innerWidth, `no sideways scroll (${m.scrollWidth})`);
    assert.equal(m.rowOverflow, false, "nothing overflows the row");
    assert.equal(m.labelOverflow, false, "the label fits");
    assert.ok(m.value.height > m.lineHeight * 1.5, `the list wraps (${m.value.height}px for a ${m.lineHeight}px line)`);
    assert.ok(m.value.right <= m.row.right - m.padRight + 0.5, "the value stays inside its column");
    assert.ok(Math.abs(m.label.left - (m.row.left + m.padLeft)) <= 0.5, "the label keeps its place on the left");
    assert.ok(m.label.top <= m.value.top + 4, "the label stays on the first line");
  });
});
