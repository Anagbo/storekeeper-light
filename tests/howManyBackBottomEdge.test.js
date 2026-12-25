import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 36, rules_global.back_button.bottom_rule (screen 38), real Edge: How many Rice? opened from Sell with
// items. Phone (340x640, 360x667, 393x852): Back is in the pinned bottom row to the left of “Add {n}”, both
// 56px on one line, the row 12px above the bottom edge (Edge has no safe-area inset; tolerance 1px) at the top
// and the end of the scroll, nothing hides under it, “Add 1,000” fits beside Back; Back returns to Sell with
// items with nothing added. 1280: the dialog over D9 keeps Back beside the title (no bottom row).

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 640], [360, 667], [393, 852]];
const TITLE = `(() => [...document.querySelectorAll("h1, h2")].some((h) => h.offsetParent && /^How many Rice\\?$/.test(h.textContent.trim())))()`;

const MEASURE = `(() => {
  const row = document.querySelector("[data-pos-bottom-row]");
  if (!row) return null;
  const area = document.querySelector("[data-page-area]");
  const label = (b) => b.textContent.replace(/\\s+/g, " ").trim();
  const back = [...row.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Back");
  const add = [...row.querySelectorAll("button")].find((b) => /^Add /.test(label(b)));
  const box = (b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, height: r.height, cut: b.scrollWidth > b.clientWidth + 1, text: label(b) }; };
  const backsOutside = [...document.querySelectorAll("main button")].filter((b) => b.offsetParent && b.getAttribute("aria-label") === "Back" && !row.contains(b)).length;
  const r = row.getBoundingClientRect();
  const lowest = Math.max(...[...row.querySelectorAll("*")].map((b) => b.getBoundingClientRect().bottom));
  const content = [...document.querySelectorAll("main > *")].filter((el) => !el.contains(row) && !row.contains(el) && el.offsetParent);
  const lastBottom = Math.max(0, ...content.map((el) => el.getBoundingClientRect().bottom));
  return { back: back && box(back), add: add && box(add), backsOutside, top: r.top, bottom: lowest, height: innerHeight, lastBottom, scrollWidth: document.documentElement.scrollWidth, innerWidth, atEnd: Math.ceil(area.scrollTop + area.clientHeight) >= area.scrollHeight - 1 };
})()`;

test("38 on the phone: Back to the left of Add {n} in the pinned bottom row", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `38 at ${width}x${height}`;
      await app.open("base", width, height);
      await app.toSell();
      // The tile adds one; 38 opens from the quantity of its line in the sale.
      await app.steps(["^Rice", "^Show this sale$", "^Quantity Rice$"]);
      await waitFor(() => app.evaluate(TITLE), `${at}: How many Rice?`);
      // The longest realistic label: Add 1,000.
      await app.steps(["^1$", "^0$", "^0$", "^0$"]);
      const m = await waitFor(async () => { const s = await app.evaluate(MEASURE); return s?.add && /1,?000/.test(s.add.text) ? s : false; }, `${at}: Add 1,000`);
      // The pad shows the count as typed (quantityText): “Add 1000”, with no thousands separator (unchanged).
      assert.match(m.add.text, /^Add 1,?000$/, `${at}: the label`);
      assert.ok(m.back, `${at}: Back is in the bottom row`);
      assert.equal(m.backsOutside, 0, `${at}: no Back left in the header`);
      assert.ok(m.back.right <= m.add.left, `${at}: Back is left of Add`);
      assert.ok(Math.abs(m.back.top - m.add.top) <= 1, `${at}: one line`);
      for (const name of ["back", "add"]) assert.ok(Math.abs(m[name].height - 56) <= 1, `${at}: ${name} is 56px (${m[name].height})`);
      assert.equal(m.add.cut, false, `${at}: Add 1,000 fits beside Back`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
      for (const scroll of ["0", "area.scrollHeight"]) {
        await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = ${scroll}; return true; })()`);
        await sleep(200);
        const s = await app.evaluate(MEASURE);
        assert.ok(Math.abs(s.height - s.bottom - 12) <= 1, `${at} scrolled to ${scroll}: the row is 12px above the bottom edge (${s.height - s.bottom}px)`);
        if (scroll !== "0") assert.ok(s.lastBottom <= s.top + 1, `${at}: nothing hides under the row at the end (${s.lastBottom} vs ${s.top})`);
      }
      // Back returns to Sell with items, nothing added.
      await app.click("^Back$");
      await waitFor(() => app.evaluate(`!(${TITLE}) && [...document.querySelectorAll("button")].some((b) => b.offsetParent && /^Rice/.test(b.getAttribute("aria-label") || ""))`), `${at}: back on Sell with items`);
      assert.equal(await app.evaluate(`document.querySelector('[data-item-tile="Rice"] [data-count-badge]')?.textContent`), "×1", `${at}: nothing was added`);
    }
  });
});

test("38 at 1280: the dialog over D9 keeps Back beside the title", { skip: SKIP, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("base", 1280, 800);
    await app.toSell();
    await app.steps(["^Rice", "^Quantity Rice$"]);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-wide-dialog]")`), "the 38 dialog");
    const s = await app.evaluate(`(() => {
      const dialog = document.querySelector("[data-wide-dialog]");
      const back = [...dialog.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Back");
      const title = [...dialog.querySelectorAll("h1")].find((h) => /How many Rice/.test(h.textContent));
      return { back: !!back, row: !!dialog.querySelector("[data-pos-bottom-row]"), sameLine: back && title ? Math.abs(back.getBoundingClientRect().top + back.offsetHeight / 2 - (title.getBoundingClientRect().top + title.offsetHeight / 2)) < 12 : false };
    })()`);
    assert.deepEqual(s, { back: true, row: false, sameLine: true });
  });
});
