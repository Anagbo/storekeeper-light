import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { getLayout } from "../src/pos/layout.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wide 15 (D2, D15; wide_layout.screens["15 Sell"] and same_as_phone): only the layout changes. Every
// phone control is there with the same label and accessible name, the taps go to the same places,
// typed keys give the same pesewas as the keypad, the large-amount check still asks, and the Last
// sale box is the read-only addition.

const WIDTHS = [768, 1024, 1280, 1440];
const name = (node) => node.props["aria-label"] ?? textOf(node).trim();
const buttons = (tree) => [...walk(tree)].filter((node) => node.type === "button");

async function session(width, params = {}, extra = {}) {
  const listeners = [];
  globalThis.window = { addEventListener: (type, fn) => { if (type === "keydown") listeners.push(fn); }, removeEventListener() {} };
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const app = { routes: [], saves: [], params: { ...params } };
  app.mount = () => {
    app.view = render({
      type: Sell,
      props: {
        params: app.params,
        layout: getLayout(width),
        onNavigate: (route, next) => app.routes.push([route, next]),
        onUpdateParams: (patch) => { app.params = { ...app.params, ...patch }; },
        recordSale: async (details) => { app.saves.push(details); return { id: "t1", ...details }; },
        loadLastSale: async () => null,
        ...extra
      }
    });
    flushEffects(app.view);
  };
  app.refresh = () => { app.view.rerender(); flushEffects(app.view); };
  app.tap = (label) => { buttons(app.view.tree).find((node) => name(node) === label).props.onClick(); app.refresh(); };
  app.press = (key) => { listeners.at(-1)({ key, target: null, preventDefault() {} }); app.refresh(); };
  app.mount();
  return app;
}

const controlNames = (tree) => buttons(tree).map(name).filter((label) => label !== "Split").sort();

// one_path_select_first 1 and 6 (ITEM 27): 15 has no payment row and no save on any width; the bottom
// button is always “Next · {total}” and opens 55. Its disabled reason is “Type an amount first.”
const nextButton = (tree) => buttons(tree).find((node) => /^Next · /.test(name(node)));

test("wide 15: the same controls with the same accessible names as the phone, at 768, 1024, 1280 and 1440", async () => {
  const phone = await session(393);
  const expected = controlNames(phone.view.tree);
  for (const label of ["Next · ₵0.00", "Sell with items", "Delete last digit"]) assert.ok(expected.includes(label), `phone has ${label}`);
  for (const label of ["Cash", "MoMo", "Owe", "Split payment", "Done"]) assert.ok(!expected.includes(label), `phone has no ${label} on 15`);
  for (const width of WIDTHS) {
    const wide = await session(width);
    assert.deepEqual(controlNames(wide.view.tree), expected, `${width}: same controls and names`);
    const text = textOf(wide.view.tree);
    assert.match(text, /Customer pays/);
    assert.doesNotMatch(text, /How is it paid\?/, `${width}: no payment row`);
    assert.match(text, /Type an amount first\./, `${width}: why Next is disabled`);
    assert.doesNotMatch(text, /Then press Done or Enter/);
    const next = nextButton(wide.view.tree);
    assert.equal(next.props.disabled, true);
    assert.equal(next.props["aria-describedby"], "sell-done-why");
  }
});

test("wide 15: with an amount Next is enabled and the reason line is empty; Next opens 55 with the amount and no lines", async () => {
  const app = await session(1280);
  app.tap("1"); app.tap("2");
  const next = nextButton(app.view.tree);
  assert.equal(name(next), "Next · ₵12.00");
  assert.equal(next.props.disabled, false);
  assert.doesNotMatch(textOf(app.view.tree), /Type an amount first/);
  next.props.onClick();
  app.tap("Sell with items");
  assert.deepEqual(app.routes.map(([route]) => route), ["ReviewAndPay", "SellWithItems"]);
  assert.deepEqual(app.routes[0][1], { amountPesewas: 1200, saleItems: [] });
});

test("wide 15: typed keys give the same pesewas as the keypad, and Enter is Next with the same params", async () => {
  const typed = await session(1024);
  for (const key of ["4", "5", ",", "5"]) typed.press(key);
  const padded = await session(393);
  for (const key of ["4", "5", ".", "5"]) padded.tap(key);
  assert.match(textOf(typed.view.tree), /(?<!GH)₵45\.50/);
  assert.equal(typed.params.amountPesewas, padded.params.amountPesewas);
  assert.equal(typed.params.amountPesewas, 4550);
  typed.press("Enter");
  nextButton(padded.view.tree).props.onClick();
  assert.deepEqual(typed.routes, padded.routes, "the same 55 on wide and phone");
  assert.deepEqual(typed.routes, [["ReviewAndPay", { amountPesewas: 4550, saleItems: [] }]]);
  assert.equal(typed.saves.length + padded.saves.length, 0, "15 saves nothing");
});

test("wide 15: no large-amount question on 15 (it moved to 55); Enter goes to 55", async () => {
  const app = await session(1280);
  for (const key of "2000") app.press(key);
  app.press("Enter");
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.refresh();
  assert.equal(app.saves.length, 0, "not saved");
  assert.doesNotMatch(textOf(app.view.tree), /Large amount/);
  assert.deepEqual(app.routes.map(([route]) => route), ["ReviewAndPay"]);
});

test("wide 15: the draft comes back from the route parameters (a sidebar trip and Back)", async () => {
  const app = await session(1280);
  app.tap("1"); app.tap("2"); app.tap("5");
  const kept = app.params;
  const back = await session(1280, kept);
  assert.match(textOf(back.view.tree), /(?<!GH)₵125\.00/);
});

test("wide 15: the Last sale box shows a sale read by the loader; the phone never shows it", async () => {
  const sale = async () => ({ amountPesewas: 800, method: "cash", timestamp: Date.now() });
  const wide = await session(1280, {}, { loadLastSale: sale });
  await new Promise((resolve) => setTimeout(resolve, 10));
  wide.refresh();
  assert.match(textOf(wide.view.tree), /Last sale(?<!GH)₵8\.00 · Cash/);
  const phone = await session(393, {}, { loadLastSale: sale });
  await new Promise((resolve) => setTimeout(resolve, 10));
  phone.refresh();
  assert.doesNotMatch(textOf(phone.view.tree), /Last sale/, "phone unchanged");
});
