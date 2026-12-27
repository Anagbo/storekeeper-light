import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. rules_global.sheet_no_back, CANCEL (27 Dec 2026), real Edge at 340, 360, 393 and 1280: a form sheet or
// dialog with an X has no Cancel. Phone: its main button is as wide as the sheet less its padding, 56px. Wide: 160 to
// 240px, at the right. The X is 48px or more, is first in the focus order and closes it; with something typed it closes
// as Cancel did (none of these sheets has a leave question). Unlock has no main button: the 4th digit checks the PIN.
// Remove lock is a question and keeps both answers.
// SHOTS=<folder> saves Edit contact and Correct balance at 360x740 and Pay supplier at 340x667.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740], [393, 852], [1280, 800]];
const PICTURED = ["edit-contact 360x740", "correct-balance 360x740", "pay-supplier 340x667"];
const PIN = "4821";

const seeds = { shop: `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const { appDb } = await import("./src/db/appDb.js");
  const { loadAuth } = await import("./src/sync/auth.js");
  const shopId = await openFreshShop();
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await becomeRole(shopId, "owner");
  await loadAuth();
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 25000, now: Date.now() - 86400000 });
  await recordExpense({ amountPesewas: 1000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale", phone: "0244999888" }, paidWith: "cash" });
  const item = await createProduct({ name: "Bread", pricePesewas: 500, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: null } });
  await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 12000, unitCostPesewas: 300 }], now: Date.now() - 86400000 });
` };

