import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { screenMoney } from "./helpers/money.js";

// 15 Sell writes its pad to the route params and takes an amount from outside back from them. Every value
// it wrote and has not yet seen come back is its own echo: with 12 and then 123 written, the late echo of 12
// never rolls the pad back. An amount that really comes from outside still replaces the pad.
async function session() {
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const app = { writes: [] };
  const element = { type: Sell, props: { params: {}, onNavigate() {}, onUpdateParams: (patch) => app.writes.push(patch), loadLastSale: async () => null } };
  app.view = render(element);
  flushEffects(app.view, { tracked: true });
  // Twice: a state set by an effect shows on the next render.
  const settle = () => { for (let i = 0; i < 2; i += 1) { app.view.rerender(); flushEffects(app.view, { tracked: true }); } };
  // A tap whose params write is kept back (not rendered yet).
  app.tap = (label) => {
    [...walk(app.view.tree)].find((node) => node.type === "button" && (textOf(node) === label || node.props["aria-label"] === label)).props.onClick();
    settle();
  };
  // The params as they were after write `index` (the echo of that write arrives now).
  app.echo = (write) => { element.props.params = { ...element.props.params, ...write }; settle(); };
  app.shown = () => textOf([...walk(app.view.tree)].find((node) => node.type === "output"));
  return app;
}

test("15 Sell: 12 then 123 written, the late echo of 12 keeps GH₵123.00", async () => {
  const app = await session();
  app.tap("1");
  app.tap("2");
  const twelve = app.writes.at(-1);
  app.tap("3");
  const oneTwoThree = app.writes.at(-1);
  assert.equal(twelve.amountPesewas, 1200);
  assert.equal(oneTwoThree.amountPesewas, 12300);
  app.echo(twelve);
  assert.equal(app.shown(), `${screenMoney(12300)}`, "the echo of 12 arrived after 123 was written");
  app.echo(oneTwoThree);
  assert.equal(app.shown(), `${screenMoney(12300)}`);
  app.echo({ amountPesewas: 50000 });
  assert.equal(app.shown(), `${screenMoney(50000)}`, "an amount from outside replaces the pad");
});

test("15 Sell: 1, Delete, 1 with every echo late keeps GH₵1.00, then an outside amount still wins", async () => {
  const app = await session();
  app.tap("1");
  app.tap("Delete last digit");
  app.tap("1");
  const [, one, empty, again] = app.writes.map((write) => write.amountPesewas);
  assert.deepEqual([one, empty, again], [100, 0, 100]);
  for (const write of app.writes.slice(1)) {
    app.echo(write);
    assert.equal(app.shown(), `${screenMoney(100)}`, `echo of ${write.amountPesewas}`);
  }
  app.echo({ amountPesewas: 0 });
  assert.equal(app.shown(), `${screenMoney(0)}`, "outside, once the echoes caught up");
});
