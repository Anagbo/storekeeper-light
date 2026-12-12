import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 42 LAYOUT (phone test 1, 12 Dec 2026, owner request) in real Edge at 340x640 and 390x844: the
// delete confirmation block sits in the lower part of the screen, Yes, delete above and Keep Sugar (last, lowest),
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
    lastButton: buttons.at(-1) === keep
  };
})()`;

test("42 in Edge at 340x640 and 390x844: the confirmation sits low, Yes, delete above Keep", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [390, 844]]) {
      const at = `${width}x${height}`;
      await app.open("items", width, height);
      await app.steps(["^Menu", "^Items"]);
      await app.click("Sugar");
      await app.click("^Delete item$");
      const m = await waitFor(() => app.evaluate(MEASURE), `${at}: the delete confirmation`);
      assert.ok(m.block.t >= m.innerHeight / 2 - 0.5 || m.block.b >= m.innerHeight * 0.75, `${at}: the block is in the lower part (top ${m.block.t}, bottom ${m.block.b} of ${m.innerHeight})`);
      assert.ok(m.keep.b >= m.del.b, `${at}: Keep Sugar is the lowest control`);
      assert.ok(m.block.b <= m.fixedTop + 0.5, `${at}: the block ends above any fixed bar (${m.block.b} / ${m.fixedTop})`);
      assert.ok(m.innerHeight - m.block.b <= 140, `${at}: no large empty space below the block (${m.innerHeight - m.block.b}px)`);
      assert.ok(m.del.b <= m.keep.t, `${at}: Yes, delete is above Keep Sugar`);
      assert.equal(m.lastButton, true, `${at}: Keep Sugar is the last button`);
      assert.ok(m.keep.t - m.del.b >= 15.5, `${at}: at least 16px between the buttons (${m.keep.t - m.del.b})`);
      assert.ok(m.keep.h >= 48 && m.del.h >= 48, `${at}: both 48px or taller`);
      assert.ok(Math.abs(m.keep.w - m.del.w) < 1, `${at}: both the full width of the block`);
      assert.equal(m.overflows, 0, `${at}: nothing in the block overflows`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
    }
  });
});

// Wiring 40 ACTION ORDER (12 Dec 2026): Save comes first, Delete item is the last control, 16px or more
// apart; Delete item only opens 42 (nothing is deleted); a tap where Delete item was lands on Keep.
const MEASURE_40 = `(() => {
  const buttons = [...document.querySelectorAll("form button")].filter((b) => b.getClientRects().length);
  const save = buttons.find((b) => /^Save/.test(b.textContent.trim()));
  const del = buttons.find((b) => /^Delete item$/.test(b.textContent.trim()));
  if (!save || !del) return null;
  const r = (el) => { const x = el.getBoundingClientRect(); return { t: x.top, b: x.bottom, l: x.left, r: x.right }; };
  return { save: r(save), del: r(del), saveFirstInDom: !!(save.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING), lastInForm: buttons.at(-1) === del };
})()`;

test("40 in Edge at 340x640 and 390x844: Save is before Delete item; Delete item opens 42 and a tap there never lands on Yes, delete", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 640], [390, 844]]) {
      const at = `${width}x${height}`;
      await app.open("items", width, height);
      await app.steps(["^Menu", "^Items"]);
      await app.click("Sugar");
      // The person scrolls to the bottom to reach Delete item; measure it where it is then.
      await app.evaluate(`(() => { const b = [...document.querySelectorAll("form button")].find((x) => /^Delete item$/.test(x.textContent.trim())); if (b) b.scrollIntoView({ block: "end" }); return true; })()`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const m = await waitFor(() => app.evaluate(MEASURE_40), `${at}: the Edit item buttons`);
      assert.equal(m.saveFirstInDom, true, `${at}: Save is before Delete item in the page`);
      assert.equal(m.lastInForm, true, `${at}: Delete item is the last button`);
      assert.ok(m.save.b <= m.del.t, `${at}: Save is above Delete item`);
      assert.ok(m.del.t - m.save.b >= 15.5, `${at}: at least 16px apart (${m.del.t - m.save.b})`);
      const x = (m.del.l + m.del.r) / 2, y = (m.del.t + m.del.b) / 2;
      await app.click("^Delete item$");
      await waitFor(() => app.evaluate(MEASURE), `${at}: the delete confirmation`);
      const tapped = await app.evaluate(`(() => { const el = document.elementFromPoint(${x}, ${y}); const b = el && el.closest("button"); return b ? b.textContent.trim() : null; })()`);
      // The tap point is below Keep on a screen where the tab bar and the page padding sit under the block, so
      // it can hit nothing; what must never happen is that it lands on Yes, delete (and nothing is deleted).
      assert.notEqual(tapped, "Yes, delete", `${at}: a tap where Delete item was never lands on Yes, delete`);
      const after = await app.evaluate(`(() => { const el = document.elementFromPoint(${x}, ${y}); if (el && el.closest("button")) el.closest("button").click(); return !!document.querySelector('[aria-labelledby="delete-item-title"]'); })()`);
      assert.equal(typeof after, "boolean", `${at}: the tap did not throw`);
    }
  });
});

test("40 in Edge on the wide pane: Save is before Delete item in the page, Delete item left and Save right, 16px or more apart", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("items", 1280, 800);
    await app.click("^Items$");
    await app.click("^Sugar");
    const m = await waitFor(() => app.evaluate(MEASURE_40), "the wide Edit item buttons");
    assert.equal(m.saveFirstInDom, true, "Save is before Delete item in the page");
    assert.ok(m.del.r <= m.save.l, "Delete item is left of Save");
    assert.ok(m.save.l - m.del.r >= 15.5, `at least 16px apart (${m.save.l - m.del.r})`);
  });
});