// Not the Menu drawer, which is a dialog with an X too and stays open behind the Set and Unlock sheets.
const SHEET = `[...document.querySelectorAll('[role="dialog"]')].filter((el) => el.getClientRects().length && !el.closest("[data-account-sheet]") && el.querySelector("[data-sheet-header]")).at(-1)`;
const MEASURE = `(() => {
  const sheet = ${SHEET};
  if (!sheet) return null;
  const header = sheet.querySelector("[data-sheet-header]");
  const x = header.querySelector("button");
  const main = sheet.querySelector("[data-dialog-buttons] > button");
  const named = (el) => (el.getAttribute("aria-label") || el.textContent).trim();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  const focusable = [...sheet.querySelectorAll("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((el) => el.getClientRects().length && !el.disabled);
  return {
    main: main && box(main), header: box(header), x: box(x), xName: named(x), xFirst: focusable[0] === x, sheet: box(sheet),
    cancels: [...sheet.querySelectorAll("button, a, [role=button]")].filter((el) => /^Cancel$/i.test(named(el))).length,
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

test("a form sheet with an X has no Cancel: the main button takes the row, and the X closes it (340, 360, 393, 1280)", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const [width, height] of SIZES) {
      const wide = width >= 768;
      const is = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`).catch(() => false), `${width}px: ${what}`);
      const click = (selector, what) => is(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.focus(); el.click(); return true; })()`, what);
      const lockRow = async (row) => {
        if (!wide) await app.openMenu();
        await click(wide ? `[data-side-lock="${row}"]` : `[data-account-row="${row}"]`, `the ${row} row`);
      };
      const typePin = async (id, pin) => {
        await is(`(() => { const input = document.getElementById("${id}"); if (!input || input.disabled) return false; input.focus(); return document.activeElement === input; })()`, id);
        await app.type(pin);
      };

      // Measures the open sheet, types into it, and closes it with the X.
      const check = async (name, { typed = "1", main = true } = {}) => {
        const at = `${name} ${width}x${height}`;
        await is(SHEET, `${name} opens`);
        await sleep(400);
        const m = await app.evaluate(MEASURE);
        if (SHOTS && PICTURED.includes(at)) {
          mkdirSync(SHOTS, { recursive: true });
          const { data } = await app.send("Page.captureScreenshot", { format: "png" });
          writeFileSync(join(SHOTS, `sheetnocancel-${name}-${width}x${height}.png`), Buffer.from(data, "base64"));
        }
        console.log(`${at}: main ${m.main ? `${m.main.width} x ${m.main.height}` : "none"}, X ${m.x.width} x ${m.x.height}`);
        assert.equal(m.cancels, 0, `${at}: no element named Cancel`);
        assert.equal(Boolean(m.main), main, `${at}: the main button`);
        if (main) {
          assert.ok(Math.abs(m.main.height - 56) < 0.6, `${at}: main button 56px (${m.main.height})`);
          assert.ok(Math.abs(m.main.right - m.header.right) <= 1, `${at}: the main button ends at the right of the sheet`);
          if (wide) assert.ok(m.main.width >= 160 && m.main.width <= 240.5, `${at}: 160 to 240px (${m.main.width})`);
          else {
            assert.ok(Math.abs(m.main.width - m.header.width) <= 1, `${at}: full width (${m.main.width} of ${m.header.width})`);
            assert.ok(Math.abs((m.main.left - m.sheet.left) - (m.sheet.right - m.main.right)) <= 1, `${at}: the same space on both sides`);
          }
        }
        assert.ok(m.x.width >= 47.5 && m.x.height >= 47.5, `${at}: the X is 48px or more`);
        // 54's X is named "Close balance correction".
        assert.match(m.xName, /^Close/, `${at}: the X is named Close`);
        assert.equal(m.xFirst, true, `${at}: the X is first in focus order`);
        assert.equal(m.overflow, false, `${at}: nothing overflows`);

        await is(`(() => { const field = (${SHEET}).querySelector("input:not([disabled])"); field?.focus(); return !!field && document.activeElement === field; })()`, `${name}: a field`);
        await app.type(typed);
        await app.evaluate(`(${SHEET}).querySelector("[data-sheet-header] button").click(), true`);
        await is(`!(${SHEET})`, `${name}: the X closed it`);
        assert.equal(await app.evaluate(`!!document.getElementById("leave-draft-question")`), false, `${at}: no leave question`);
      };

      await app.open("shop", width, height);
      await is(`document.querySelector("[data-tab-bar], [data-side-nav]")`, "the app has started");

      await app.steps(["^Owed$"]);
      if (!wide) await app.click("^Open Ama");
      await app.click("^Edit contact");
      await check("edit-contact");
      await app.click("^Correct balance");
      await check("correct-balance");

      await app.tab("Money");
      await app.click("You owe suppliers");
      await app.click("^Edit Kofi");
      await check("edit-supplier");
      await app.click("^Pay Kofi");
      await check("pay-supplier");

      await app.tab("Items");
      await app.click("^Bread");
      await app.click("^Deliveries$");
      await click("[data-correct-delivery]", "Correct");
      await check("correct-delivery");

      await lockRow("lock");
      await check("set-pin", { typed: "48" });
      await lockRow("lock");
      await typePin("owner-lock-pin", PIN);
      await typePin("owner-lock-pin-again", PIN);
      await app.click("^Save and lock$");
      await is(`!(${SHEET}) && document.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "locked");
      await lockRow("unlock");
      await check("unlock", { typed: "48", main: false });
      await lockRow("unlock");
      await typePin("owner-lock-pin", PIN);
      await is(`!(${SHEET}) && !document.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "unlocked");

      if (wide) await click('[data-side-row="SettingsProfitTools"]', "Settings");
      else await app.menuRow("Settings");
      await click('[data-lock-pin-open="change"]', "Change lock PIN");
      await check("change-pin", { typed: "48" });
      await click('[data-lock-pin-open="remove"]', "Remove lock PIN");
      await is(SHEET, "the Remove question");
      assert.equal((await app.evaluate(MEASURE)).cancels, 1, `${width}px: Remove lock keeps its Cancel`);
      // Removed for good: a PIN left here would be there at the next width, and Lock would lock with no Set sheet.
      await typePin("owner-lock-your-pin", PIN);
      await click('[data-owner-lock-remove] button[type="submit"]', "Remove");
      await is(`!(${SHEET})`, "the PIN is removed");
    }
  });
});
