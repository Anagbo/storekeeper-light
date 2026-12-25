import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.back_button.bottom_rule (14 Dec 2026), phase 1, real Edge at 340, 360 and 393 (x640): on 55,
// 16, New person, Manual debt and 26 (pay part) Back is in the shared bottom row left of the main button,
// both 56px, the row stays in view while the page scrolls, nothing overflows, targets are 48px or more and
// the main label stays on one line. Back and the phone back key go where Back went before. At 1280 (wide)
// Back is still beside the title. 18 and 62 moved after the owner’s shorter words (14 Dec 2026): Save on 18
// keeps its two lines (“Save” / “Owes {amount}”), 62’s main button reads “Received” with the money icon.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360, 393];
const MOMO_SEEDS = { ...SEEDS, momo: `${SEEDS.base}
    await setPreference("momoReceivingNumber", "0241234567");
    await setPreference("momoReceivingNetwork", "MTN");` };

// steps: from Home to the screen; main: the main button's label; title: the screen's h1; lines: the main
// label's lines (default 1); seed: the seed (default base).
const SCREENS = [
  { name: "18 When will they pay?", steps: ["sell:amount", "^5$", "^Next · ", "^Owe$", "^Next$", "^[AK]?Amoto", "^Next"], wideSteps: ["Owed|owe", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next"], title: "^When will", main: "^SaveOwes ", lines: 2 },
  { name: "62 Customer sends", seed: "momo", steps: ["sell:amount", "^5$", "^Next · ", "^MoMo$", "^Next$", "Customer sends to my number"], wideSteps: ["Owed|owe", "^Collect( from|$)", "^Pay part$", "^5$", "^MoMo$", "^Next$", "Customer sends to my number"], title: "^Customer sends$", main: "^Received$" },
  { name: "55 Review and pay", steps: ["sell:amount", "^5$", "^Next · "], title: "Review and charge", main: "^Done$" },
  { name: "16 Split payment", steps: ["sell:amount", "^5$", "^Next · ", "^Split payment$", "^Next$"], title: "Split payment", main: "^Done$" },
  { name: "New person", steps: ["^Owed$", "Add debt$", "New person"], title: "New person", main: "^Next$" },
  { name: "Manual debt amount", steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next"], title: "How much do they owe?", main: "^Next$" },
  { name: "26 Collect pay part", steps: ["^Owed$", "^Collect from Amoto", "^Pay part$"], wideSteps: ["Owed|owe", "^Collect( from|$)", "^Pay part$"], title: "^Collect from", main: "Received$" }
];

// layout_v2 point 8 step b (V2-3): on the phone 55 is a sheet over Sell (Sell below is inert). Its title, its own
// pinned row and its scrolling body are read there; the rules measured are the same.
const SHEET = `document.querySelector("[data-charge-sheet]")`;
const H1 = `(${SHEET}?.querySelector("h2") ?? [...document.querySelectorAll("main h1")].find((el) => el.offsetParent))`;
const AREA = `(${SHEET}?.querySelector("[data-charge-body]") ?? document.querySelector("[data-page-area]"))`;
const titleIs = (title) => `(() => { const h = ${H1}; return !!h && new RegExp(${JSON.stringify(title)}).test(h.textContent.trim()); })()`;
const where = `(() => { const h = ${H1}; const d = document.querySelector("[role=dialog] h2, [role=dialog] #collect-title"); return (h ? h.textContent.trim() : "") + "|" + (d ? d.textContent.trim() : ""); })()`;

const MEASURE = (main) => `(() => {
  const re = new RegExp(${JSON.stringify(main)});
  const root = ${SHEET} ?? document;
  const row = root.querySelector("[data-pos-bottom-row]");
  const h1 = ${H1};
  const back = [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Back" && b.offsetParent);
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
    small: [...(row ? row.querySelectorAll("button") : [])].filter((b) => b.getBoundingClientRect().height < 47.5).length,
    // The fit of the main label: the room inside the button, and the width of its text and its icon.
    fit: mainButton && (() => {
      const cs = getComputedStyle(mainButton);
      const room = mainButton.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const range = document.createRange(); range.selectNodeContents(mainButton);
      const icon = mainButton.querySelector(":scope > svg");
      const words = [...mainButton.childNodes].filter((n) => n.nodeType === 3 || n.tagName === "SPAN").map((n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().width; });
      return { button: mainButton.getBoundingClientRect().width, room, content: range.getBoundingClientRect().width, text: Math.max(0, ...words), icon: icon ? icon.getBoundingClientRect().width : 0, gap: parseFloat(cs.columnGap) || 0, overflow: mainButton.scrollWidth > mainButton.clientWidth };
    })()
  };
})()`;

function checkRow(m, label, lines = 1) {
  assert.ok(m.row && m.back && m.main, `${label}: the bottom row, Back and the main button (${JSON.stringify(m)})`);
  assert.ok(m.backInRow && !m.backInTitleRow, `${label}: Back is in the bottom row, not in the header`);
  assert.ok(m.backBeforeMain && m.back.right <= m.main.left + 0.5, `${label}: Back is left of the main button (and first in focus order)`);
  assert.ok(Math.abs(m.back.height - 56) < 0.6 && Math.abs(m.main.height - 56) < 0.6, `${label}: both 56px (${m.back.height}, ${m.main.height}; ${m.lines} lines; ${JSON.stringify(m.fit)})`);
  assert.ok(Math.abs(m.back.top - m.main.top) < 0.6, `${label}: on one line`);
  assert.equal(m.lines, lines, `${label}: the main label stays on ${lines} line(s)`);
  assert.ok(!m.fit.overflow && m.fit.content <= m.fit.room + 0.5, `${label}: the main label is not cut (${JSON.stringify(m.fit)})`);
  assert.ok(m.row.top >= 0 && m.row.bottom <= m.height + 0.5, `${label}: the row is in view (${m.row.top}-${m.row.bottom} of ${m.height})`);
  assert.ok(m.back.left >= 0 && m.main.right <= m.width + 0.5, `${label}: nothing overflows the row`);
  assert.ok(m.noSideScroll, `${label}: no sideways scroll`);
  assert.equal(m.small, 0, `${label}: targets 48px or more`);
}

async function open(app, screen, width, height = 640) {
  await app.open(screen.seed ?? "base", width, height);
  await app.steps(screen.steps);
  await waitFor(() => app.evaluate(titleIs(screen.title)), `${screen.name} at ${width}`);
  await sleep(400);
}

test("phase 1 screens: Back in the bottom row beside the main button, pinned while scrolling (340, 360, 393)", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      for (const width of WIDTHS) {
        const label = `${screen.name} ${width}`;
        await open(app, screen, width);
        checkRow(await app.evaluate(MEASURE(screen.main)), label, screen.lines);
        // Scroll the page area to the top, then to the middle, then to the end: the row stays in view.
        for (const at of ["0", "area.scrollHeight / 2", "area.scrollHeight"]) {
          await app.evaluate(`(() => { const area = ${AREA}; area.scrollTop = ${at}; return true; })()`);
          await sleep(200);
          checkRow(await app.evaluate(MEASURE(screen.main)), `${label} scrolled to ${at}`, screen.lines);
        }
      }
    }
  });
});

