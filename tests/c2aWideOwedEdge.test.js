import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// C2a items 1 to 3, real Edge at 768 and 1280: the "Given on credit" header, the Owed pane's buttons and the
// stock-on-credit row that names its supplier once.

const SEEDS = { c2a: `await setPreference("posSetupCompleted", true); await setPreference("hideAmounts", false);
  const { recordDebtPayment } = await import("./src/db/debts.js");
  const { debtId } = await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 2000000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 5 });
  await recordDebtPayment({ debtId, amountPesewas: 1234500, paymentMethod: "cash" });
  await recordExpense({ amountPesewas: 1234500, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale" }, paidWith: "cash", payBy: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });` };

const TABLE = `(() => {
  const th = [...document.querySelectorAll("thead th")].at(-1);
  const tops = new Set(); const walker = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { const range = document.createRange(); range.selectNodeContents(n); for (const box of range.getClientRects()) if (box.width > 0) tops.add(Math.round(box.top / 4)); }
  const row = document.querySelector("tr[data-row-kind=credit] td[data-cell=what]");
  return { header: th.textContent, lines: tops.size, row: row.innerText, scroll: document.documentElement.scrollWidth <= innerWidth };
})()`;

const PANE = `[...document.querySelectorAll("[data-owed-detail] [data-row=debtor-secondary] button, [data-owed-detail] [data-row=debtor-receipt] button")].map((b) => ({ text: b.textContent.trim(), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, fits: b.scrollWidth <= b.clientWidth + 0.5 }))`;

test("C2a 1 to 3 at 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [768, 1280]) {
      for (const screen of ["22", "24"]) {
        const at = `${screen} at ${width}`;
        await app.open("c2a", width, 900);
        await app.shows("^Collect|^Sell");
        if (screen === "24") await app.click("^Today’s transactions");
        await sleep(700);
        const table = await app.evaluate(TABLE);
        assert.equal(table.header, "Given on credit", at);
        assert.ok(table.lines <= 2 && table.scroll, `${at}: header on ${table.lines} lines`);
        // The sidebar layout keeps its Person column, which is outside the What cell.
        assert.equal(table.row.match(/Kofi Wholesale/g).length, 1, `${at}: supplier once (${table.row})`);
      }
      await app.open("c2a", width, 900);
      await app.steps(["^Owed$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-row=debtor-receipt]")`), `${width}: the pane`);
      await sleep(300);
      const buttons = await app.evaluate(PANE);
      assert.equal(buttons.length, 5, `${width}: Edit contact, Correct balance, the record, the receipt, Copy`);
      for (const b of buttons) assert.ok(b.w <= 240 && b.h >= 48 && b.fits, `${width}: ${b.text} ${b.w}x${b.h}`);
    }
  });
});
