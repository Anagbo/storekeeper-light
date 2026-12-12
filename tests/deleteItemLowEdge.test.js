import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 42 LAYOUT (phone test 1, 12 Dec 2026, owner request) in real Edge at 340x640 and 390x844: the
// delete confirmation block sits in the lower part of the screen, Keep Sugar above Yes, delete (last),
// both 48px or taller, at least 16px apart, full width of the form column; nothing overflows.
const SEEDS = { items: `await setPreference("posSetupCompleted", true); await createProduct({ name: "Sugar", pricePesewas: 800 });` };

const MEASURE = `(() => {
  const block = document.querySelector('[role="alertdialog"][aria-labelledby="delete-item-title"]');
  if (!block) return null;
  const buttons = [...block.querySelectorAll("button")];
  const keep = buttons.find((b) => /^Keep Sugar$/.test(b.textContent.trim()));
  const del = buttons.find((b) => /^Yes, delete$/.test(b.textContent.trim()));
  if (!keep || !del) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, w: r.width }; };
  const visible = [...document.querySelectorAll("nav, footer")].filter((el) => el.getClientRects().length && getComputedStyle(el).position === "fixed").map(box);
  return {
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    block: box(block), keep: box(keep), del: box(del),
    main: box(block.parentElement),
    fixedTop: visible.length ? Math.min(...visible.map((b) => b.t)) : innerHeight,
    overflows: [...block.querySelectorAll("*")].filter((el) => el.scrollWidth > el.clientWidth + 1).length,
    lastButton: buttons.at(-1) === del
  };
})()`;

test("42 in Edge at 340x640 and 390x844: the confirmation sits low, Keep above Yes, delete", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [390, 844]]) {
      const at = `${width}x${height}`;
      await app.open("items", width, height);
      await app.steps(["^Menu", "^Items"]);
      await app.click("Sugar");
      await app.click("^Delete item$");
      const m = await waitFor(() => app.evaluate(MEASURE), `${at}: the delete confirmation`);
      assert.ok(m.block.t >= m.innerHeight / 2 - 0.5 || m.block.b >= m.innerHeight * 0.75, `${at}: the block is in the lower part (top ${m.block.t}, bottom ${m.block.b} of ${m.innerHeight})`);
      assert.ok(m.block.b <= m.fixedTop + 0.5, `${at}: the block ends above any fixed bar (${m.block.b} / ${m.fixedTop})`);
      assert.ok(m.innerHeight - m.block.b <= 140, `${at}: no large empty space below the block (${m.innerHeight - m.block.b}px)`);
      assert.ok(m.keep.b <= m.del.t, `${at}: Keep Sugar is above Yes, delete`);
      assert.equal(m.lastButton, true, `${at}: Yes, delete is the last button`);
      assert.ok(m.del.t - m.keep.b >= 15.5, `${at}: at least 16px between the buttons (${m.del.t - m.keep.b})`);
      assert.ok(m.keep.h >= 48 && m.del.h >= 48, `${at}: both 48px or taller`);
      assert.ok(Math.abs(m.keep.w - m.del.w) < 1, `${at}: both the full width of the block`);
      assert.equal(m.overflows, 0, `${at}: nothing in the block overflows`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
    }
  });
});
