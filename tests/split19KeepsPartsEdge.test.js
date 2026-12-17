import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, MEASURE_BUTTONS, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import { screenMoney } from "./helpers/money.js";

// ITEM 31 in real Edge: 19 A little at a time, Split payment. At 340 and 393 (phone) and 1280 (wide 19):
// Split, a Cash part and a MoMo part, Done: Cash, MoMo and Split payment show; Split is selected (green
// fill, tick, still dashed), Cash and MoMo are not; the Paying today panel shows the parts. Back to the
// customer and A little at a time again brings the same state. Cash then drops the parts; Split again
// opens with Cash for the whole amount paid today.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [[340, 800], [393, 852], [1280, 800]];

const TILES = `(() => {
  const tiles = [...document.querySelectorAll("main button")].filter((b) => b.offsetParent);
  const pick = (re) => tiles.find((b) => re.test((b.getAttribute("aria-label") || b.textContent).replace(/\\s+/g, " ").trim()));
  const look = (b) => {
    if (!b) return null;
    const cs = getComputedStyle(b);
    return { pressed: b.getAttribute("aria-pressed"), dashed: cs.borderTopStyle === "dashed", solid: cs.borderTopStyle === "solid" && parseFloat(cs.borderTopWidth) === 2, bg: cs.backgroundColor, tick: !!b.querySelector("span.rounded-full svg"), height: b.getBoundingClientRect().height };
  };
  const panel = document.querySelector("[data-paying-today]") ?? [...document.querySelectorAll("main *")].find((n) => n.children.length < 12 && /^Paying today/.test(n.textContent.trim()) && n.offsetParent);
  const amount = document.querySelector('input[aria-label^="Amount paid today"]');
  return { cash: look(pick(/^Cash$/)), momo: look(pick(/^MoMo$/)), split: look(pick(/^Split payment$/)), panel: panel ? panel.textContent.replace(/\\s+/g, " ").trim() : null, amountDisabled: amount ? amount.disabled : null, amountValue: amount ? amount.value : null };
})()`;

// Types into the first visible field, replacing what it holds.
async function typeOver(app, text) {
  await waitFor(() => app.evaluate(`(() => { const f = [...document.querySelectorAll("main input")].find((el) => el.offsetParent && !el.disabled && !el.readOnly); if (!f) return false; f.focus(); f.select(); return true; })()`), "a text field");
  await app.type(text);
  await sleep(200);
}

const readTiles = (app, what) => waitFor(() => app.evaluate(TILES), what);

async function checkLayout(app, at) {
  const m = await app.evaluate(MEASURE_BUTTONS);
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
  // The header’s own “On this device” chip is the app-wide header (headerShortChipEdge), not this screen.
  for (const c of m.controls.filter((control) => control.text !== "On this device")) {
    assert.ok(c.height >= 47.5, `${at}: "${c.text || c.label}" is ${c.height}px tall`);
    assert.ok(!c.overflow, `${at}: "${c.text || c.label}" overflows`);
    assert.ok(c.left >= -0.5 && c.right <= m.innerWidth + 0.5, `${at}: "${c.text || c.label}" is inside the screen`);
  }
}

test("19 Split: parts and the three tiles come back after Done and Back; Cash drops the parts; Split again opens with Cash (340, 393, 1280px)", { skip: SKIP, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      const at = `${width}px`;
      await app.open("base", width, height);
      await app.steps(["sell:amount", "^8$", "^0$", "^Owe$", "^[AK]?Amoto", "^Next", "A little at a time"]);
      await app.steps(["type:2", "^Today$"]);
      const before = await readTiles(app, `${at}: the payment tiles`);
      const paidToday = before.amountValue;
      assert.ok(paidToday, `${at}: Amount paid today has a value`);

      // 27: a Cash part and a MoMo part.
      await app.steps(["^Split payment$"]);
      await app.shows("Done$");
      await app.steps(["^Edit Cash amount$"]);
      await typeOver(app, "1");
      await app.steps(["^Save$", "^MoMo$"]);
      await typeOver(app, "1");
      await app.steps(["^Save$"]);
      await app.shows("Customer sends to my number");
      await app.steps(["Customer sends to my number"]);
      await app.shows("Done$");
      await app.steps(["^Done$"]);

      const done = await waitFor(async () => {
        const s = await app.evaluate(TILES);
        return s && s.split && s.split.pressed === "true" ? s : null;
      }, `${at}: 19 with Split selected after Done`);
      assert.ok(done.cash && done.momo && done.split, `${at}: Cash, MoMo and Split payment all show`);
      assert.notEqual(done.cash.pressed, "true", `${at}: Cash is not selected`);
      assert.notEqual(done.momo.pressed, "true", `${at}: MoMo is not selected`);
      assert.ok(done.split.solid && !done.split.dashed, `${at}: Split keeps its 2px border and is never dashed (point 13)`);
      assert.ok(done.split.tick, `${at}: Split shows the tick`);
      assert.equal(done.split.bg, "rgb(209, 250, 229)", `${at}: Split has the mint #D1FAE5 fill`);
      assert.ok(!before.split.tick && !before.split.dashed && before.split.bg === "rgb(255, 255, 255)", `${at}: Split not selected is the secondary white (16b a), never dashed, no tick`);
      assert.ok(done.panel && /Paying today/.test(done.panel), `${at}: the Paying today panel shows`);
      assert.equal(done.amountDisabled, true, `${at}: Amount paid today is disabled while parts exist`);
      const reason = await app.evaluate(`document.querySelector('input[aria-label^="Amount paid today"]')?.getAttribute("aria-describedby") ?? null`);
      const reasonText = reason ? await app.evaluate(`document.getElementById(${JSON.stringify(reason)})?.textContent.trim() ?? null`) : null;
      console.log(`${at}: amount field disabled, aria-describedby = ${reason}, its text = ${JSON.stringify(reasonText)}`);
      await checkLayout(app, `${at} after Done`);

      // Back to When will {Name} pay, then A little at a time again: the same state.
      await app.steps(["^Back$"]);
      await app.shows("A little at a time");
      await app.steps(["A little at a time"]);
      const back = await waitFor(async () => {
        const s = await app.evaluate(TILES);
        return s && s.split && s.split.pressed === "true" ? s : null;
      }, `${at}: the same state after Back and again`);
      assert.deepEqual(back, done, `${at}: same tiles, panel and amount`);
      await checkLayout(app, `${at} after Back`);

      // Cash drops the parts.
      await app.steps(["^Cash$"]);
      await sleep(300);
      const cash = await readTiles(app, `${at}: after Cash`);
      assert.equal(cash.cash.pressed, "true", `${at}: Cash is selected`);
      assert.notEqual(cash.split.pressed, "true", `${at}: Split is no longer selected`);
      assert.equal(cash.amountDisabled, false, `${at}: Amount paid today is editable again`);
      // Split again with Cash selected: Cash for the full amount paid today.
      await app.steps(["^Split payment$"]);
      await app.shows("Done$");
      const shown = await app.evaluate(`document.querySelector("main").textContent.replace(/\\s+/g, " ")`);
      assert.match(shown, /Cash/, `${at}: 27 shows Cash`);
      assert.ok(shown.includes(screenMoney(Math.round(Number(cash.amountValue.replace(/[^0-9.]/g, "")) * 100))), `${at}: Cash for the full ${cash.amountValue}`);
      await checkLayout(app, `${at} on 27`);
    }
  });
});
