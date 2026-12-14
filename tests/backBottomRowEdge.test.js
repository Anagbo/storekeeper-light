import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.back_button.bottom_rule (14 Dec 2026), phase 1, real Edge at 340, 360 and 393 (x640): on 55,
// 16, New person, Manual debt and 26 (pay part) Back is in the shared bottom row left of the main button,
// both 56px, the row stays in view while the page scrolls, nothing overflows, targets are 48px or more and
// the main label stays on one line. Back and the phone back key go where Back went before. At 1280 (wide)
// Back is still beside the title. 18 and 62 keep Back in the header (their labels do not fit at 340).

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360, 393];

// steps: from Home to the screen; main: the main button's label; title: the screen's h1.
const SCREENS = [
  { name: "55 Review and pay", steps: ["sell:amount", "^5$", "^Next · "], title: "Review and pay", main: "^Done$" },
  { name: "16 Split payment", steps: ["sell:amount", "^5$", "^Next · ", "^Split payment$", "^Next$"], title: "Split payment", main: "^Done$" },
  { name: "New person", steps: ["^Owed$", "Add debt$", "New person"], title: "New person", main: "^Next$" },
  { name: "Manual debt amount", steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next"], title: "How much do they owe?", main: "^Next$" },
  { name: "26 Collect pay part", steps: ["^Owed$", "^Collect from Amoto", "^Pay part$"], wideSteps: ["Owed|owe", "^Collect( from|$)", "^Pay part$"], title: "^Collect from", main: "Received$" }
];

const titleIs = (title) => `(() => { const h = [...document.querySelectorAll("main h1")].find((el) => el.offsetParent); return !!h && new RegExp(${JSON.stringify(title)}).test(h.textContent.trim()); })()`;
const where = `(() => { const h = [...document.querySelectorAll("main h1")].find((el) => el.offsetParent); const d = document.querySelector("[role=dialog] h2, [role=dialog] #collect-title"); return (h ? h.textContent.trim() : "") + "|" + (d ? d.textContent.trim() : ""); })()`;

const MEASURE = (main) => `(() => {
  const re = new RegExp(${JSON.stringify(main)});
  const row = document.querySelector("[data-pos-bottom-row]");
  const h1 = [...document.querySelectorAll("main h1")].find((el) => el.offsetParent);
  const back = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Back" && b.offsetParent);
  const mainButton = row && [...row.querySelectorAll("button[data-look='main']")].find((b) => re.test(b.textContent.replace(/\\s+/g, " ").trim()));
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  const textLines = (el) => { const tops = new Set(); const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node; while ((node = walker.nextNode())) { if (!node.textContent.trim()) continue; const range = document.createRange(); range.selectNodeContents(node); for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top)); } return tops.size; };
  const titleRow = h1 && h1.parentElement;
  return {
    row: row && box(row), back: back && box(back), main: mainButton && box(mainButton), backInRow: Boolean(row && back && row.contains(back)),
    backBeforeMain: Boolean(back && mainButton && (back.compareDocumentPosition(mainButton) & Node.DOCUMENT_POSITION_FOLLOWING)),
    backInTitleRow: Boolean(titleRow && back && titleRow.contains(back) && !titleRow.matches("main")),
    lines: mainButton ? textLines(mainButton) : 0, width: innerWidth, height: innerHeight,
    noSideScroll: document.documentElement.scrollWidth <= innerWidth,
    small: [...(row ? row.querySelectorAll("button") : [])].filter((b) => b.getBoundingClientRect().height < 47.5).length
  };
})()`;

function checkRow(m, label) {
  assert.ok(m.row && m.back && m.main, `${label}: the bottom row, Back and the main button (${JSON.stringify(m)})`);
  assert.ok(m.backInRow && !m.backInTitleRow, `${label}: Back is in the bottom row, not in the header`);
  assert.ok(m.backBeforeMain && m.back.right <= m.main.left + 0.5, `${label}: Back is left of the main button (and first in focus order)`);
  assert.ok(Math.abs(m.back.height - 56) < 0.6 && Math.abs(m.main.height - 56) < 0.6, `${label}: both 56px (${m.back.height}, ${m.main.height})`);
  assert.ok(Math.abs(m.back.top - m.main.top) < 0.6, `${label}: on one line`);
  assert.equal(m.lines, 1, `${label}: the main label stays on one line`);
  assert.ok(m.row.top >= 0 && m.row.bottom <= m.height + 0.5, `${label}: the row is in view (${m.row.top}-${m.row.bottom} of ${m.height})`);
  assert.ok(m.back.left >= 0 && m.main.right <= m.width + 0.5, `${label}: nothing overflows the row`);
  assert.ok(m.noSideScroll, `${label}: no sideways scroll`);
  assert.equal(m.small, 0, `${label}: targets 48px or more`);
}

async function open(app, screen, width, height = 640) {
  await app.open("base", width, height);
  await app.steps(screen.steps);
  await waitFor(() => app.evaluate(titleIs(screen.title)), `${screen.name} at ${width}`);
  await sleep(400);
}

test("phase 1 screens: Back in the bottom row beside the main button, pinned while scrolling (340, 360, 393)", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      for (const width of WIDTHS) {
        const label = `${screen.name} ${width}`;
        await open(app, screen, width);
        checkRow(await app.evaluate(MEASURE(screen.main)), label);
        // Scroll the page area to the top, then to the middle: the row stays in view.
        for (const at of ["0", "area.scrollHeight / 2"]) {
          await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = ${at}; return true; })()`);
          await sleep(200);
          checkRow(await app.evaluate(MEASURE(screen.main)), `${label} scrolled to ${at}`);
        }
      }
    }
  });
});

test("phase 1 screens: Back and the phone back key go where Back went before (340)", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      // Where the screen was opened from: the last step's screen.
      await app.open("base", 340, 640);
      await app.steps(screen.steps.slice(0, -1));
      await sleep(400);
      const before = await app.evaluate(where);
      for (const [how, goBack] of [["Back", () => app.click("^Back$")], ["phone back key", () => app.evaluate("history.back(), true")]]) {
        await app.steps(screen.steps.slice(-1));
        await waitFor(() => app.evaluate(titleIs(screen.title)), `${screen.name}`);
        await sleep(300);
        await goBack();
        await waitFor(() => app.evaluate(`${where} === ${JSON.stringify(before)}`), `${screen.name}: ${how} returns to ${before}`);
        await sleep(300);
      }
    }
  });
});

test("wide (1280): Back stays beside the title, no bottom row", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS.filter((item) => !item.name.startsWith("55"))) {
      await open(app, { ...screen, steps: screen.wideSteps ?? screen.steps }, 1280, 900);
      const m = await app.evaluate(MEASURE(screen.main));
      assert.ok(!m.row, `${screen.name} 1280: no bottom row`);
      assert.ok(m.back && m.backInTitleRow, `${screen.name} 1280: Back beside the title`);
    }
  });
});
