import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.visual_system 16b c (17 Dec 2026): text on the soft grey (#F1F5F9: the soft tiles; the page
// too until 20 Dec 2026, when it became white) uses #475569 or darker, never #64748B (4.34:1 on the grey). Real Edge:
// every visible text node whose nearest painted background is #F1F5F9, on Sell, Items, Owed, Money and 24 at
// 340 and 360px, measures at least 4.5:1 against that grey. Disabled controls are left out (their own rule).
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const TODAY = `${SEEDS.base}
    await recordCreditSale({ name: "Ama", amountPesewas: 1500, now: Date.now() - 60000 });
    await recordExpense({ amountPesewas: 300, paidAmountPesewas: 300, category: "transport", note: "", now: Date.now() - 30000 });`;

const TEXT_ON_GREY = `(() => {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
  const hex = (a) => "#" + a.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  const fill = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 0) return c; } return [255, 255, 255, 255]; };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const found = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    const el = node.parentElement;
    if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") continue;
    if (el.closest("button:disabled, [aria-disabled=true]")) continue;
    const bg = fill(el);
    if (hex(bg) !== "#F1F5F9") continue;
    const color = rgb(getComputedStyle(el).color);
    found.push({ text: node.textContent.trim().slice(0, 40), color: hex(color), ratio: Math.round(ratio(color, bg) * 100) / 100 });
  }
  return found;
})()`;

test("16b c: every text directly on the grey page is 4.5:1 or more on Sell, Items, Owed, Money and 24 (340, 360px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { today: TODAY }, env: ENV }, async (app) => {
    for (const width of [340, 360]) {
      await app.open("today", width, 740);
      const seen = [];
      const check = async (screen) => {
        await sleep(500);
        const texts = await app.evaluate(TEXT_ON_GREY);
        seen.push(...texts);
        const low = texts.filter((text) => text.ratio < 4.5);
        assert.deepEqual(low, [], `${width}px ${screen}: text on the grey under 4.5:1`);
      };
      await check("Sell");
      await app.tab("Items"); await check("Items");
      await app.tab("Owed"); await check("Owed");
      // V2-3b: Home's content is the Home slot; the Money slot is My money 33.
      await app.tab("Home"); await check("Home");
      await app.tab("Money"); await check("Money");
      await app.menuRow("Today’s transactions"); await check("24");
      // The check measured something: the screen titles and the soft tiles' words sit on the grey.
      assert.ok(seen.length >= 10, `${width}px: text on the grey was found (${seen.length})`);
    }
  });
});
