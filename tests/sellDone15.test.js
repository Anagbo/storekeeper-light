import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { DISABLED_BG, DISABLED_TEXT } from "./helpers/softLook.js";
import { roleWeight } from "./helpers/weights.js";

// Wiring 15 (one path, ITEM 27), real Edge: Next · {total} is NOT pinned. It is the 60px solid green
// button at the end of the content (15 has no payment row; the method is chosen on 55); the keypad keys
// are 52px (62px elsewhere) and the page keeps room below Next so that, scrolled to the end, Next ends
// fully above the top of the fixed bottom bar (the raised Sell circle included). On the three tall
// screens Next is fully visible without scrolling; on the three short ones the screen scrolls. Nothing
// floats over the content. the Items | Amount switch sits under the header (sell_items_first 1; the "+ Add items" button is gone).
// The font is the machine's (Segoe UI on Windows), not a phone font.

// Tailwind 4 gives emerald-900 (the app's dark green) as oklch.
const GREEN = /^(oklch\(0\.378 0\.077 168\.94\)|rgb\(6, 78, 59\))$/;

const SEEDS = { base: `await setPreference("posSetupCompleted", true);` };

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const area = document.querySelector("[data-page-area]");
  const buttons = [...document.querySelectorAll("main button")];
  const done = buttons.find((b) => /^Next · /.test(b.textContent.trim()));
  const add = document.querySelector('[role="radiogroup"]');
  const keys = [...document.querySelectorAll("[data-amount-keypad] button")];
  const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  const cs = getComputedStyle(add);
  const lines = (() => { const tops = new Set(); const w = document.createTreeWalker(add, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) tops.add(Math.round(b.top / 4)); } return tops.size; })();
  // The fixed bottom bar: its highest point (the raised Sell circle), whatever the scroll.
  const bar = [...document.querySelectorAll("nav")].find((n) => getComputedStyle(n).position === "fixed" && n.getClientRects().length);
  const barTop = bar ? Math.min(...[bar, ...bar.querySelectorAll("*")].map((el) => el.getBoundingClientRect().top)) : innerHeight;
  // Anything fixed or sticky inside the page (a floating element); the bar and the header are outside main.
  const floating = [...document.querySelectorAll("main, main *")].filter((el) => ["fixed", "sticky"].includes(getComputedStyle(el).position)).map((el) => el.tagName);
  return {
    innerWidth, innerHeight,
    docScrollWidth: document.documentElement.scrollWidth,
    docScrollHeight: document.documentElement.scrollHeight,
    header: rect(document.querySelector("header")),
    area: { clientHeight: area.clientHeight, scrollHeight: area.scrollHeight },
    key: keys[4].getBoundingClientRect().height,
    keyGap: keys[3].getBoundingClientRect().top - keys[0].getBoundingClientRect().bottom,
    done: rect(done),
    doneBackground: getComputedStyle(done).backgroundColor,
    doneColor: getComputedStyle(done).color,
    doneDisabled: done.disabled,
    barTop, floating,
    add: { ...rect(add), text: add.textContent.trim(), overflow: add.scrollWidth > add.clientWidth, lines,
      border: cs.borderTopStyle + " " + cs.borderTopWidth + " " + cs.borderTopColor, radius: cs.borderTopLeftRadius, background: cs.backgroundColor, color: cs.color, weight: cs.fontWeight, underline: cs.textDecorationLine }
  };
})()`;

// [width, height, scrolls]: the three tall screens show Next without scrolling, the short ones scroll.
const SIZES = [[340, 640, true], [340, 667, true], [360, 667, true], [360, 740, false], [393, 800, false], [393, 852, false]];

test("15: Next is not pinned; at the end of the scroll it ends above the bottom bar; fully visible unscrolled on the tall screens (six sizes)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 400_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const report = [];
    for (const [width, height, scrolls] of SIZES) {
      const label = `${width}x${height}`;
      await app.open("base", width, height);
      await app.click("^Sell$");
      await app.shows("Sell by amount");
      await sleep(300);
      const top = await app.evaluate(MEASURE);
      assert.equal(top.innerWidth, width, `${label}: viewport`);
      assert.ok(top.docScrollWidth <= width, `${label}: no sideways scroll (${top.docScrollWidth})`);
      assert.ok(top.docScrollHeight <= height + 0.5, `${label}: the document never scrolls, only the page area (${top.docScrollHeight})`);
      assert.deepEqual(top.floating, [], `${label}: nothing sticky or fixed floats over the content`);
      // Keys: 52px on 15 with the usual 8px gap; Next: 60px, solid green.
      assert.ok(Math.abs(top.key - 52) < 0.5, `${label}: the keys are 52px (${top.key})`);
      assert.ok(Math.abs(top.keyGap - 8) < 0.5, `${label}: the key spacing is unchanged, 8px (${top.keyGap})`);
      assert.ok(Math.abs(top.done.height - 60) < 0.5, `${label}: Next is 60px (${top.done.height})`);
      // Point 15b (soft look run 3): with no amount Next is disabled, and a disabled primary is the one disabled
      // grey (#E2E8F0, text #64748B), never a faded green. Solid green is checked below, once an amount is typed.
      assert.equal(top.doneDisabled, true, `${label}: Next is disabled with no amount`);
      assert.deepEqual([top.doneBackground, top.doneColor], [DISABLED_BG, DISABLED_TEXT], `${label}: the disabled Next is the disabled grey`);
      assert.ok(top.done.left >= 0 && top.done.right <= width, `${label}: Next fits across`);
      // The page area scrolls exactly where the rule says: the tall screens do not.
      assert.equal(top.area.scrollHeight > top.area.clientHeight + 0.5, scrolls, `${label}: ${scrolls ? "scrolls" : "does not scroll"} (content ${top.area.scrollHeight} in ${top.area.clientHeight})`);
      if (!scrolls) assert.ok(top.done.bottom <= top.barTop + 0.5, `${label}: Next is fully visible above the bar without scrolling (Next ends ${top.done.bottom}, bar from ${top.barTop})`);
      // The Items | Amount switch (sell_items_first 1): 48px, directly under the header, inside the screen; no
      // "+ Add items" button below the keypad.
      assert.ok(Math.abs(top.add.height - 48) < 0.5, `${label}: the switch is 48px (${top.add.height})`);
      assert.ok(top.add.top >= top.header.bottom - 0.5 && top.add.top - top.header.bottom < 40, `${label}: the switch is directly under the header (${top.add.top} / ${top.header.bottom})`);
      assert.ok(top.add.left >= 0 && top.add.right <= width, `${label}: the switch fits across`);
      assert.equal(await app.evaluate(`[...document.querySelectorAll("main button")].some((b) => /Add items/.test(b.textContent))`), false, `${label}: no + Add items button`);

      // At the end of the scroll: Next ends above the top of the raised Sell button.
      await app.evaluate(`(() => { const a = document.querySelector("[data-page-area]"); a.scrollTop = a.scrollHeight; })()`);
      await sleep(200);
      const end = await app.evaluate(MEASURE);
      assert.ok(end.done.bottom <= end.barTop + 0.5, `${label}: at the end of the scroll Next ends above the bar (Next ends ${end.done.bottom}, bar from ${end.barTop})`);
      assert.ok(end.done.top >= end.header.bottom - 0.5, `${label}: at the end Next is below the header`);
      assert.deepEqual(end.floating, [], `${label}: at the end nothing floats over the content`);
      // The rule kept from before run 3: Next, the one primary on 15, is solid green once it can be used.
      await app.evaluate(`[...document.querySelectorAll("[data-amount-keypad] button")].find((b) => b.textContent.trim() === "5").click()`);
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("main button")].some((b) => /^Next · /.test(b.textContent.trim()) && !b.disabled)`), "Next enabled after typing 5");
      const typed = await app.evaluate(MEASURE);
      assert.match(typed.doneBackground, GREEN, `${label}: Next is solid green with an amount`);
      assert.ok(Math.abs(typed.done.height - 60) < 0.5, `${label}: Next is still 60px with an amount (${typed.done.height})`);
      report.push(`${label}: Next over the bar top by ${Math.round(top.done.bottom - top.barTop)} at the top, ${Math.round(end.done.bottom - end.barTop)} at the end`);
    }
    console.log(report.join("\n"));
  });
});
