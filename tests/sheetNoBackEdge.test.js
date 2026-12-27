import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, sellSeed } from "./helpers/sellBar.js";

// SLOW tier. rules_global.sheet_no_back (27 Dec 2026), real Edge at 340, 360 and 393: a sheet with an X in its title
// row has no Back; its main button is full width (the sheet less its side padding) and 56px; the X is 48px or more,
// is the sheet's first control and closes it. Only sheets that had both are listed (today: 55 Review and charge).
// SHOTS=<folder> saves pictures at 360x740 and 340x667.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740], [393, 852]];
const PICTURED = ["340x667", "360x740"];

const SHEETS = [{
  name: "55 Review and charge",
  shot: "55",
  seeds: { shop: sellSeed(1) },
  selector: "[data-charge-sheet]",
  open: async (app) => {
    await app.toSell();
    await addItem(app, "Item 01");
    await app.click("^Next · ");
  }
}];

const MEASURE = (selector) => `(() => {
  const sheet = document.querySelector(${JSON.stringify(selector)});
  if (!sheet) return null;
  const main = sheet.querySelector('[data-look="main"]');
  const x = sheet.querySelector("[data-sheet-header] button");
  if (!main || !x) return null;
  const row = main.parentElement.parentElement;
  const cs = getComputedStyle(row);
  const buttons = [...sheet.querySelectorAll("button")].filter((b) => b.getClientRects().length);
  const named = (el) => (el.getAttribute("aria-label") || el.textContent).trim();
  const m = main.getBoundingClientRect(), r = x.getBoundingClientRect(), s = sheet.getBoundingClientRect();
  return {
    main: { left: m.left, right: m.right, width: m.width, height: m.height },
    room: sheet.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
    padding: [parseFloat(cs.paddingLeft), parseFloat(cs.paddingRight)],
    sheet: { left: s.left, right: s.right },
    x: { width: r.width, height: r.height, name: named(x) },
    xFirst: buttons[0] === x,
    backs: [...sheet.querySelectorAll("button, a, [role=button]")].filter((el) => /^Back$/i.test(named(el))).length,
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

for (const spec of SHEETS) {
  test(`${spec.name}: no Back, a full-width main button, and the X (48px or more) closes it (340, 360, 393)`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: spec.seeds, env: ENV }, async (app) => {
      for (const [width, height] of SIZES) {
        const at = `${spec.name} ${width}x${height}`;
        await app.open("shop", width, height);
        await spec.open(app);
        await waitFor(() => app.evaluate(MEASURE(spec.selector)), at);
        await sleep(400);
        const m = await app.evaluate(MEASURE(spec.selector));
        if (SHOTS && PICTURED.includes(`${width}x${height}`)) {
          mkdirSync(SHOTS, { recursive: true });
          const { data } = await app.send("Page.captureScreenshot", { format: "png" });
          writeFileSync(join(SHOTS, `sheetnoback-${spec.shot}-${width}x${height}.png`), Buffer.from(data, "base64"));
        }
        console.log(`${at}: main ${m.main.width} x ${m.main.height} (room ${m.room}), X ${m.x.width} x ${m.x.height}`);
        assert.equal(m.backs, 0, `${at}: no element named Back in the sheet`);
        assert.ok(Math.abs(m.main.width - m.room) <= 1, `${at}: the main button is full width (${m.main.width} of ${m.room})`);
        assert.ok(Math.abs((m.main.left - m.sheet.left) - (m.sheet.right - m.main.right)) <= 1, `${at}: the same space on both sides`);
        assert.ok(Math.abs(m.main.height - 56) < 0.6, `${at}: main button 56px (${m.main.height})`);
        assert.ok(m.x.width >= 47.5 && m.x.height >= 47.5, `${at}: the X is 48px or more (${m.x.width} x ${m.x.height})`);
        assert.equal(m.x.name, "Close", `${at}: the X is named Close`);
        assert.equal(m.xFirst, true, `${at}: the X is first in focus order`);
        assert.equal(m.overflow, false, `${at}: nothing overflows`);
        await app.click("^Close$");
        await waitFor(() => app.evaluate(`!document.querySelector(${JSON.stringify(spec.selector)})`), `${at}: the X closed the sheet`);
      }
    });
  });
}
