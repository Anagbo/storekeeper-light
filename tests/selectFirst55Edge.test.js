import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 26 / rules_global.one_path_select_first parts 2 and 3: on 55 (phone, 340px) and D9 (1280px) a tap
// on Cash, MoMo, Owe or Split only selects it: mint #D1FAE5, 2px #03543F border, the 16px tick; Split keeps
// its dashed add look and, selected, adds the mint fill and the tick. Nothing navigates on the tap. The
// bottom button reads Done for Cash and Next for the others. Real Edge, real styles.

const MEASURE = `(() => {
  const visible = (el) => el.offsetParent;
  const read = (el) => {
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    const tick = el.querySelector("[data-tile-tick]"); const tr = tick && tick.getBoundingClientRect();
    return { name: el.getAttribute("aria-label") || el.textContent.replace(/\\s+/g, " ").trim(), pressed: el.getAttribute("aria-pressed") === "true", bg: cs.backgroundColor, border: cs.borderTopColor, borderStyle: cs.borderTopStyle, borderWidth: cs.borderTopWidth,
      height: r.height, left: r.left, right: r.right, tick: Boolean(tick), tickSize: tr ? tr.width : 0, tickInside: tr ? tr.right <= r.right + 0.5 && tr.top >= r.top - (el.closest("[data-sale-panel]") ? 4.5 : 0.5) : false };
  };
  const tiles = [...document.querySelectorAll("[data-payment-tile], [data-split-55]")].filter(visible).map(read);
  const bottom = [...document.querySelectorAll("button")].filter((b) => visible(b) && /^(Done|Next)$/.test(b.textContent.replace(/\\s+/g, " ").trim())).map((b) => ({ text: b.textContent.replace(/\\s+/g, " ").trim(), check: Boolean(b.querySelector("svg")), height: b.getBoundingClientRect().height }));
  return { tiles, bottom, innerWidth, scrollWidth: document.documentElement.scrollWidth, hasReview: /Review and charge|This sale/.test((document.querySelector("[data-charge-sheet]") ?? document.querySelector("main")).textContent) };
})()`;

const MINT = "rgb(209, 250, 229)";
const DARK_GREEN = "rgb(3, 84, 63)";

function check(m, label, chosen) {
  assert.ok(m.hasReview, `${label}: still on the review screen (the tap navigated nowhere)`);
  assert.equal(m.tiles.length, 4, `${label}: four choices`);
  const selected = m.tiles.filter((tile) => tile.pressed);
  assert.deepEqual(selected.map((tile) => tile.name), [chosen], `${label}: only ${chosen} is selected (aria-pressed)`);
  const [tile] = selected;
  assert.equal(tile.bg, MINT, `${label}: mint fill`);
  assert.ok(tile.tick && tile.tickInside, `${label}: the tick is inside the top-right corner`);
  assert.equal(Math.round(tile.tickSize), 16, `${label}: the tick is 16px`);
  const split = m.tiles.find((item) => item.name === "Split payment");
  assert.equal(split.borderStyle, "solid", `${label}: Split is never dashed (point 13)`);
  // Split keeps its own add-look border (the dark green of button_system.add_variants), selected or not.
  if (chosen === "Split payment") assert.equal(split.borderWidth, "2px", `${label}: Split keeps its 2px border`);
  else {
    assert.equal(tile.border, DARK_GREEN, `${label}: #03543F border`);
    assert.equal(tile.borderWidth, "2px", `${label}: 2px border`);
    assert.ok(!split.tick, `${label}: Split not selected has no tick`);
  }
  for (const other of m.tiles.filter((item) => !item.pressed)) assert.ok(!other.tick, `${label} ${other.name}: no tick`);
  for (const item of m.tiles) {
    assert.ok(item.height >= 47.5, `${label} ${item.name}: 48px or taller (${item.height})`);
    assert.ok(item.left >= -0.5 && item.right <= m.innerWidth + 0.5, `${label} ${item.name}: inside the screen`);
  }
  assert.equal(m.bottom.length, 1, `${label}: one bottom button`);
  assert.equal(m.bottom[0].text, chosen === "Cash" ? "Done" : "Next", `${label}: the bottom button`);
  assert.equal(m.bottom[0].check, chosen === "Cash", `${label}: the check icon only with Done`);
  assert.ok(m.bottom[0].height >= 47.5, `${label}: the bottom button is 48px or taller`);
  assert.ok(m.scrollWidth <= m.innerWidth, `${label}: nothing overflows`);
}

const CHOICES = [["^MoMo$", "MoMo"], ["^Owe$", "Owe"], ["^Split payment$", "Split payment"], ["^Cash$", "Cash"]];

test("Select first on 55 (340px) and D9 (1280px): a tap only selects; Done for Cash, Next for the others", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, where, steps] of [
      [340, "55", ["sell:amount", "Sell with items|Items, \\d+ added", "^Rice", "^Next"]],
      [1280, "D9", ["sell:amount", "Sell with items|Items, \\d+ added", "^Rice"]]
    ]) {
      await app.open("base", width, 900);
      await app.steps(steps);
      await app.shows("^Split payment");
      await sleep(300);
      check(await app.evaluate(MEASURE), `${where} ${width}px, start`, "Cash");
      for (const [source, name] of CHOICES) {
        await app.click(source);
        await sleep(250);
        check(await app.evaluate(MEASURE), `${where} ${width}px, ${name}`, name);
      }
    }
  });
});
