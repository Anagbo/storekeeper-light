import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.new_version_message point 5: the row that stands in the card's place once Home has scrolled it off the
// screen. In real Edge: newVersionRowEdge.test.js. The observer here is a stand-in that says what the browser would.
const { NewVersionMessage, NewVersionRow } = await loadJsx("src/pos/NewVersionMessage.jsx");
const HOME = { current: "Home", params: {}, history: [] };
let observer;
let onHome;
let ready;
let state;
let taps;
globalThis.IntersectionObserver = class {
  constructor(callback, options) {
    Object.assign(this, { callback, options, watched: null });
    observer = this;
  }
  observe(element) { this.watched = element; }
  disconnect() { this.watched = null; }
};
const version = {
  subscribe: () => () => {},
  getStatus: () => ({ ready, updating: false }),
  check: async () => ready,
  update: async (mayReload) => { taps.push(mayReload()); }
};

const find = (view, mark) => [...walk(view.tree)].find((node) => node.props?.[mark] !== undefined);
const tapOf = (node) => [...walk(node)].find((child) => child.props?.onClick);
const row = () => find(render({ type: NewVersionRow, props: {} }), "data-new-version-row") ?? null;

// Home with the card, or another page without it; unmounting runs the card's clean-ups, as React does.
const Page = () => (onHome ? { type: NewVersionMessage, props: { state, version } } : { type: "p", props: { children: "Sell" } });
function open() {
  const view = render({ type: Page, props: {} }, { unmount: true });
  const card = find(view, "data-new-version");
  const pageArea = {};
  if (card) card.props.ref.current = { closest: (selector) => (selector === "[data-page-area]" ? pageArea : null) };
  const settle = () => { view.rerender(); flushEffects(view, { tracked: true }); };
  flushEffects(view, { tracked: true });
  return {
    view, pageArea, settle,
    scroll(inView) { observer.callback([{ isIntersecting: inView }]); settle(); },
    leave() { onHome = false; settle(); }
  };
}

beforeEach(() => {
  observer = null;
  onHome = true;
  ready = true;
  state = HOME;
  taps = [];
});

test("no row while the card is on the screen; the row once it has left, and gone again when it is back", () => {
  const page = open();
  assert.equal(observer.options.root, page.pageArea, "watched against the page area, which scrolls under the header");
  assert.equal(row(), null);
  page.scroll(true);
  assert.equal(row(), null, "the card is in view");
  page.scroll(false);
  assert.equal(row().props["aria-label"], "A new version is ready.", "the whole message names the row");
  assert.equal(textOf(row()), "Update now");
  page.scroll(true);
  assert.equal(row(), null, "scrolled back to the top");
  page.leave();
});

test("no row when no new version is ready, or while something is unfinished", () => {
  ready = false;
  open();
  assert.equal(observer, null);
  assert.equal(row(), null);
  ready = true;
  state = { ...HOME, history: [{ current: "CollectPayment", params: { amountPesewas: 200 } }] };
  open();
  assert.equal(observer, null);
  assert.equal(row(), null);
});

test("no row on Sell or on another page: it goes with the card", () => {
  const page = open();
  page.scroll(false);
  assert.ok(row());
  page.leave();
  assert.equal(row(), null);
});

test("the row's button does what the card's button does", () => {
  const page = open();
  tapOf(find(page.view, "data-new-version")).props.onClick();
  page.scroll(false);
  tapOf(row()).props.onClick();
  // Both asked the version to update, and both say that Home is open with nothing unfinished.
  assert.deepEqual(taps, [true, true]);
  page.leave();
});
