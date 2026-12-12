import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 20 NEXT BAR STAYS IN VIEW (12 Dec 2026, real-phone test with 200 items): on the phone items
// screen the Back and Next row sits in a bar stuck to the bottom of the page area, with its reason line;
// the tiles scroll under it and the last one is never hidden; the bar hides while Find item has focus.

const classes = (node) => String(node?.props?.className ?? "").split(/\s+/);
const barOf = (tree) => [...walk(tree)].find((node) => node.type === "div" && node.props?.["data-next-bar"] === "");

async function show(props) {
  const { default: SellWithItems } = await loadJsx("src/pos/SellWithItems.jsx");
  setLiveQuery(() => ({ products: [{ id: productIdFor(1), name: "Bread", defaultPricePesewas: 500, active: true }], error: "" }));
  try {
    return render({ type: SellWithItems, props: { onBack() {}, onNavigate() {}, onUpdateParams() {}, ...props } });
  } finally {
    setLiveQuery(null);
  }
}

test("Back and Next sit in the sticky bar at the end of the page, which has no bottom padding", async () => {
  const { tree } = await show({ params: { saleItems: [saleLine({ productId: productIdFor(1), name: "Bread", unitPricePesewas: 500 })] } });
  const bar = barOf(tree);
  assert.ok(bar, "the bar is there");
  for (const name of ["sticky", "bottom-0", "flex", "border-t", "px-4", "-mx-4", "bg-white"]) assert.ok(classes(bar).includes(name), name);
  // The summary row of the sale sheet (ITEM 13) is the only other control in the bar.
  const buttons = [...walk(bar)].filter((node) => node.type === "button" && node.props["data-sale-summary"] === undefined).map((node) => [node.props["aria-label"], [node.props.children].flat(Infinity).join("")].join(" "));
  assert.equal(buttons.length, 2, "only Back and Next: nothing is added to the bar");
  assert.ok(buttons.some((label) => /Next · (GH)?₵5\.00/.test(label)), buttons.join(" | "));
  const main = [...walk(tree)].find((node) => node.type === "main");
  for (const name of ["pb-0!", "overflow-x-clip!", "overflow-y-visible!"]) assert.ok(classes(main).includes(name), `the page: ${name}`);
});

test("the disabled Next keeps its reason line inside the bar", async () => {
  const { tree } = await show({ itemsRequired: true, params: { saleItems: [] } });
  const reason = [...walk(barOf(tree))].find((node) => node.props?.id === "items-next-why");
  assert.ok(reason, "Add an item to continue. is in the bar");
  assert.equal([reason.props.children].flat().join(""), "Add an item to continue.");
});

test("the bar hides while Find item has focus and comes back on blur", async () => {
  const view = await show({ params: { saleItems: [] } });
  const field = () => [...walk(view.tree)].find((node) => node.type === "input");
  assert.ok(classes(barOf(view.tree)).includes("flex"));
  field().props.onFocus();
  view.rerender();
  assert.ok(classes(barOf(view.tree)).includes("hidden"), "hidden while typing");
  assert.ok(!classes(barOf(view.tree)).includes("flex"));
  field().props.onBlur();
  view.rerender();
  assert.ok(classes(barOf(view.tree)).includes("flex"), "back after blur");
});

const MANY = `await setPreference("posSetupCompleted", true);
  for (let n = 1; n <= 200; n += 1) await createProduct({ name: "Item " + String(n).padStart(3, "0"), pricePesewas: 100 + n });
  window.__db = db;`;
const FEW = `await setPreference("posSetupCompleted", true);
  for (const [name, pricePesewas] of [["Bread", 500], ["Rice", 300], ["Sugar", 200]]) await createProduct({ name, pricePesewas });`;

const BAR = `document.querySelector("[data-next-bar]")`;
const NEXT = `[...${BAR}.querySelectorAll("button")].find((b) => /^Next/.test(b.textContent.trim()))`;
const AREA = `document.querySelector("[data-page-area]")`;
const rect = (expression) => `(() => { const r = (${expression}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; })()`;

