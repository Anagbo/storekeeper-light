import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.back_button (20 Dec 2026, owner): the screens whose Back moved from the header to the bottom row
// in the second pass, real Edge at 340, 360 and 393: Back is 56x56 in the row with no word, the header has no
// Back and keeps its left spacer, the main label (also the longest one) stays on one line, nothing overflows.
// BOTTOM_BACK_SHOTS_DIR=<folder> saves pictures at 340 (BOTTOM_BACK_SHOTS_NAME names the set).
const skip = !browser && "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.BOTTOM_BACK_SHOTS_DIR;

const EDGE_SEEDS = {
  ...SEEDS,
  stock: `await setPreference("posSetupCompleted", true);
    await createProduct({ name: "Sugar", pricePesewas: 104500, stock: { trackStock: true, unit: "kg", lowStockAtMilli: 5000, countedQuantityMilli: 2500 } });
    await createProduct({ name: "Coffee", pricePesewas: 300, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 5000, countedQuantityMilli: 3000 } });`,
  unpriced: `await setPreference("posSetupCompleted", true);
    await createProduct({ name: "Soap" });`
};

const LOW = ["tab:Home", "^See low stock$"];
const SETUP = ["^With items", "^Continue$"];
const pickCategory = `(() => { const tile = document.querySelector("[data-tick-box]")?.closest("button"); tile?.click(); return Boolean(tile); })()`;

// longest: the longest label the main button can show (stock.saveCountMany, stock.saveMany, setup.continueItems...).
const SCREENS = {
  "count-stock": { seed: "stock", steps: [...LOW, "^Count stock$"], title: "^Count stock$", main: "^Save", longest: ["Save count · 1 change", "Save count · 99 changes", "Save count · 999 changes"] },
  "stock-arrived": { seed: "stock", steps: [...LOW, "^Stock arrived$"], title: "^Stock arrived$", main: "^Save", longest: ["Save · 99 items", "Save · 999 items"] },
  "spent-money": { seed: "base", steps: ["tab:Home", "^Money spent"], title: "^Money spent$", main: "^Sav", longest: "Saving…" },
  "stock-on-credit": { seed: "base", steps: ["tab:Home", "^Money spent", "type:10", "^Stock$", "^No$"], title: "^Stock on credit$", main: "^Sav", longest: "Saving…" },
  "what-do-you-sell": { seed: "fresh", steps: SETUP, after: pickCategory, title: "^What do you sell", main: "^Continue$" },
  "more-categories": { seed: "fresh", steps: [...SETUP, "^More categories$"], title: "^More categories$", main: "^Done$" },
  "how-much-is": { seed: "unpriced", sell: true, steps: ["^Soap"], title: "^How much is Soap", main: "^Sav", longest: "Saving…" }
};

// The screens that moved; each has its own assertion test below. count-stock is not one: at 340 “Save count · 99
// changes” needs 214px and there are 212px beside Back, so it keeps Back in the header. Nor is what-do-you-sell:
// beside Back, “Skip for now” wraps to two lines at 340 and 360. more-categories went back to the header, as the other
// set-up pages (sweep_30b point U25, 24 Dec 2026).
const MOVED = ["stock-arrived", "spent-money", "stock-on-credit", "how-much-is"];

