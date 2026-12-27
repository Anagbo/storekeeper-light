import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, checkBar, readSell, sellSeed } from "./helpers/sellBar.js";

// layout_v2 point 7 THE BAR (V2-2), real Edge at 340x667 and 360x740. On the Sell tab roots (20 and the phone 15) the
// bar replaces the Next bar: 88px directly above the tab bar, white with the top hairline; a 13px line above the
// full-width Next · {total} (today's label, handler and disabled state, it opens 55). The line is the summary (the
// item count) that opens the existing sale sheet, or with nothing in the sale Next's reason. No Back on a tab root.
// 20 and 15 have the same shape (wiring 20 SUMMARY ABOVE NEXT, wiring 15 SAME NEXT BAR AS ITEMS).
const SEEDS = { shop: sellSeed(12) };
const skip = !browser && "no browser";
const SIZES = [[340, 667], [360, 740]];
// layout_v2 point 8 step b (V2-3): Next opens 55 as a sheet over Sell, a dialog named Review and pay (Sell's own
// hidden heading stays below it).
const OPENS_55 = `document.querySelector("[data-charge-sheet] h2")?.textContent === "Review and charge"`;

const openSell = async (app, width, height) => {
  await app.open("shop", width, height);
  await app.toSell();
  await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 4 && !!document.querySelector("[data-sell-bar]")`), "20 with its bar");
};

test("20: the bar, empty and with 3 items; the summary opens the sale sheet; Next opens 55 (340x667, 360x740)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}x${height}`;
      await openSell(app, width, height);
      const empty = await readSell(app);
      checkBar(empty, `${at} empty`);
      assert.deepEqual(empty.heading, [{ text: "Sell with items", visible: false }], `${at}: no title row; the heading is there for a screen reader`);
      assert.equal(empty.summary, null, `${at}: nothing in the sale, no summary`);
      assert.ok(empty.next.disabled && /^Next · (?<!GH)₵0\.00$/.test(empty.next.text), `${at}: Next disabled (${empty.next.text})`);
      assert.deepEqual([empty.reason?.text, empty.reason?.inBar], ["Add an item to continue.", true], `${at}: its reason line, inside the bar`);
      assert.ok(empty.reason.bottom <= empty.bar.bottom && empty.reason.top >= empty.bar.top, `${at}: the reason fits in the bar`);

      for (const name of ["Item 01", "Item 02", "Item 03"]) await addItem(app, name);
      const three = await readSell(app);
      checkBar(three, `${at} 3 items`);
      assert.equal(three.summary?.name, "Show this sale", `${at}: the summary is the existing button`);
      // SUMMARY ABOVE NEXT: the count words on the 13px line, the total in Next · {total} under it.
      assert.equal(three.summary.text, "3 items in this sale", `${at}: the item count`);
      assert.ok(!three.summary.cut, `${at}: the summary's words are whole (${JSON.stringify(three.summary)})`);
      assert.ok(three.summary.left >= 0 && three.summary.right <= width && three.summary.bottom <= three.next.top + 0.5, `${at}: the summary is above Next`);
      assert.equal(three.reason?.text, "3 items in this sale", `${at}: and Next's description`);
      assert.ok(!three.next.disabled && /^Next · (?<!GH)₵15\.00$/.test(three.next.text), `${at}: Next · 15.00`);

      await app.click("^Show this sale$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-sheet]")`), `${at}: the sale sheet`);
      const open = await readSell(app);
      assert.ok(open.sheet && open.bar, `${at}: the sheet is open over the tiles, the bar stays`);
      assert.match(await app.evaluate(`document.querySelector("[data-sale-sheet]").innerText`), /This sale[\s\S]*Remove Item 01|This sale/, `${at}: This sale`);
      await app.click("^Close$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-sale-sheet]")`), `${at}: closed`);

      await app.click("^Next · ");
      await waitFor(() => app.evaluate(OPENS_55), `${at}: Next opens 55`);
    }
  });
});

test("20: with the sale empty the summary is not there; removing the last line in the sheet takes it away", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await openSell(app, 340, 667);
    await addItem(app, "Item 01");
    await app.click("^Show this sale$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-sheet]")`), "the sheet");
    await app.click("^Remove Item 01$");
    await waitFor(() => app.evaluate(`!document.querySelector("[data-sale-sheet]") && !document.querySelector("[data-sale-summary]")`), "sheet and summary gone");
    const s = await readSell(app);
    checkBar(s, "emptied");
    assert.equal(s.reason?.text, "Add an item to continue.");
  });
});

test("15 (Amount): the same bar; empty with its reason above Next, then Next · {amount}; no Back (340x667, 360x740)", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}x${height} 15`;
      await app.open("shop", width, height);
      await app.sellByAmount();
      const empty = await readSell(app);
      checkBar(empty, `${at} empty`);
      assert.ok(empty.next.disabled && /^Next · (?<!GH)₵0\.00$/.test(empty.next.text), `${at}: Next disabled`);
      assert.deepEqual([empty.reason?.text, empty.reason?.inBar], ["Type an amount first.", true], `${at}: its reason in the bar`);
      assert.deepEqual(empty.heading, [{ text: "Sell", visible: false }], `${at}: no title row; the heading is there for a screen reader`);
      for (const key of ["^1$", "^2$"]) { await app.click(key); await sleep(80); }
      const typed = await readSell(app);
      checkBar(typed, `${at} 12`);
      assert.ok(!typed.next.disabled && /^Next · (?<!GH)₵12\.00$/.test(typed.next.text), `${at}: Next · 12.00 (${typed.next.text})`);
      assert.equal(typed.reason, null, `${at}: no reason while Next is on`);
      await app.click("^Next · ");
      await waitFor(() => app.evaluate(OPENS_55), `${at}: Next opens 55`);
    }
  });
});