test("with 200 items Next stays in view, the last tile is reachable and Next goes to Review and pay", { skip: !browser && "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { many: MANY, few: FEW }, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
    for (const [width, height] of [[340, 640], [390, 844]]) {
      const at = `${width}x${height}`;
      await app.open("many", width, height);
      await app.click("^Sell$");
      await until(`document.querySelectorAll("[data-item-tile]").length === 200`, `${at}: the 200 tiles`);

      // Next (disabled with an empty sale) is fully in view without scrolling, above any bottom navigation.
      const navTop = await app.evaluate(`Math.min(innerHeight, ...[...document.querySelectorAll("nav")].filter((n) => getComputedStyle(n).position === "fixed").map((n) => n.getBoundingClientRect().top))`);
      let next = await app.evaluate(rect(NEXT));
      assert.ok(next.top >= 0 && next.bottom <= navTop + 0.5, `${at}: Next in view (${JSON.stringify(next)}, nav ${navTop})`);
      assert.ok(next.height >= 47.5, `${at}: Next is 48px or more`);
      const bar = await app.evaluate(rect(BAR));
      assert.ok(Math.abs(bar.bottom - height) <= 1, `${at}: the bar sits on the bottom edge (${bar.bottom})`);
      assert.ok(bar.left <= 0.5 && Math.abs(bar.right - width) <= 1, `${at}: the bar spans the content`);
      const side = await app.evaluate(`parseFloat(getComputedStyle(${BAR}).paddingLeft)`);
      assert.equal(side, 16, `${at}: 16px side padding`);

      // Scrolled to the very end, the last tile is above the bar, not under it.
      await app.evaluate(`(() => { const a = ${AREA}; a.scrollTop = a.scrollHeight; return true; })()`);
      await app.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
      const lastTile = await app.evaluate(rect(`[...document.querySelectorAll("[data-item-tile]")].at(-1).parentElement.lastElementChild`));
      const barEnd = await app.evaluate(rect(BAR));
      assert.ok(lastTile.bottom <= barEnd.top + 0.5, `${at}: the last tile (${lastTile.bottom}) is above the bar (${barEnd.top})`);
      next = await app.evaluate(rect(NEXT));
      assert.ok(next.bottom <= height + 0.5 && next.top >= 0, `${at}: Next still in view at the end`);

      // Find item focused (the keyboard opens): the bar hides, so it never covers the field or results.
      // Headless Edge sends focus events only with focus emulation on.
      await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await app.evaluate(`(() => { const field = document.querySelector("main input"); field.scrollIntoView({ block: "center" }); field.focus(); return true; })()`);
      await until(`${BAR}.offsetParent === null`, `${at}: the bar hides while Find item has focus`);
      const field = await app.evaluate(rect(`document.querySelector("main input")`));
      assert.ok(field.top >= 0 && field.bottom <= height, `${at}: Find item in view`);
      await app.evaluate(`(document.activeElement.blur(), true)`);
      await until(`${BAR}.offsetParent !== null`, `${at}: the bar comes back`);

      // Add the last item from far down the list, then tap Next where it is on the screen.
      await app.click("^Item 200, ");
      await app.shows("Delete last digit");
      await app.click("^2$");
      await app.click("^Add 2$");
      await until(`document.querySelector('[data-item-tile="Item 200"] [data-count-badge]')`, `${at}: Item 200 in the sale`);
      await until(`/Next · (GH)?₵6\\.00/.test(${NEXT}.textContent)`, `${at}: Next · GH₵6.00`);
      next = await app.evaluate(rect(NEXT));
      assert.ok(next.top >= 0 && next.bottom <= height + 0.5, `${at}: Next in view with the sale`);
      const onTop = await app.evaluate(`(() => { const n = ${NEXT}; const r = n.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return n === hit || n.contains(hit); })()`);
      assert.ok(onTop, `${at}: nothing covers Next`);
      const over = await app.evaluate(`document.documentElement.scrollWidth - innerWidth`);
      assert.ok(over <= 0, `${at}: ${over}px too wide`);
      await app.click("^Next · ");
      await waitFor(async () => /How is it paid\?/.test(await app.evaluate("document.body.innerText")), `${at}: Review and pay`);
      assert.match(await app.evaluate("document.body.innerText"), /₵6\.00/, `${at}: the total on Review and pay`);
    }

    // Three items: the same screen as before apart from the bar (Back and Next in one row at the bottom).
    for (const [width, height] of [[340, 640], [390, 844]]) {
      const at = `${width}x${height} few`;
      await app.open("few", width, height);
      await app.click("^Sell$");
      await until(`document.querySelectorAll("[data-item-tile]").length === 3`, `${at}: the tiles`);
      const row = await app.evaluate(`[...${BAR}.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.top), r.height]; })`);
      assert.equal(row.length, 2, `${at}: Back and Next`);
      assert.equal(row[0][0], row[1][0], `${at}: in one row`);
      const bar = await app.evaluate(rect(BAR));
      assert.ok(Math.abs(bar.bottom - height) <= 1, `${at}: at the bottom`);
      const over = await app.evaluate(`document.documentElement.scrollWidth - innerWidth`);
      assert.ok(over <= 0, `${at}: ${over}px too wide`);
    }
  });
});
