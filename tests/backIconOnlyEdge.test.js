import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.back_button.icon_only_everywhere (20 Dec 2026), real Edge at 340, 360 and 393: the bottom-row
// Back is a 56px square with the arrow only (name Back), and the main button takes the width the word used.
// 20 (Sell with items) is a tab root with no Back of its own; it is checked for overflow and pictured only.
// BOTTOM_BACK_SHOTS_DIR=<folder> saves pictures at 340 (BOTTOM_BACK_SHOTS_NAME names the set).
const skip = !browser && "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.BOTTOM_BACK_SHOTS_DIR;

// A kg item: a tap on its tile still opens How many? (a whole-number one adds one at once, wiring 20).
const SHOP = { ...SEEDS, base: `${SEEDS.base}
    await createProduct({ name: "Sugar", pricePesewas: 800, stock: { trackStock: true, unit: "kg", lowStockAtMilli: null, countedQuantityMilli: 10000 } });` };

const SALE = ["sell:amount", "^5$", "^Next · "];
// before: the main button's width at 340 beside the worded Back (193.06px, measured on 7198cde).
const SCREENS = [
  { name: "55", steps: SALE, title: "Review and charge", main: "^Done$", before: 193.1 },
  { name: "17", steps: [...SALE, "^Owe$", "^Next$"], title: "Who owes you", main: "^Next", before: 193.1 },
  { name: "19", steps: [...SALE, "^Owe$", "^Next$", "^[AK]?Amoto", "^Next", "A little at a time"], title: "A little at a time", main: "^Save", before: 193.1 },
  { name: "20", steps: ["sell:items"], title: null, main: "^Next", before: null },
  { name: "26", steps: ["^Owed$", "^Collect from Amoto", "^Pay part$"], title: "^Collect from", main: "Received$", before: 193.1 }
];

const ROOT = `(document.querySelector("[data-charge-sheet]") ?? document)`;

const MEASURE = (main) => `(() => {
  const root = ${ROOT};
  const row = root.querySelector("[data-pos-bottom-row]");
  const back = row && row.querySelector('button[aria-label="Back"]');
  const next = row && [...row.querySelectorAll("button[data-look='main']")].find((b) => new RegExp(${JSON.stringify(main)}).test(b.textContent.trim()));
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
  return {
    back: back && { ...box(back), words: back.textContent.trim(), name: back.getAttribute("aria-label") },
    main: next && { ...box(next), cut: next.scrollWidth > next.clientWidth + 1 },
    backs: [...root.querySelectorAll('button[aria-label="Back"]')].filter((b) => b.offsetParent && !b.closest("[inert]")).length,
    width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

async function open(app, screen, width) {
  await app.open("base", width, 640);
  if (screen.steps[0] === "sell:items") {
    await app.toSell();
    await app.steps(["^Sugar", "^1$", "^Add "]);
  } else {
    await app.steps(screen.steps);
  }
  if (screen.title) await waitFor(() => app.evaluate(`[...${ROOT}.querySelectorAll("h1, [data-sheet-header] h2")].some((h) => h.offsetParent && new RegExp(${JSON.stringify(screen.title)}).test(h.textContent.trim()))`), `${screen.name} at ${width}`);
  await sleep(500);
}

test("pictures at 340 of 55, 17, 19, 20 and 26", { skip: skip || (!SHOTS && "no BOTTOM_BACK_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SHOP, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      await open(app, screen, 340);
      const m = await app.evaluate(MEASURE(screen.main));
      console.log(`${screen.name} at 340: main ${m.main?.width}, Back ${m.back?.width} x ${m.back?.height}`);
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${SHOTS}/${screen.name}-340-${process.env.BOTTOM_BACK_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
    }
  });
});

test("bottom row at 340, 360 and 393: Back is a 56px arrow-only square, the main button is wider, nothing overflows", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SHOP, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      for (const width of [340, 360, 393]) {
        const at = `${screen.name} at ${width}`;
        await open(app, screen, width);
        const m = await app.evaluate(MEASURE(screen.main));
        assert.equal(m.overflow, false, `${at}: nothing overflows`);
        if (screen.before === null) {
          assert.equal(m.backs, 0, `${at}: no Back on the Sell tab root`);
          continue;
        }
        assert.ok(m.back && m.main, `${at}: Back and the main button (${JSON.stringify(m)})`);
        assert.equal(m.back.words, "", `${at}: Back shows no word`);
        assert.equal(m.back.name, "Back", `${at}: the accessible name`);
        assert.ok(Math.abs(m.back.width - 56) < 0.6 && Math.abs(m.back.height - 56) < 0.6, `${at}: Back is 56x56 (${m.back.width} x ${m.back.height})`);
        assert.ok(Math.abs(m.main.height - 56) < 0.6 && Math.abs(m.main.top - m.back.top) < 0.6, `${at}: the same height, on one line`);
        assert.ok(m.back.left >= 0 && m.back.right <= m.main.left && m.main.right <= m.width + 0.5, `${at}: Back left of the main button, both inside`);
        assert.equal(m.main.cut, false, `${at}: the main label is not cut`);
        if (width === 340) assert.ok(m.main.width > screen.before + 1, `${at}: the main button is wider than before (${m.main.width} > ${screen.before})`);
      }
    }
  });
});
