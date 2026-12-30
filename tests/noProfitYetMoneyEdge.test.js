import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { GOOD_LAYOUT, layoutOf, openWalk, SIZES, sizeName } from "./helpers/roleWalk.js";
import { picture } from "./helpers/viewerShopsApp.js";

// My money of an owner at every size: No profit yet, and the card with its amount when stock was bought. The rule:
// noProfitYet.test.js. The viewer's Home: noProfitYetHomeEdge.test.js. Pictures: $env:VIEWER_PICTURES = "<folder>".
const seed = (bought) => `
  await openFreshShop();
  const { saveHideAmounts } = await import("./src/db/preferences.js");
  await saveHideAmounts(false);
  await recordCashSale({ amountPesewas: 1_250_000, attemptId: "sale-1" });
  await recordExpense({ amountPesewas: 2_500, paidAmountPesewas: 2_500, paidWith: "cash", category: "transport" });
  ${bought ? `await recordExpense({ amountPesewas: 90_000, paidAmountPesewas: 90_000, paidWith: "cash", category: "stock" });` : ""}`;
const CARD = `(() => {
  const card = document.querySelector("[data-profit-view=estimated]");
  if (!card) return null;
  card.scrollIntoView({ block: "center" });
  const lines = [...card.querySelectorAll("p")];
  return { lines: lines.map((line) => line.textContent), small: lines.some((line) => parseFloat(getComputedStyle(line).fontSize) < 17), cut: lines.some((line) => line.scrollWidth > line.clientWidth + 1) };
})()`;

test("My money: only the words when nothing was bought, the amount and its line when stock was bought, whole at every size", { skip: !browser, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { bare: seed(false), bought: seed(true) } }, async (app) => {
    for (const [name, lines] of [
      ["bare", ["Estimated profit", "No profit yet. Add what you paid for your stock to see it."]],
      ["bought", ["Estimated profit", "₵11,575.00", "Sales ₵12,500.00 − stock ₵900.00 − other costs ₵25.00"]]
    ]) {
      for (const size of SIZES) {
        const where = `${name}, ${sizeName(size)}`;
        await openWalk(app, name, size);
        await app.tab("Money");
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-profit-view=estimated]")`), `the card, ${where}`);
        assert.deepEqual(await app.evaluate(CARD), { lines, small: false, cut: false }, where);
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
        if (name === "bare") await picture(app, `my-money-no-profit-${sizeName(size).replace(" ", "-")}`);
      }
    }
  });
});
