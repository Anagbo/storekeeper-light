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

const SELL = { sell: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500, stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 1000 } });
  await createProduct({ name: "Soap" });` };

const box = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, t: r.top }; })()`;
const MAIN = "[role=dialog] [data-look=main]";
// The room inside the wide dialog around the main button (its own padding taken off).
const DIALOG_ROOM = `(() => { const el = document.querySelector("${MAIN}").closest("[data-wide-dialog]"); if (!el) return null; const cs = getComputedStyle(el); return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); })()`;
const LESS = "[data-sale-line] button[aria-label^=Less]";
const MORE = "[data-sale-line] button[aria-label^=More]";

test("C2a 7 at 768 and 1280: Save price and Add fill their dialog; the stock note goes under Less and More", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SELL, env: ENV }, async (app) => {
    for (const width of [768, 1280]) {
      await app.open("sell", width, 900);
      await app.sellByAmount();
      await app.steps(["Sell with items"]);
      for (const [tile, at] of [["Soap", "Save price"], ["Bread", "Add"]]) {
        await app.evaluate(`document.querySelector("[data-item-tile=${tile}]").click()`);
        // Wiring 20 TAP ADDS ONE: a whole-number tile adds one at once; How many? opens from the quantity of its line.
        if (tile === "Bread") await waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-sale-line] button[aria-label^=Quantity]"); if (!b) return false; b.click(); return true; })()`), `${width}: the quantity of the Bread line`);
        await waitFor(() => app.evaluate(`!!document.querySelector("${MAIN}")`), `${width}: ${at}`);
        await sleep(300);
        const button = await app.evaluate(box(MAIN));
        // sweep_30b point 33: "wide dialogs: every button full width, main button first" (before: 240px at most).
        const room = await app.evaluate(DIALOG_ROOM);
        assert.ok(room && Math.abs(button.w - room) <= 1 && button.h >= 48, `${width}: ${at} ${button.w}x${button.h} in a dialog with ${room}px of room`);
        if (tile === "Soap") await app.click("^Back$");
        else await app.evaluate(`document.querySelector("${MAIN}").click()`);
        await sleep(500);
      }
      await waitFor(() => app.evaluate(box(MORE)), `${width}: the Bread line`);
      const before = await app.evaluate(box(MORE));
      assert.equal(await app.evaluate(box("[data-over-stock]")), null, `${width}: one Bread is in stock`);
      await app.evaluate(`document.querySelector("${MORE}").click()`);
      await waitFor(() => app.evaluate(box("[data-over-stock]")), `${width}: the stock note`);
      await sleep(500);
      const after = await app.evaluate(box(MORE));
      const note = await app.evaluate(box("[data-over-stock]"));
      assert.equal(after.t, before.t, `${width}: More does not move`);
      assert.ok(note.t >= after.t + after.h, `${width}: the note is under the controls`);
      for (const control of [after, await app.evaluate(box(LESS))]) assert.ok(control.w >= 48 && control.h >= 48 && control.w <= 240, `${width}: ${control.w}x${control.h}`);
    }
  });
});

const TABLE = `(() => {
  const th = [...document.querySelectorAll("thead th")].at(-1);
  const tops = new Set(); const walker = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { const range = document.createRange(); range.selectNodeContents(n); for (const box of range.getClientRects()) if (box.width > 0) tops.add(Math.round(box.top / 4)); }
  const row = document.querySelector("tr[data-row-kind=credit] td[data-cell=what]");
  return { header: th.textContent, lines: tops.size, row: row.innerText, scroll: document.documentElement.scrollWidth <= innerWidth };
})()`;

const PANE = `[...document.querySelectorAll("[data-owed-detail] [data-debtor-pane] button")].map((b) => ({ text: b.textContent.trim(), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, fits: b.scrollWidth <= b.clientWidth + 0.5 })).filter((b) => /^(Edit contact|Correct balance|Show .* the record|Receipt for .* payment|Copy receipt)$/.test(b.text))`;

test("C2a 1 to 3 at 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [768, 1280]) {
      for (const screen of ["22", "24"]) {
        const at = `${screen} at ${width}`;
        await app.open("c2a", width, 900);
        // The app opens on Sell (layout_v2 point 2, wide too: point 13); Home is the sidebar's Home row.
        await app.toHome();
        await app.shows("^Collect|^Sell");
        if (screen === "24") await app.click("^Today’s transactions");
        // 22 has its table inside the Home section; 24 has it without that section.
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-home-transactions]") === ${screen === "22"} && !!document.querySelector("tr[data-row-kind=credit] td[data-cell=what]")`), `${at}: the credit row`);
        await sleep(700);
        const table = await app.evaluate(TABLE);
        assert.equal(table.header, "Given on credit", at);
        assert.ok(table.lines <= 2 && table.scroll, `${at}: header on ${table.lines} lines`);
        // The sidebar layout keeps its Person column, which is outside the What cell.
        assert.equal(table.row.match(/Kofi Wholesale/g).length, 1, `${at}: supplier once (${table.row})`);
      }
      await app.open("c2a", width, 900);
      await app.steps(["^Owed$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-detail] [data-balance-receipt]")`), `${width}: the pane`);
      await sleep(300);
      const buttons = await app.evaluate(PANE);
      assert.equal(buttons.length, 5, `${width}: Edit contact, Correct balance, the record, the receipt, Copy`);
      // WIDE PERSON GRID: the five fill the narrow rail pane at 768, and are one 200px column each at 1280.
      assert.ok(buttons.every((b) => width === 1280 ? Math.abs(b.w - 200) <= 0.5 : b.w > 240), `${width}: ${buttons.map((b) => Math.round(b.w))}`);
      for (const b of buttons) assert.ok(b.h >= 48 && b.fits, `${width}: ${b.text} ${b.w}x${b.h}`);
    }
  });
});
