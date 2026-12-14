import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { getLayout } from "../src/pos/layout.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.sell_items_first 1 and the screen 15 switch rule (ITEM 14, 12 Dec 2026): the Items | Amount
// switch ALWAYS shows on 15 with Amount selected; with lines in the sale the Items segment carries a round
// count badge (the same count as "{count} added.") named "Items, {count} added"; the dashed "+ Add items"
// button is gone for everybody; Items does what that button did.
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };

const BREAD = saleLine({ productId: productIdFor(1), name: "Bread", quantity: 1, unitPricePesewas: 500 }, { saved: true });
const RICE = saleLine({ productId: productIdFor(2), name: "Rice", quantity: 2, unitPricePesewas: 300 }, { saved: true });
const keptCart = (...saleItems) => ({ keptDrafts: { SellWithItems: { key: "sale-cart", draft: { saleItems } } } });

async function mount(params = {}, layout) {
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const went = [];
  const view = render({ type: Sell, props: { params, onNavigate: (route, next) => went.push([route, next]), onUpdateParams() {}, ...(layout && { layout }), loadLastSale: async () => null } });
  flushEffects(view);
  return { view, went };
}

const radios = (view) => [...walk(view.tree)].filter((node) => node.props?.role === "radio");
const radio = (view, name) => radios(view).find((node) => node.props["aria-label"] === name);
const badge = (view) => [...walk(view.tree)].find((node) => node.props?.["data-items-badge"] !== undefined);
const buttonTexts = (view) => [...walk(view.tree)].filter((node) => node.type === "button").map((node) => `${node.props["aria-label"] ?? ""} ${textOf(node)}`);

test("no items in the sale: the switch shows with Amount selected, no badge, Items is named Sell with items", async () => {
  const { view } = await mount();
  assert.equal(radios(view).length, 2);
  assert.equal(radio(view, "Sell by amount").props["aria-checked"], true);
  assert.equal(radio(view, "Sell with items").props["aria-checked"], false);
  assert.equal(badge(view), undefined);
});

test("two lines in the sale: Items carries the badge 2 and is named Items, 2 added; the hint says the same count", async () => {
  const { view } = await mount(keptCart(BREAD, RICE));
  assert.equal(radio(view, "Items, 2 added").props["aria-checked"], false);
  assert.equal(radio(view, "Sell by amount").props["aria-checked"], true);
  assert.equal(textOf(badge(view)), "2");
  assert.match(textOf(view.tree), /2 items added\. Your typed amount is added on top\./);
});

test("a typed Other amount is not counted in the badge, and the hint then says it is added on top", async () => {
  const { view } = await mount({ ...keptCart(BREAD, RICE), amountText: "2", amountPesewas: 200 });
  assert.equal(textOf(badge(view)), "2");
  assert.match(textOf(view.tree), /2 items added\. Your typed amount is added on top\./);
});

test("there is no + Add items button on 15, with or without items", async () => {
  for (const params of [{}, keptCart(BREAD)]) {
    const { view } = await mount(params);
    assert.deepEqual(buttonTexts(view).filter((text) => /Add items/.test(text)), []);
  }
});

test("tapping Items opens the items screen and keeps the draft (the typed amount travels as amountPesewas)", async () => {
  const { view, went } = await mount({ ...keptCart(BREAD), amountText: "2", amountPesewas: 200 });
  radio(view, "Items, 1 added").props.onClick();
  assert.equal(went.length, 1);
  assert.equal(went[0][0], "SellWithItems");
  assert.equal(went[0][1].amountPesewas, 200);
});

test("wide 15: the Items card keeps its hint and has no button; the switch shows on the left", async () => {
  const { view } = await mount(keptCart(BREAD, RICE), getLayout(1024));
  assert.equal(radios(view).length, 2);
  assert.equal(textOf(badge(view)), "2");
  const hint = [...walk(view.tree)].find((node) => node.props?.["data-items-hint"] !== undefined);
  assert.match(textOf(hint), /2 items added/);
  assert.deepEqual(buttonTexts(view).filter((text) => /Add items/.test(text)), []);
});