// The owner’s words, measured at 340 beside Back: Save on 18 with “Owes ₵32.00” and with “Owes GH₵12,345.00”
// (two lines, never cut), and 62’s Received with its money icon (and the width the word alone would need).
test("18 and 62 at 340: the new words exactly, measured beside Back", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    const [eighteen, sixtyTwo] = SCREENS;
    const report = {};
    for (const [what, digits] of [["short", ["^5$"]], ["big", ["^1$", "^2$", "^3$", "^1$", "^8$"]]]) {
      await open(app, { ...eighteen, steps: ["sell:amount", ...digits, ...eighteen.steps.slice(2)] }, 340);
      const m = await app.evaluate(MEASURE(eighteen.main));
      const line2 = await app.evaluate(`document.querySelector("[data-save-line='2']").textContent`);
      const label = await app.evaluate(`document.querySelector("[data-save-18]").getAttribute("aria-label")`);
      checkRow(m, `18 ${what} 340`, 2);
      assert.match(line2, what === "short" ? /^Owes (GH)?₵32\.00$/ : /^Owes (GH)?₵12,345\.00$/, `18 ${what}: line 2 (${line2})`);
      assert.match(label, /^Save · Amoto owes (GH)?₵/, `18 ${what}: the screen reader name keeps the name (${label})`);
      report[`18 ${line2}`] = m.fit;
    }
    await open(app, sixtyTwo, 340);
    const m = await app.evaluate(MEASURE(sixtyTwo.main));
    checkRow(m, "62 340");
    const words = await app.evaluate(`[...document.querySelectorAll("main h2, [data-pos-bottom-row]")].map((el) => el.textContent.replace(/\\s+/g, " ").trim())`);
    assert.ok(words.includes("Before you tap Received"), `62: the amber card title (${words})`);
    assert.ok(words.some((w) => /^Received ?Will be recorded as MoMo · you confirmed\.$/.test(w)), `62: the row and the line under it (${words})`);
    report["62 Received with icon"] = m.fit;
    report["62 Received word alone needs"] = m.fit.text;
    console.log(`Measured at 340 beside Back (Segoe UI): ${JSON.stringify(report)}`);
  });
});

test("phase 1 screens: Back and the phone back key go where Back went before (340)", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      // Where the screen was opened from: the last step's screen.
      await app.open(screen.seed ?? "base", 340, 640);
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
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS.filter((item) => !item.name.startsWith("55"))) {
      await open(app, { ...screen, steps: screen.wideSteps ?? screen.steps }, 1280, 900);
      const m = await app.evaluate(MEASURE(screen.main));
      assert.ok(!m.row, `${screen.name} 1280: no bottom row`);
      assert.ok(m.back && m.backInTitleRow, `${screen.name} 1280: Back beside the title`);
    }
  });
});
