import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// ITEM 33, rules_global.one_path_select_first_collect, in real Edge: the Collect sheet (25) and Pay part (26)
// at 340, 360 and 393px, and the 25 dialog from the Owed pane at 1280px. A tile tap only selects (the screen
// stays, aria-pressed, Split payment mint with the 2px border and the tick), the main button reads Received
// with Cash and Next with MoMo or Split payment, Next with Split payment opens 27 with the MoMo part when MoMo
// was selected, Back returns with Split payment selected. Every tile and the main button inside the screen,
// 48px or taller, label not cut; no sideways scroll.

const STATE = `(() => {
  const scope = document.querySelector("[data-wide-dialog]") || document.querySelector("[role=dialog]") || document.querySelector("main");
  const buttons = [...scope.querySelectorAll("button")].filter((b) => b.offsetParent);
  const label = (b) => b.textContent.replace(/\\s+/g, " ").trim();
  const byName = (re) => buttons.find((b) => re.test(b.getAttribute("aria-label") || "") || re.test(label(b)));
  const box = (b) => {
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const cs = getComputedStyle(b);
    const text = [...b.querySelectorAll("span")].at(-1) || b;
    return { pressed: b.getAttribute("aria-pressed"), disabled: b.disabled, bg: cs.backgroundColor, borderStyle: cs.borderTopStyle, height: r.height, left: r.left, right: r.right, cut: text.scrollWidth > text.clientWidth + 1, tick: !!b.querySelector("[data-tile-tick]"), text: label(b) };
  };
  const main = buttons.find((b) => /^(Received|Next)$/.test(label(b)));
  return {
    cash: box(byName(/^Cash$/)), momo: box(byName(/^MoMo$/)), split: box(byName(/^Split payment$/)), main: box(main),
    notConfirmed: /Not confirmed yet/.test(document.body.innerText),
    scrollWidth: document.documentElement.scrollWidth, innerWidth
  };
})()`;

const MINT = "rgb(209, 250, 229)";

function checkLayout(s, where, width) {
  assert.ok(s.scrollWidth <= s.innerWidth, `${where}: no sideways scroll`);
  for (const name of ["cash", "momo", "split", "main"]) {
    const b = s[name];
    assert.ok(b, `${where}: ${name} shows`);
    assert.ok(b.height >= 48, `${where}: ${name} is ${b.height}px high (48 or more)`);
    assert.ok(b.left >= -0.5 && b.right <= width + 0.5, `${where}: ${name} inside the screen`);
    if (name !== "main") assert.equal(b.cut, false, `${where}: ${name} label not cut`);
  }
}

async function state(app, check, what) {
  return waitFor(async () => {
    const s = await app.evaluate(STATE);
    return s && check(s) ? s : false;
  }, what);
}

async function selectFirst(app, where, width) {
  let s = await state(app, (s) => s.cash && s.main, `${where}: the tiles`);
  checkLayout(s, where, width);
  assert.equal(s.cash.pressed, "true", `${where}: Cash selected by default`);
  assert.equal(s.main.text, "Received", `${where}: Received with Cash`);
  await app.click("^MoMo$");
  s = await state(app, (s) => s.momo?.pressed === "true", `${where}: MoMo selected`);
  assert.equal(s.main.text, "Next", `${where}: Next with MoMo`);
  assert.equal(s.cash.pressed, "false");
  await app.click("^Split payment$");
  s = await state(app, (s) => s.split?.pressed === "true", `${where}: Split payment selected`);
  assert.equal(s.main.text, "Next", `${where}: Next with Split payment`);
  assert.equal(s.split.bg, MINT, `${where}: Split payment selected has the mint fill`);
  assert.equal(s.split.borderStyle, "solid", `${where}: Split payment is never dashed (point 13)`);
  assert.equal(s.split.tick, true, `${where}: the tick shows`);
  assert.equal(s.momo.pressed, "false");
  checkLayout(s, `${where} (Split payment selected)`, width);
  // Next opens 27 with the MoMo part (MoMo was selected before Split payment); Back keeps Split payment.
  await app.click("^Next$");
  await state(app, (s) => s.notConfirmed, `${where}: 27 with the MoMo part, not confirmed yet`);
  await app.click("^Back$");
  await state(app, (s) => s.split?.pressed === "true" && s.main?.text === "Next", `${where}: back with Split payment selected`);
}

test("ITEM 33: select first on 25 and 26 at 340, 360 and 393px", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 360, 393]) {
      await app.open("base", width, 800);
      await app.steps(["^Owed$", "^Collect from Amoto"]);
      await selectFirst(app, `25 at ${width}px`, width);
      await app.steps(["^Pay part$", "^5$"]);
      await sleep(150);
      await selectFirst(app, `26 at ${width}px`, width);
    }
  });
});

test("ITEM 33: select first on the 25 dialog from the Owed pane at 1280px", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("base", 1280, 800);
    await waitFor(() => app.evaluate(`(() => { const b = document.querySelector('[data-side-row="PeopleWhoOweYou"]'); if (!b) return false; b.click(); return true; })()`), "the Owed side row");
    await app.click("^Collect");
    await selectFirst(app, "25 at 1280px", 1280);
  });
});
