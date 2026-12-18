import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.sell_items_first 7 and 8 in real Edge at 340px, the owner's phone path (12 Dec 2026):
// Items, Bread, Amount, 2.00. 15 is the pay step (Other amount, the hint, Next · ₵7.00, no switch,
// nothing overflows); Next opens Review and pay with both lines; Done saves one sale of ₵7.00 with both.
const SEEDS = {
  bread: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });`
};

// Every sale record in the page's IndexedDB (the shop database is found by its transactions store).
const SAVED_SALES = `(async () => {
  const sales = [];
  for (const info of await indexedDB.databases()) {
    const database = await new Promise((resolve, reject) => { const r = indexedDB.open(info.name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    if (database.objectStoreNames.contains("transactions")) {
      const rows = await new Promise((resolve, reject) => { const r = database.transaction("transactions").objectStore("transactions").getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      for (const row of rows) if (row.type === "sale" || row.type === "income") sales.push({ total: row.amountPesewas ?? row.total_amount, lines: JSON.parse(row.items_json || "[]").map((line) => [line.name, line.unitPricePesewas]) });
    }
    database.close();
  }
  return sales;
})()`;

const PAY_STEP = `(() => {
  const main = document.querySelector("main");
  const text = main.textContent.replace(/\\s+/g, " ");
  const next = [...document.querySelectorAll("button")].find((b) => /^Next · /.test(b.textContent.replace(/\\s+/g, " ").trim()) && b.offsetParent);
  const hint = document.querySelector("[data-items-hint]");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    otherAmount: /Other amount/.test(text), customerPays: /Customer pays/.test(text),
    hint: hint?.textContent ?? null, hintFits: hint ? hint.scrollWidth <= hint.clientWidth + 1 : null,
    switchShown: [...document.querySelectorAll('[role="radiogroup"]')].some((el) => el.offsetParent),
    next: next ? next.textContent.replace(/\\s+/g, " ").trim() : null,
    nextHeight: next?.getBoundingClientRect().height ?? 0,
    nextFits: next ? next.scrollWidth <= next.clientWidth + 1 : null
  };
})()`;

test("the owner's path at 340px in Edge: Items, Bread, Amount, 2.00, Next · ₵7.00, Done saves both lines", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("bread", 340, 640);
    await app.toSell();
    await app.click("Bread");
    await sleep(200);
    // A second tap on 38 (How many) if the tile opened it.
    await app.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((el) => /^Add 1/.test(el.textContent.trim()) && el.offsetParent); if (b) b.click(); return true; })()`);
    await app.shows("Next · ");
    await app.click("^Sell by amount$");
    await app.shows("Sell by amount");
    await app.click("^2$");
    const step = await waitFor(async () => {
      const s = await app.evaluate(PAY_STEP);
      return s.next && /7\.00/.test(s.next) && s;
    }, "15 as the pay step with Next · ₵7.00");
    assert.equal(step.otherAmount, true, "the label reads Other amount");
    assert.equal(step.customerPays, false);
    assert.equal(step.hint, "1 item added. Your typed amount is added on top.");
    assert.equal(step.switchShown, true, "the Items | Amount switch shows with items in the sale (sell_items_first 1, 12 Dec 2026)");
    assert.ok(step.nextHeight >= 48, `Next is 48px or taller (${step.nextHeight})`);
    assert.equal(step.nextFits, true, "Next label fits");
    assert.equal(step.hintFits, true, "the hint fits");
    assert.ok(step.scrollWidth <= step.innerWidth, `no sideways scroll at 340 (${step.scrollWidth})`);

    await app.click("^Next · ");
    // layout_v2 point 8 step b (V2-3): Review and pay is a sheet (a dialog) over 15.
    const review = `(document.querySelector("[data-charge-sheet]") ?? document.querySelector("main")).textContent`;
    await waitFor(async () => /Bread/.test(await app.evaluate(review)) && /Other amount/.test(await app.evaluate(review)), "Review and pay with both lines");
    await app.click("^Done");
    const sales = await waitFor(async () => {
      const saved = await app.evaluate(SAVED_SALES);
      return saved.length ? saved : false;
    }, "the saved sale");
    assert.deepEqual(sales, [{ total: 700, lines: [["Other amount", 200], ["Bread", 500]] }]);
  });
});
