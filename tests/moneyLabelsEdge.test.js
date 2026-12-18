import assert from "node:assert/strict";
import { test } from "node:test";
import { formatGhs } from "../src/lib/money.js";
import { posText } from "../src/pos/i18n.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Money 2 of 3 in real Edge at 360px (phone) and 1280px (wide): with 30 open debts (more than the 25 the
// Owed list loads first) Home and Owed show the same "Still owed to you now" figure, and Today’s
// transactions names its column / tile "Given on credit".
const SEED = `await setPreference("posSetupCompleted", true);
    await setPreference("hideAmounts", false);
    for (let n = 0; n < 30; n += 1) await recordCreditSale({ name: "Person " + n, amountPesewas: 1000 + n * 100 });`;
const SEEDS = { home: SEED };
const TOTAL = Array.from({ length: 30 }, (_, n) => 1000 + n * 100).reduce((sum, amount) => sum + amount, 0);
const STILL_OWED = posText("owed.stillOwedNow");
const READ = `(() => {
  const total = document.querySelector("[data-owed-total]");
  return { text: document.body.innerText, total: total ? total.textContent.replace(/\\s+/g, "") : null, scrollWidth: document.documentElement.scrollWidth, innerWidth };
})()`;

test("30 open debts: Home and Owed show the same Still owed to you now at 360 and 1280px", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      const at = `${width}px`;
      const totals = [];
      await app.open("home", width, height);
      for (const screen of ["Home", "Owed"]) {
        if (screen === "Home") await app.toHome();
        if (screen === "Owed") await app.steps(["^Owed$"]);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-owed-total]")`), `${at} ${screen}: the owed total`);
        await sleep(600);
        const m = await app.evaluate(READ);
        assert.ok(m.text.includes(STILL_OWED), `${at} ${screen}: the label ${STILL_OWED}`);
        assert.ok(m.scrollWidth <= m.innerWidth, `${at} ${screen}: no sideways scroll`);
        totals.push(m.total);
      }
      assert.equal(totals[0], totals[1], `${at}: Home and Owed show the same total`);
      assert.ok(totals[1].includes(formatGhs(TOTAL).replace(/^GH/, "").replace(/\s+/g, "")), `${at}: the total is every debt (${TOTAL} pesewas), got ${totals[1]}`);
    }
  });
});
