import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. Owed with 30 open debts in real Edge at 340 and 1280 (owner 25 Dec 2026): the chips and the line under
// the title (wide only) count ALL the debts from the first moment, and a filter lists its people from all of them. The rows
// that show follow rules_global.list_limit: 5 at first, 5 more each tap. The rule itself: tests/owedCounts.test.js.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// Largest balance first: 13 with no hurry, then 5 due soon (today to 4 days ahead), then 12 late, so that most of the late
// people are past row 25. The due dates are days of the browser's own clock.
const SEED = `await setPreference("posSetupCompleted", true);
const dayOf = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
for (let i = 0; i < 30; i += 1) {
  const days = i < 13 ? 20 : i < 18 ? i - 13 : 17 - i;
  await recordCreditSale({ name: "Person " + String(i).padStart(2, "0"), phone: "", amountPesewas: 100000 - i * 1000, dueDate: dayOf(days), now: Date.now() - 86400000 * 40 });
}`;

const READ = `(() => {
  const tiles = [...document.querySelectorAll("main [data-owed-tiles] [role=tab]")];
  const counts = tiles.map((tile) => tile.querySelector("[data-owed-filter-count]")?.textContent.trim() ?? "");
  const rows = document.querySelectorAll("main [data-owed-person]").length;
  if (tiles.length !== 3 || counts.some((count) => !count) || !rows) return null;
  return {
    counts, rows,
    line: document.querySelector("main [data-owed-count]")?.textContent ?? null,
    chosen: tiles.find((tile) => tile.getAttribute("aria-selected") === "true")?.getAttribute("aria-label"),
    more: !!document.querySelector("main [data-show-more]"),
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

const choose = async (app, label) => {
  await app.evaluate(`[...document.querySelectorAll("main [data-owed-tiles] [role=tab]")].find((tile) => tile.getAttribute("aria-label") === ${JSON.stringify(label)}).click(), true`);
  return waitFor(() => app.evaluate(`(() => { const m = ${READ}; return m?.chosen === ${JSON.stringify(label)} ? m : null; })()`), `${label} chosen`);
};
// Taps Show more until it is gone; the number of rows after each step.
const steps = async (app, first) => {
  const seen = [first.rows];
  for (let now = first; now.more && seen.length < 12;) {
    await app.evaluate(`document.querySelector("main [data-show-more]").click(), true`);
    now = await waitFor(() => app.evaluate(`(() => { const m = ${READ}; return m && m.rows > ${now.rows} ? m : null; })()`), `more than ${now.rows} rows`);
    seen.push(now.rows);
  }
  return seen;
};

test("Owed with 30 debts at 340 and 1280: 30, 12 and 5 on first open; Late lists all 12", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { thirty: SEED }, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = `${width}px`;
      const wide = width >= 768;
      await app.open("thirty", width, height);
      await app.tab("Owed");
      const check = (m, when) => {
        assert.deepEqual(m.counts, ["30", "12", "5"], `${at} ${when}: the chips`);
        assert.equal(m.line, wide ? "30 people · 12 late" : null, `${at} ${when}: the line under the title (wide only)`);
        assert.equal(m.overflow, false, `${at} ${when}: no sideways scroll`);
      };
      // The first counts that are drawn, before any tap.
      const first = await waitFor(() => app.evaluate(READ), `${at}: the Owed list`);
      check(first, "first open");
      assert.deepEqual(await steps(app, first), [5, 10, 15, 20, 25, 30], `${at} All: Show more goes past 25 to everybody`);
      const late = await choose(app, "Late");
      check(late, "Late");
      assert.deepEqual(await steps(app, late), [5, 10, 12], `${at} Late: all 12, then no Show more`);
      const soon = await choose(app, "Due soon");
      check(soon, "Due soon");
      assert.deepEqual([soon.rows, soon.more], [5, false], `${at} Due soon: all 5, no Show more`);
    }
  });
});