const SEEDS = {
  two: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: "Rice", pricePesewas: 300 });`,
  none: `await setPreference("posSetupCompleted", true);`
};

const SWITCH = `(() => {
  const group = document.querySelector('[role="radiogroup"]');
  const radios = group ? [...group.querySelectorAll('[role="radio"]')] : [];
  const badge = document.querySelector("[data-items-badge]");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    shown: !!group && !!group.offsetParent,
    heights: radios.map((r) => r.getBoundingClientRect().height),
    names: radios.map((r) => r.getAttribute("aria-label")),
    badge: badge ? badge.textContent : null,
    addItems: [...document.querySelectorAll("main button")].some((b) => /Add items/.test(b.textContent))
  };
})()`;

test("340px in Edge: two items in the sale, Amount: the switch and badge 2 show, no overflow, 48px targets; Items opens the items screen with the lines", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("two", 340, 640);
    await app.click("^Sell$");
    for (const tile of ["^Bread", "^Rice"]) {
      await app.click(tile);
      await sleep(200);
      await app.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((el) => /^Add 1/.test(el.textContent.trim()) && el.offsetParent); if (b) b.click(); return true; })()`);
    }
    await app.shows("Next · ");
    await app.click("^Sell by amount$");
    const step = await waitFor(async () => {
      const s = await app.evaluate(SWITCH);
      return s.badge && s;
    }, "15 with the switch and the badge");
    assert.equal(step.shown, true);
    assert.equal(step.badge, "2");
    assert.deepEqual(step.names, ["Items, 2 added", "Sell by amount"]);
    assert.ok(step.heights.every((height) => height >= 48), `targets are 48px or taller (${step.heights})`);
    assert.equal(step.addItems, false, "no + Add items button");
    assert.ok(step.scrollWidth <= step.innerWidth, `no sideways scroll (${step.scrollWidth})`);
    await app.click("^Items, 2 added$");
    await app.shows("Next · ");
    await app.shows("Show this sale");
  });
});

test("340px in Edge: no item in the shop, the switch shows on 15 and Items opens the empty items screen", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("none", 340, 640);
    await app.click("^Sell$");
    const step = await waitFor(async () => {
      const s = await app.evaluate(SWITCH);
      return s.shown && s;
    }, "15 with the switch and no item in the shop");
    assert.equal(step.badge, null);
    assert.deepEqual(step.names, ["Sell with items", "Sell by amount"]);
    await app.click("^Sell with items$");
    await waitFor(async () => /You have no items yet/.test(await app.evaluate(`document.querySelector("main").textContent`)), "the empty items screen");
  });
});

// ITEM 30 (14 Dec 2026): the hint is the same with or without a typed amount; item for 1, items for 2 or more.
test("the hint reads {count} item(s) added with the typed amount added on top, typed or not; never the old sentences", async () => {
  for (const [count, expected] of [[1, "1 item added. Your typed amount is added on top."], [2, "2 items added. Your typed amount is added on top."], [3, "3 items added. Your typed amount is added on top."], [12, "12 items added. Your typed amount is added on top."]]) {
    const lines = Array.from({ length: count }, (_, i) => saleLine({ productId: productIdFor(i + 1), name: `Item ${i + 1}`, quantity: 1, unitPricePesewas: 100 }, { saved: true }));
    for (const typed of [undefined, 250]) {
      const { view } = await mount({ ...keptCart(...lines), ...(typed && { amountPesewas: typed }) });
      const text = textOf(view.tree);
      assert.ok(text.includes(expected), `${count} lines, typed ${typed}: ${expected}`);
      assert.doesNotMatch(text, /The amount is the items total/);
    }
  }
});
