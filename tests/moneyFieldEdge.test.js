import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// UI polish 3, item 10 (rules_global.money_fields) in real Edge at 340 and 1280: on Edit item (40) the
// Price and Cost fields, and the Money spent field (44), show the shop symbol right next to the number
// (the symbol's right edge within 12px of the number's left edge), both right-aligned in the field. Add
// debt (53) has no typed money field (the keypad display is exempt): its amount is checked the same way.
const ALL_SEEDS = { ...SEEDS, items: `await setPreference("posSetupCompleted", true); await createProduct({ name: "Bread", pricePesewas: 1250 });` };

// For each money field: the symbol box, the number's left edge (the input's right content edge minus
// the text width measured with the input's own font) and the field box's right content edge.
const MEASURE_FIELDS = `(() => {
  const canvas = document.createElement("canvas").getContext("2d");
  return [...document.querySelectorAll("[data-money-field]")].filter((el) => el.getClientRects().length).map((box) => {
    const symbol = box.querySelector("[data-money-symbol]").getBoundingClientRect();
    const input = box.querySelector("input");
    const style = getComputedStyle(input);
    canvas.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
    const text = input.value || input.placeholder;
    const inputBox = input.getBoundingClientRect();
    const contentRight = inputBox.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    const numberLeft = contentRight - canvas.measureText(text).width;
    const boxStyle = getComputedStyle(box);
    const boxRight = box.getBoundingClientRect().right - parseFloat(boxStyle.paddingRight) - parseFloat(boxStyle.borderRightWidth);
    return { name: input.getAttribute("aria-label"), text, symbolRight: symbol.right, symbolLeft: symbol.left, numberLeft, contentRight, boxRight, align: style.textAlign, scroll: document.documentElement.scrollWidth <= innerWidth };
  });
})()`;

// The Add debt amount: one formatted string; the symbol and the number measured with a Range.
const MEASURE_DEBT = `(() => {
  const strong = document.querySelector("[data-debt-amount] strong");
  const node = strong.firstChild;
  const text = node.textContent;
  const at = text.search(/\\d/);
  const range = document.createRange();
  range.setStart(node, 0); range.setEnd(node, at);
  const symbol = range.getBoundingClientRect();
  range.setStart(node, at); range.setEnd(node, text.length);
  const number = range.getBoundingClientRect();
  const box = document.querySelector("[data-debt-amount]");
  const style = getComputedStyle(box);
  return { text, symbolRight: symbol.right, numberLeft: number.left, numberRight: number.right, boxRight: box.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth) };
})()`;

function checkFields(fields, at) {
  assert.ok(fields.length > 0, `${at}: money fields shown`);
  for (const f of fields) {
    assert.match(f.name, /, Ghana cedis$/, `${at}: accessible name ${f.name}`);
    assert.ok(f.symbolRight <= f.numberLeft + 1, `${at} ${f.name}: the symbol is before the number (${JSON.stringify(f)})`);
    assert.ok(f.numberLeft - f.symbolRight <= 12, `${at} ${f.name}: the symbol is within 12px of the number (${(f.numberLeft - f.symbolRight).toFixed(1)}px)`);
    assert.equal(f.align, "right", `${at} ${f.name}: right-aligned text`);
    assert.ok(Math.abs(f.boxRight - f.contentRight) <= 2, `${at} ${f.name}: the number sits at the field's right edge (${f.contentRight} vs ${f.boxRight})`);
    assert.ok(f.scroll, `${at}: no sideways scroll`);
  }
}

test("money fields: symbol next to the number, right-aligned (340, 1280)", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: ALL_SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = String(width);
      // 40 Edit item: Price (typed) and Cost (empty: the grey symbol and 0.00).
      await app.open("items", width, height);
      if (width < 768) await app.steps(["^Menu", "^Items"]);
      else await app.click("^Items$");
      await app.click("^Bread");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-money-field]").length >= 2`), `${at}: Edit item fields`);
      await sleep(200);
      const item = await app.evaluate(MEASURE_FIELDS);
      checkFields(item, `${at} Edit item`);
      assert.ok(item.some((f) => f.text === "12.50") && item.some((f) => f.text === "0.00"), `${at}: price typed, cost empty (${item.map((f) => f.text)})`);

      // 44 Money spent: an amount typed.
      await app.open("base", width, height);
      await app.click("^Money spent$|^Spent");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-money-field] input")`), `${at}: Money spent field`);
      await app.evaluate(`document.querySelector("[data-money-field] input").focus()`);
      await app.type("1234.5");
      await sleep(150);
      checkFields(await app.evaluate(MEASURE_FIELDS), `${at} Money spent`);

      // 53 Add debt: the keypad amount.
      await app.open("base", width, height);
      await app.steps(["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^5$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-debt-amount]")`), `${at}: Add debt amount`);
      const debt = await app.evaluate(MEASURE_DEBT);
      assert.match(debt.text, /^(?<!GH)₵15\.00$/, `${at}: ${debt.text}`);
      assert.ok(debt.numberLeft - debt.symbolRight <= 12 && debt.numberLeft >= debt.symbolRight - 1, `${at} Add debt: symbol next to the number`);
      assert.ok(Math.abs(debt.boxRight - debt.numberRight) <= 2, `${at} Add debt: right-aligned`);
    }
  });
});