const MEASURE = (screen) => `(() => {
  const h1 = [...document.querySelectorAll("h1")].find((h) => h.offsetParent && new RegExp(${JSON.stringify(screen.title)}).test(h.textContent.trim()));
  const main = [...document.querySelectorAll("button[data-look='main']")].find((b) => b.offsetParent && new RegExp(${JSON.stringify(screen.main)}).test(b.textContent.trim()));
  if (!h1 || !main) return null;
  const header = h1.parentElement;
  const row = document.querySelector("[data-pos-bottom-row]");
  const backs = [...document.querySelectorAll('button[aria-label="Back"]')].filter((b) => b.offsetParent);
  const back = backs[0];
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const lines = (el) => { const tops = new Set(); const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node; while ((node = walker.nextNode())) { if (!node.textContent.trim()) continue; const range = document.createRange(); range.selectNodeContents(node); for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top)); } return tops.size; };
  const cut = (el) => el.scrollWidth > el.clientWidth + 1;
  const others = [...(main.parentElement.querySelectorAll(":scope > button"))].filter((b) => b !== main && b.getAttribute("aria-label") !== "Back").map((b) => ({ text: b.textContent.trim(), width: b.getBoundingClientRect().width, lines: lines(b), cut: cut(b) }));
  const spacer = header.querySelector("[data-header-spacer=left]");
  const words = h1.querySelector("[data-header-title]") ?? h1;
  const range = document.createRange(); range.selectNodeContents(words);
  const text = range.getBoundingClientRect(); const bar = header.getBoundingClientRect();
  const now = { width: main.getBoundingClientRect().width, lines: lines(main), cut: cut(main) };
  const label = main.textContent;
  const cs = getComputedStyle(main);
  const room = main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const labels = ${JSON.stringify([screen.longest ?? []].flat())}.map((text) => {
    main.textContent = text;
    const fit = { text, lines: lines(main), cut: cut(main) };
    main.style.whiteSpace = "nowrap";
    const probe = document.createRange(); probe.selectNodeContents(main);
    fit.needs = Math.round(probe.getBoundingClientRect().width);
    main.style.whiteSpace = "";
    return fit;
  });
  main.textContent = label;
  return {
    row: row && box(row), backs: backs.length, back: back && { ...box(back), words: back.textContent.trim() }, inRow: Boolean(row && back && row.contains(back)),
    backInHeader: Boolean(back && header.contains(back)), spacer: spacer && spacer.getBoundingClientRect().width,
    titleOff: (text.left + text.right) / 2 - (bar.left + bar.right) / 2,
    main: { ...box(main), ...now }, room, labels, others, width: innerWidth, height: innerHeight,
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

async function open(app, screen, width) {
  await app.open(screen.seed, width, 640);
  if (screen.sell) await app.toSell();
  await app.steps(screen.steps);
  if (screen.after) await waitFor(() => app.evaluate(screen.after), "the screen's first step");
  await waitFor(() => app.evaluate(`!!${MEASURE(screen)}`), `${screen.title} at ${width}`);
  await sleep(500);
}

test("pictures at 340", { skip: skip || (!SHOTS && "no BOTTOM_BACK_SHOTS_DIR"), timeout: 900_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: EDGE_SEEDS, env: ENV }, async (app) => {
    for (const [name, screen] of Object.entries(SCREENS)) {
      for (const width of [340, 360, 393]) {
        await open(app, screen, width);
        const m = await app.evaluate(MEASURE(screen));
        console.log(`${name} ${width}: main ${m.main.width} x ${m.main.height} lines ${m.main.lines}, room ${m.room}, labels ${JSON.stringify(m.labels)}; others ${JSON.stringify(m.others)}`);
        if (width !== 340) continue;
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${SHOTS}/${name}-340-${process.env.BOTTOM_BACK_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
      }
    }
  });
});

for (const name of MOVED) {
  test(`${name}: Back is in the bottom row (56x56, no word), not in the header (340, 360, 393)`, { skip, timeout: 600_000 }, async () => {
    const screen = SCREENS[name];
    await withEdgeApp({ seeds: EDGE_SEEDS, env: ENV }, async (app) => {
      for (const width of [340, 360, 393]) {
        const at = `${name} at ${width}`;
        await open(app, screen, width);
        const m = await app.evaluate(MEASURE(screen));
        assert.equal(m.backs, 1, `${at}: one Back`);
        assert.ok(m.inRow && !m.backInHeader, `${at}: Back is in the bottom row, not in the header`);
        assert.equal(m.back.words, "", `${at}: Back shows no word`);
        assert.ok(Math.abs(m.back.width - 56) < 0.6 && Math.abs(m.back.height - 56) < 0.6, `${at}: Back is 56x56 (${m.back.width} x ${m.back.height})`);
        assert.ok(Math.abs(m.main.height - 56) < 0.6 && m.back.right <= m.main.left, `${at}: the main button beside it, 56px (${m.main.height})`);
        assert.ok(m.spacer !== null, `${at}: the header keeps its left spacer`);
        // A long title (a name in it) takes the spacers' room and stays on one line (the shared long-title rule).
        if (name !== "how-much-is") assert.ok(m.spacer >= 48, `${at}: the spacer is 48px or more (${m.spacer})`);
        assert.ok(Math.abs(m.titleOff) <= 1, `${at}: the title stays centred (${m.titleOff})`);
        assert.ok(m.main.lines === 1 && !m.main.cut && m.labels.every((fit) => fit.lines === 1 && !fit.cut), `${at}: the label stays on one line, also the longest (${m.room}px of room: ${JSON.stringify(m.labels)})`);
        for (const other of m.others) assert.ok(other.lines === 1 && !other.cut, `${at}: ${other.text} stays on one line (${other.width}px)`);
        assert.ok(m.row.bottom <= m.height + 0.5 && m.main.right <= m.width + 0.5 && !m.overflow, `${at}: nothing overflows`);
      }
    });
  });
}
