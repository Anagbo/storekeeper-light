import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.back_button.bottom_rule, REASON LINE UNDER THE MAIN BUTTON (14 Dec 2026), real Edge at 340,
// 360 and 393 on 19 A little at a time with the amount empty: “Enter an amount” sits directly under Save plan,
// in the main button’s column, inside the pinned row, in view; Back’s column has nothing under it.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const MEASURE = `(() => {
  const row = document.querySelector("[data-pos-bottom-row]");
  const back = row && [...row.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Back");
  const main = row && [...row.querySelectorAll("button[data-look='main']")][0];
  const hint = row && row.querySelector("[data-save-hint]");
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  return {
    row: row && box(row), back: back && box(back), main: main && box(main), hint: hint && box(hint),
    hintText: hint ? hint.textContent.trim() : null, hintInRow: Boolean(hint && row.contains(hint)),
    describedBy: main ? main.getAttribute("aria-describedby") : null, hintId: hint ? hint.id : null,
    mainDisabled: main ? main.disabled : null, height: innerHeight, width: innerWidth,
    noSideScroll: document.documentElement.scrollWidth <= innerWidth
  };
})()`;

test("19 amount empty: the reason is under Save plan, not under Back (340, 360, 393)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 360, 393]) {
      await app.open("base", width, 640);
      await app.steps(["sell:amount", "^5$", "^Owe$", "^[AK]?Amoto", "^Next", "A little at a time"]);
      const m = await waitFor(async () => { const r = await app.evaluate(MEASURE); return r.hint && r; }, `${width}: the reason line`);
      await sleep(300);
      const at = `19 at ${width}`;
      assert.equal(m.hintText, "Enter an amount", `${at}: same words`);
      assert.ok(m.hintInRow && m.mainDisabled, `${at}: inside the pinned row, main button disabled`);
      assert.ok(Math.abs(m.hint.left - m.main.left) < 1.5 || m.hint.left >= m.main.left - 0.5, `${at}: starts at the main button’s column (${m.hint.left} vs ${m.main.left})`);
      assert.ok(m.hint.right <= m.main.right + 0.5 && m.hint.left >= m.main.left - 0.5, `${at}: inside the button’s width`);
      assert.ok(m.hint.top >= m.main.bottom - 0.5, `${at}: under the main button`);
      assert.ok(m.hint.left >= m.back.right, `${at}: nothing under Back`);
      assert.equal(m.describedBy, m.hintId, `${at}: the button is described by the line`);
      assert.ok(m.row.bottom <= m.height + 0.5 && m.hint.bottom <= m.height + 0.5 && m.row.top >= 0, `${at}: the whole row and its reason are in view (${m.row.top}-${m.row.bottom} of ${m.height})`);
      assert.ok(m.noSideScroll, `${at}: no sideways scroll`);
    }
  });
});
