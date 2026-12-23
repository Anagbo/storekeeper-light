import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 22 D6 (22 Nov 2026), real Edge on the rail (768 and 1024): Sell and Money spent share the row
// (two thirds and one third, 16px gutter, equal height, no gap); the table shows the person as a grey 17px line under the
// title, on Home and on 24; no amount is clipped.

const head = `await setPreference("posSetupCompleted", true); await setPreference("hideAmounts", false);`;
const SEEDS = {
  rail: `${head}
    await recordCreditSale({ name: "Ama Mensah", phone: "0244123456", amountPesewas: 1234567, dueDate: new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 3 });
    await recordCashSale({ amountPesewas: 987654 });
    await recordCreditSale({ name: "Esi Owusu", amountPesewas: 2000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10) });
    await recordExpense({ amountPesewas: 45000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash", payBy: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });`
};

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, h: r.height, w: r.width }; };
  const sell = document.querySelector("[data-home-sell]"), spent = [...document.querySelectorAll("[data-home-spent]")].find((e) => e.tagName === "BUTTON");
  const people = [...document.querySelectorAll("[data-cell=person]")].filter((e) => e.tagName === "SPAN" || e.closest("td")?.getAttribute("data-cell") === "what" );
  const lines = [...document.querySelectorAll("td[data-cell=what] [data-cell=person]")].map((e) => ({ text: e.textContent, size: getComputedStyle(e).fontSize, color: getComputedStyle(e).color, visible: e.getBoundingClientRect().height > 0 }));
  const cells = [...document.querySelectorAll("td[data-cell=money-in], td[data-cell=spent], td[data-cell=owed]")].map((c) => c.scrollWidth <= c.clientWidth + 0.5);
  const supplierRow = document.querySelector("tr[data-row-kind=credit] td[data-cell=what]")?.textContent ?? "";
  return { supplierRow, innerWidth, scrollWidth: document.documentElement.scrollWidth, sell: sell && box(sell), spent: spent && box(spent), actions: document.querySelector("[data-home-actions]") && box(document.querySelector("[data-home-actions]")), lines, cellsFit: cells.every(Boolean), th: [...document.querySelectorAll("th")].map((t) => t.textContent) };
})()`;

test("22 and 24 on the rail: Sell and Money spent fill the row; the person is a grey 17px line under the title", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[768, 1024], [1024, 768]]) {
      const at = `${width}px`;
      await app.open("rail", width, height);
      // The app opens on Sell (layout_v2 points 2 and 13); Home is the rail's Home row.
      await app.toHome();
      await app.shows("^Collect");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-home-transactions] tr[data-row-kind=credit] td[data-cell=what]")`), `${at}: Home’s table`);
      await sleep(400);
      const m = await app.evaluate(MEASURE);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
      assert.ok(Math.abs(m.sell.l - m.actions.l) < 1 && Math.abs(m.spent.r - m.actions.r) < 1, `${at}: the pair fills the row`);
      assert.ok(Math.abs(m.spent.l - m.sell.r - 16) < 1, `${at}: 16px gutter (${m.spent.l - m.sell.r})`);
      // wide_v2 L (23 Dec 2026): two thirds and one third, no longer half each.
      assert.ok(Math.abs(m.sell.w - 2 * m.spent.w) < 1 && Math.abs(m.sell.h - m.spent.h) < 1 && Math.abs(m.sell.t - m.spent.t) < 1, `${at}: two thirds and one third, one height`);
      assert.ok(!m.th.includes("Person"), `${at}: no Person column on the rail`);
      const names = m.lines.map((l) => l.text);
      assert.ok(names.includes("Esi Owusu"), `: person line on Home (${names})`);
      assert.equal(m.supplierRow.split("Kofi Wholesale").length - 1, 1, `: the supplier once on Home (${m.supplierRow})`);
      for (const line of m.lines) assert.ok(line.visible && line.size === "17px" && line.color !== "rgb(15, 23, 42)", `${at}: ${line.text} grey 17px`);
      assert.ok(m.cellsFit, `${at}: no clipped amount on Home`);

      await app.click("^Today’s transactions");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-home-transactions]") && !!document.querySelector("tr[data-row-kind=credit] td[data-cell=what]")`), `${at}: 24’s table`);
      await sleep(600);
      const p = await app.evaluate(MEASURE);
      assert.ok(p.scrollWidth <= p.innerWidth, `${at}: 24 no sideways scroll`);
      assert.equal(p.supplierRow.split("Kofi Wholesale").length - 1, 1, `: 24 shows the supplier once (${p.supplierRow})`);
      assert.ok(p.cellsFit, `${at}: no clipped amount on 24`);
    }
  });
});
