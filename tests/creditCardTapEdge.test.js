import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { CARD_BUTTON } from "./helpers/cardButtons.js";
import { credit, has, press, sees, shopWith } from "./helpers/edgeReturns.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier, real Edge. On a person's page (29, phone) and in the Debtors pane (wide) only a card with a sale behind
// it is a button: 48px or more, it opens 30. A debt added by hand is not tappable at all: no button, no role, no
// tabindex, no pointer. CARD_SHOTS_DIR=<folder> keeps a picture of each.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.CARD_SHOTS_DIR ?? "";
const SEEDS = {
  both: `${shopWith(1, 2)} ${credit("Yaw Mensah")}
  const { recordManualDebt } = await import("./src/db/debtLedger.js");
  await recordManualDebt({ customerId: (await db.debts.get(debtId)).customerId, name: "Yaw Mensah", amountPesewas: 4000, note: "School fees" });`
};

const CARDS = `[...document.querySelectorAll("[data-credit-row]")].map((card) => {
  const open = card.querySelector("${CARD_BUTTON}");
  const all = [card, ...card.querySelectorAll("*")];
  return {
    byHand: card.textContent.includes("School fees"),
    open: Boolean(open),
    height: open?.getBoundingClientRect().height ?? 0,
    covers: Boolean(open) && Math.abs(open.getBoundingClientRect().width - card.getBoundingClientRect().width) < 0.5,
    controls: card.closest("button, a, [role=button]") ? 1 : card.querySelectorAll("button, a, [role=button]").length,
    marked: all.some((el) => el.hasAttribute("role") || el.hasAttribute("tabindex")),
    pointer: all.some((el) => getComputedStyle(el).cursor === "pointer")
  };
})`;

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await app.evaluate(`document.querySelector("[data-credit-row]").scrollIntoView({ block: "start" })`);
  await sleep(200);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

for (const [screen, width, height] of [["the person’s page", 340, 667], ["the Debtors pane", 1280, 800]]) {
  test(`${screen} at ${width}: a credit-sale card is a button of 48px or more that opens 30; a debt added by hand is not one`, { skip, timeout: 120_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      await app.open("both", width, height);
      await app.steps(["^Owed$"]);
      if (width < 768) await press(app, "[data-person-open]");
      await sees(app, CARD_BUTTON);
      await sleep(300);
      await shoot(app, `debtor-cards-${width}`);
      const cards = await app.evaluate(CARDS);
      assert.equal(cards.length, 2, "one card for the sale, one for the debt added by hand");
      const sale = cards.find((card) => !card.byHand);
      const byHand = cards.find((card) => card.byHand);
      assert.ok(sale.open && sale.covers && sale.height >= 48, `the sale’s card is a button over the whole card, 48px or more (${JSON.stringify(sale)})`);
      assert.deepEqual([byHand.open, byHand.controls, byHand.marked, byHand.pointer], [false, 0, false, false], "added by hand: no button, no role, no tabindex, no pointer");
      await app.evaluate(`[...document.querySelectorAll("[data-credit-row]")].find((card) => card.textContent.includes("School fees")).click()`);
      await sleep(500);
      assert.equal(await has(app, "[data-credit-lines]"), false, "a tap on it opens nothing");
      await press(app, CARD_BUTTON);
      await waitFor(() => has(app, "[data-credit-lines]"), "30 in its credit view");
    });
  });
}
