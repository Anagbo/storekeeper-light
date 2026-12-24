import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Owner decision 12 Dec 2026 (phone test 1), in real Edge at 340px: Sugar sold with a cost (profit 0.50),
// Bread sold with none and 7 typed sales. Add cost on Bread from Profit details, 4.00, Save, back to My
// money: the card reads 1.50 and "Profit counts 2 of 9 sales lines", and the sheet lists Bread under
// Counted with Profit counted 1.50.
const SEEDS = {
  owner: `await setPreference("posSetupCompleted", true);
  const sugar = await createProduct({ name: "Sugar", pricePesewas: 550, costPricePesewas: 500 });
  const bread = await createProduct({ name: "Bread", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 550, saleItems: [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 550 }] });
  await recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }] });
  for (const amountPesewas of [200, 200, 200, 200, 200, 200, 500]) await recordCashSale({ amountPesewas });`
};

const SHEET = `document.querySelector("[data-profit-details-sheet] [role=dialog]")`;
const PAGE = `(() => ({
  counts: document.querySelector("[data-profit-counts]")?.textContent.replace(/\\s+/g, " ").trim() ?? null,
  card: document.querySelector("[data-card=profit]")?.textContent.replace(/\\s+/g, " ").trim() ?? null,
  sheet: ${SHEET}?.innerText ?? null,
  innerWidth, scrollWidth: document.documentElement.scrollWidth
}))()`;

test("Edge 340px: Add cost on Bread from Profit details counts the earlier Bread sale (1.50, 2 of 9)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("owner", 340, 740);
    await app.menuRow("My money");
    const before = await waitFor(async () => {
      const page = await app.evaluate(PAGE);
      return page.counts && page;
    }, "the Profit counts line");
    assert.equal(before.counts, "Profit counts 1 of 9 sales lines");
    assert.match(before.card, /0\.50/);

    await app.click("^Profit counts 1 of 9 sales lines$");
    await waitFor(() => app.evaluate(`/Bread/.test(${SHEET}?.innerText ?? "")`), "the sheet with Bread not counted");
    await app.click("^Add cost: Bread$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-cost-field] input")`), "the Bread item screen");
    await app.evaluate(`document.querySelector("[data-cost-field] input").focus(), true`);
    await app.type("4.00");
    await sleep(200);
    await app.click("^Save$"); // not "^Save": the header's sync indicator is named "Saved on this device"
    // Saved: the item form is gone (its own Back button is on screen until then).
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-profit-counts]") || (!document.querySelector("[data-cost-field] input") && [...document.querySelectorAll("button")].some((b) => /^Back$/.test(b.textContent.trim()) && b.offsetParent))`), "saved");
    // Back to My money if Save left us on the item list.
    if (!(await app.evaluate(`!!document.querySelector("[data-profit-counts]")`))) await app.menuRow("My money");

    const after = await waitFor(async () => {
      const page = await app.evaluate(PAGE);
      return page.counts === "Profit counts 2 of 9 sales lines" && page;
    }, "the card after the cost was added");
    assert.match(after.card, /1\.50/);
    assert.ok(after.scrollWidth <= after.innerWidth, "no sideways scroll");

    await app.click("^Profit counts 2 of 9 sales lines$");
    const sheet = await waitFor(() => app.evaluate(`${SHEET}?.innerText ?? false`), "the sheet again");
    const counted = sheet.split(/Not counted/)[0];
    assert.match(counted, /Bread\s+Quantity 1\s+Sold (?:GH)?₵\s?5\.00\s+Paid for one (?:GH)?₵\s?4\.00/, "Bread is under Counted at 4.00 each");
    assert.match(sheet, /Profit counted\s*(?:GH)?₵\s?1\.50/);
    assert.doesNotMatch(sheet, /Cost not set/, "no item is left without a cost");
  });
});
