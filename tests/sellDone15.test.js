import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { DISABLED_BG, DISABLED_TEXT } from "./helpers/softLook.js";
import { roleWeight } from "./helpers/weights.js";

// Wiring 15 (one path, ITEM 27), real Edge, with V2-2 (layout_v2 point 7, which replaces "Done on 15": Next NOT
// pinned, 60px, at the end of the content): Next · {total} is the 56px main button of the Sell bar, pinned in the page
// column directly above the tab bar, so it is in view at the top and at the end of the scroll on every size. The
// bar is the only pinned thing in the page; the keypad's last row ends above it at the end of the scroll. The
// keypad keys are 52px with the 8px gap; the Items | Amount switch sits under the header (sell_items_first 1; the
// "+ Add items" button is gone). The font is the machine's (Segoe UI on Windows), not a phone font.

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
  // The tab bar's top, and the Sell bar (the one pinned row of the page).
  const tabs = document.querySelector("[data-tab-bar]");
  const tabTop = tabs ? tabs.getBoundingClientRect().top : innerHeight;
  const sellBar = document.querySelector("[data-sell-bar]");
  // Anything fixed or sticky inside the page other than the Sell bar (a floating element).
  const floating = [...document.querySelectorAll("main, main *")].filter((el) => el !== sellBar && ["fixed", "sticky"].includes(getComputedStyle(el).position)).map((el) => el.tagName);
  return {
    tabTop, sellBar: sellBar && rect(sellBar), sellBarHolds: Boolean(sellBar && sellBar.contains(done)),
    lastKey: rect(keys.at(-1)),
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
    floating,
    add: { ...rect(add), text: add.textContent.trim(), overflow: add.scrollWidth > add.clientWidth, lines,
      border: cs.borderTopStyle + " " + cs.borderTopWidth + " " + cs.borderTopColor, radius: cs.borderTopLeftRadius, background: cs.backgroundColor, color: cs.color, weight: cs.fontWeight, underline: cs.textDecorationLine }
  };
})()`;

const SIZES = [[340, 640], [340, 667], [360, 667], [360, 740], [393, 800], [393, 852]];

test("15: Next is the 56px button of the Sell bar above the tab bar, in view at the top and at the end of the scroll (six sizes)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 400_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const report = [];
    for (const [width, height] of SIZES) {
      const label = `${width}x${height}`;
      await app.open("base", width, height);
      await app.toSell();
      await app.shows("Sell by amount");
      await sleep(300);
      const top = await app.evaluate(MEASURE);
      assert.equal(top.innerWidth, width, `${label}: viewport`);
      assert.ok(top.docScrollWidth <= width, `${label}: no sideways scroll (${top.docScrollWidth})`);
      assert.ok(top.docScrollHeight <= height + 0.5, `${label}: the document never scrolls, only the page area (${top.docScrollHeight})`);
      assert.deepEqual(top.floating, [], `${label}: nothing but the Sell bar is pinned in the page`);
      // Keys: 52px on 15 with the usual 8px gap; Next: the bar's 56px main button (V2-2; was 60px at the end).
      assert.ok(Math.abs(top.key - 52) < 0.5, `${label}: the keys are 52px (${top.key})`);
      assert.ok(Math.abs(top.keyGap - 8) < 0.5, `${label}: the key spacing is unchanged, 8px (${top.keyGap})`);
      assert.ok(top.sellBarHolds && Math.abs(top.done.height - 56) < 0.5, `${label}: Next is the Sell bar's 56px button (${top.done.height})`);
      // V2-3b: directly above the Sell circle's 8px float clearance on the tab bar.
      assert.ok(Math.abs(top.sellBar.bottom + 8 - top.tabTop) < 1 && Math.abs(top.sellBar.height - 100) < 0.5, `${label}: the bar is 100px (the bar of 20), directly above the tab bar's 8px float clearance (${top.sellBar.height})`);
      // Point 15b (soft look run 3): with no amount Next is disabled, and a disabled primary is the one disabled
      // grey (#E2E8F0, text #64748B), never a faded green. Solid green is checked below, once an amount is typed.
      assert.equal(top.doneDisabled, true, `${label}: Next is disabled with no amount`);
      assert.deepEqual([top.doneBackground, top.doneColor], [DISABLED_BG, DISABLED_TEXT], `${label}: the disabled Next is the disabled grey`);
      assert.ok(top.done.left >= 0 && top.done.right <= width, `${label}: Next fits across`);
      // Next is in view without scrolling on every size (it is pinned), above the tab bar.
      assert.ok(top.done.top >= top.header.bottom - 0.5 && top.done.bottom <= top.tabTop + 0.5, `${label}: Next in view above the tab bar without scrolling (${JSON.stringify(top.done)}, tabs at ${top.tabTop})`);
      // The Items | Amount switch (sell_items_first 1): 48px, directly under the header, inside the screen; no
      // "+ Add items" button below the keypad.
      assert.ok(Math.abs(top.add.height - 48) < 0.5, `${label}: the switch is 48px (${top.add.height})`);
      assert.ok(top.add.top >= top.header.bottom - 0.5 && top.add.top - top.header.bottom < 40, `${label}: the switch is directly under the header (${top.add.top} / ${top.header.bottom})`);
      assert.ok(top.add.left >= 0 && top.add.right <= width, `${label}: the switch fits across`);
      assert.equal(await app.evaluate(`[...document.querySelectorAll("main button")].some((b) => /Add items/.test(b.textContent))`), false, `${label}: no + Add items button`);

      // At the end of the scroll: Next still in view above the tab bar, and the keypad's last row ends above the bar.
      await app.evaluate(`(() => { const a = document.querySelector("[data-page-area]"); a.scrollTop = a.scrollHeight; })()`);
      await sleep(200);
      const end = await app.evaluate(MEASURE);
      assert.ok(end.done.bottom <= end.tabTop + 0.5 && end.done.top >= end.header.bottom - 0.5, `${label}: at the end of the scroll Next is in view above the tab bar`);
      assert.ok(end.lastKey.bottom <= end.sellBar.top + 0.5, `${label}: at the end the keypad's last row ends above the bar (${end.lastKey.bottom} / ${end.sellBar.top})`);
      assert.deepEqual(end.floating, [], `${label}: at the end nothing else floats over the content`);
      // The rule kept from before run 3: Next, the one primary on 15, is solid green once it can be used.
      await app.evaluate(`[...document.querySelectorAll("[data-amount-keypad] button")].find((b) => b.textContent.trim() === "5").click()`);
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("main button")].some((b) => /^Next · /.test(b.textContent.trim()) && !b.disabled)`), "Next enabled after typing 5");
      const typed = await app.evaluate(MEASURE);
      assert.match(typed.doneBackground, GREEN, `${label}: Next is solid green with an amount`);
      assert.ok(Math.abs(typed.done.height - 56) < 0.5, `${label}: Next is still 56px with an amount (${typed.done.height})`);
      report.push(`${label}: content ${top.area.scrollHeight} in ${top.area.clientHeight} (scrolls ${top.area.scrollHeight - top.area.clientHeight}px)`);
    }
    console.log(report.join("\n"));
  });
});
