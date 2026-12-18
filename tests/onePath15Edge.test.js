import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 27 / rules_global.one_path_select_first 1, 5, 6 and 8, real Edge at 340, 360 and 393px and 1280px:
// 15 has no payment tiles; the bottom button is “Next · {total}”, on screen without scrolling the page,
// 48px or taller; at ₵0.00 it is disabled and the line “Type an amount first.” shows (15px #475569 on
// the phone). After a typed 5 the line goes and Next opens 55 (phone) with ONE typed-amount row and the four
// tiles, or D9 (1280px) with the Other amount row and the tiles enabled. Nothing scrolls sideways.

const SIZES = [[340, 640], [360, 667], [393, 852], [1280, 800]];

const MEASURE_15 = `(() => {
  const visible = (el) => el.offsetParent;
  const next = [...document.querySelectorAll("button")].find((b) => visible(b) && /^Next · /.test(b.textContent.replace(/\\s+/g, " ").trim()));
  const r = next && next.getBoundingClientRect();
  const why = document.getElementById("sell-done-why");
  const whyStyle = why && getComputedStyle(why);
  return {
    tiles: [...document.querySelectorAll("[data-payment-tile], [data-split-55]")].filter(visible).length,
    split: [...document.querySelectorAll("button")].some((b) => visible(b) && (b.getAttribute("aria-label") === "Split payment" || /^(Split|Done|Cash|MoMo|Owe)$/.test(b.textContent.trim()))),
    next: next && { text: next.textContent.replace(/\\s+/g, " ").trim(), disabled: next.disabled, describedBy: next.getAttribute("aria-describedby"), height: r.height, top: r.top, bottom: r.bottom },
    why: why && why.offsetParent ? { text: why.textContent.trim(), size: parseFloat(whyStyle.fontSize), color: whyStyle.color } : null,
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth, docScroll: document.documentElement.scrollHeight
  };
})()`;

const MEASURE_PAY = `(() => {
  const visible = (el) => el.offsetParent;
  const tiles = [...document.querySelectorAll("[data-payment-tile], [data-split-55]")].filter(visible).map((el) => ({ name: el.getAttribute("aria-label") || el.textContent.trim(), disabled: el.disabled }));
  // layout_v2 point 8 step b (V2-3): on the phone 55 is a sheet (a dialog) over 15; its rows are read there.
  const main = (document.querySelector("[data-charge-sheet]") ?? document.querySelector("main")).cloneNode(true);
  // D9's item grid has the Other amount tile (data-other-amount); only the sale's rows are counted.
  for (const tile of main.querySelectorAll("[data-other-amount]")) tile.remove();
  const text = main.textContent.replace(/\\s+/g, " ");
  return { tiles, others: (text.match(/Other amount/g) || []).length, text, innerWidth, scrollWidth: document.documentElement.scrollWidth };
})()`;

test("15 on the one path at 340, 360, 393 and 1280: no tiles, Next with its reason, then 55 or D9 with the typed amount", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const label = `${width}px`;
      const wide = width >= 768;
      await app.open("base", width, height);
      await app.steps(["sell:amount"]);
      await sleep(300);
      let m = await app.evaluate(MEASURE_15);
      assert.equal(m.tiles, 0, `${label}: no payment tiles on 15`);
      assert.equal(m.split, false, `${label}: no Split, Done, Cash, MoMo or Owe on 15`);
      assert.ok(m.next, `${label}: Next is there`);
      assert.equal(m.next.text, "Next · ₵0.00");
      assert.equal(m.next.disabled, true, `${label}: Next is disabled at ₵0.00`);
      assert.equal(m.next.describedBy, "sell-done-why", `${label}: Next names its reason`);
      assert.ok(m.next.height >= 47.5, `${label}: Next is 48px or taller (${m.next.height})`);
      assert.ok(m.next.top >= 0 && m.next.bottom <= m.innerHeight + 0.5, `${label}: Next is on screen (${m.next.top}-${m.next.bottom} of ${m.innerHeight})`);
      assert.ok(m.why, `${label}: the reason line shows`);
      assert.equal(m.why.text, "Type an amount first.");
      if (!wide) {
        assert.equal(m.why.size, 15, `${label}: the reason line is the 15px helper`);
        assert.equal(m.why.color, "rgb(71, 85, 105)", `${label}: #475569`);
      } else assert.ok(m.why.size >= 17, `${label}: the reason line is 17px or larger`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${label}: nothing scrolls sideways`);

      await app.steps(["^5$"]);
      await sleep(250);
      m = await app.evaluate(MEASURE_15);
      assert.equal(m.next.text, "Next · ₵5.00");
      assert.equal(m.next.disabled, false, `${label}: Next is enabled with an amount`);
      assert.ok(!m.why || m.why.text === "", `${label}: the reason line goes`);

      await app.steps(["^Next · "]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-split-55]")`), `${label}: ${wide ? "D9" : "55"}`);
      await sleep(300);
      const pay = await app.evaluate(MEASURE_PAY);
      assert.equal(pay.tiles.length, 4, `${label}: the four choices`);
      assert.ok(pay.tiles.every((tile) => !tile.disabled), `${label}: every choice is enabled for the keypad sale`);
      assert.equal(pay.others, 1, `${label}: ONE typed-amount row (Other amount)`);
      assert.match(pay.text, /₵5\.00/);
      assert.ok(pay.scrollWidth <= pay.innerWidth, `${label}: ${wide ? "D9" : "55"} does not scroll sideways`);
    }
  });
});
