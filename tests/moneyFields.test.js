import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { CURRENCY_ALLOW_FILES, CURRENCY_ALLOW_I18N_KEYS } from "./currencyFieldAllowList.js";
import { loadJsx, render, walk } from "./helpers/renderJsx.js";
import { SCREEN_SYMBOL } from "./helpers/money.js";

// UI polish 3, item 10: rules_global.money_fields. (a) MoneyField draws the shop currency's symbol
// (Ghana, Nigeria by switching the shop, no code change); (b) its placeholder is the shop's exponent;
// (c) no currency symbol or code written by hand in a field label, placeholder or component.

const GH = { country: "GH", currency: "GHS", currencyExponent: 2 };
const NG = { country: "NG", currency: "NGN", currencyExponent: 2 };

async function field(shop, props = {}) {
  const entry = await loadJsx("tests/helpers/moneyFieldEntry.js");
  entry.updateShopState(shop);
  const view = render({ type: entry.MoneyField, props: { label: "Price", value: "", onValue() {}, ...props } });
  const nodes = [...walk(view.tree)];
  return {
    entry,
    symbol: nodes.find((node) => node.props?.["data-money-symbol"] !== undefined),
    input: nodes.find((node) => node.type === "input")
  };
}

const classSet = (node) => new Set(String(node.props.className).split(/\s+/).filter(Boolean));
const textOfSymbol = (node) => [node.props.children].flat().join("");

test("(a) the symbol comes from the shop currency: Ghana, then Nigeria with no code change", async () => {
  const ghana = await field(GH, { value: "12.50" });
  assert.match(textOfSymbol(ghana.symbol), /₵/);
  assert.equal(ghana.input.props["aria-label"], "Price, Ghana cedis");
  assert.equal(ghana.symbol.props["aria-hidden"], "true", "the name says the currency once");
  const nigeria = await field(NG, { value: "12.50" });
  assert.equal(textOfSymbol(nigeria.symbol), "₦");
  assert.equal(nigeria.input.props["aria-label"], "Price, Nigerian naira");
  // Same size and weight as the number; slate, the number right-aligned.
  const symbolClasses = classSet(nigeria.symbol);
  for (const name of ["text-lg", "font-bold"]) {
    const both = await field(GH, { value: "1", textClassName: "text-lg font-bold" });
    assert.ok(classSet(both.symbol).has(name) && classSet(both.input).has(name), `${name} on both`);
  }
  assert.ok(symbolClasses.has("text-[#475569]"), "slate while a number is typed");
  assert.ok(classSet(nigeria.input).has("text-right"));
});

test("(b) empty: the symbol and the shop's 0.00 are placeholder grey; the exponent is the shop's", async () => {
  const empty = await field(GH);
  assert.equal(empty.input.props.placeholder, "0.00");
  assert.notEqual(empty.input.props["data-example-placeholder"], undefined, "placeholder grey");
  assert.ok(classSet(empty.symbol).has("text-[#64748B]"), "the symbol is placeholder grey too");
  assert.equal((await field({ ...GH, currencyExponent: 0 })).input.props.placeholder, "0");
  assert.equal((await field({ ...NG, currencyExponent: 3 })).input.props.placeholder, "0.000");
  (await loadJsx("tests/helpers/moneyFieldEntry.js")).updateShopState(GH);
});

// (c) The scan.
const SIGN = /(?<!GH)₵|₵|₦|\bGHS\b|\bNGN\b/;

function sourceFiles(dir) {
  return readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(jsx|js)$/.test(entry.name) ? [path] : [];
  });
}

// The code without comments (block and line comments; a "//" inside a string is rare enough here).
function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

test("(c) no currency symbol or code by hand in a field label, placeholder or component", () => {
  const problems = [];
  for (const path of sourceFiles("src")) {
    if (Object.hasOwn(CURRENCY_ALLOW_FILES, path)) continue;
    const lines = withoutComments(readFileSync(new URL(`../${path}`, import.meta.url), "utf8")).split("\n");
    lines.forEach((line, index) => {
      if (!SIGN.test(line)) return;
      if (path === "src/pos/i18n.js" || path === "src/pos/startTexts.js") {
        const key = /^\s*"([^"]+)":/.exec(line)?.[1];
        if (key && Object.hasOwn(CURRENCY_ALLOW_I18N_KEYS, key)) return;
      }
      problems.push(`${path}:${index + 1} ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(problems, [], "write the currency through MoneyField or the money formatter (allow-list: tests/currencyFieldAllowList.js)");
});

test("(c) money field labels and every placeholder are free of currency signs", async () => {
  const { fieldPlaceholder } = await loadJsx("tests/helpers/moneyFieldEntry.js");
  const { posText } = await import("../src/pos/i18n.js");
  for (const key of ["items.price", "items.cost", "credit.howMuchEachTime", "credit.amountPaidToday", "expense.paidNow", "expense.amount", "supplier.paymentAmount"]) {
    assert.doesNotMatch(posText(key), SIGN, key);
  }
  for (const type of ["money", "personName", "itemName", "note", "quantity"]) assert.doesNotMatch(fieldPlaceholder(type), SIGN, type);
});

test("(d) the hidden amount takes the shop currency symbol from the money formatter: Ghana, then Nigeria", async () => {
  const entry = await loadJsx("tests/helpers/moneyFieldEntry.js");
  const shown = () => [...walk(render({ type: entry.HiddenAmount, props: {} }).tree)]
    .find((node) => node.props?.["data-hidden-amount"] !== undefined);
  const textOfNode = (node) => [node.props.children].flat().join("");
  try {
    entry.updateShopState(GH);
    assert.equal(textOfNode(shown()), `${SCREEN_SYMBOL} ••••`);
    assert.equal(shown().props["aria-label"], "Amount hidden");
    entry.updateShopState(NG);
    assert.equal(textOfNode(shown()), "₦ ••••");
    assert.equal(entry.hiddenAmountText(), "₦ ••••");
    assert.doesNotMatch(textOfNode(shown()), /(?<!GH)₵|₵/);
  } finally {
    entry.updateShopState(GH);
  }
});
