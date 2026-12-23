import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { saleLineCount } from "../src/lib/saleItems.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 20 SALE SHEET (12 Dec 2026): on the phone the lines of the sale live in a sheet opened from a
// summary row in the Next bar ("{count} items in this sale", accessible name "Show this sale"). The
// sheet is "This sale" with Close and 20's own lines; Close, a tap on the dimmed tiles, Escape and Back
// close it; back from How many? (38) opened from the sheet it is open again, from any other screen closed.

const BREAD = saleLine({ productId: productIdFor(1), name: "Bread", unitPricePesewas: 500 });
const RICE = saleLine({ productId: productIdFor(2), name: "Rice", quantity: 2, unitPricePesewas: 300 });
const OTHER = saleLine({ productId: null, name: "Other amount", unitPricePesewas: 200 });
const classes = (node) => String(node?.props?.className ?? "").split(/\s+/);
const find = (tree, attr) => [...walk(tree)].find((node) => node.props?.[attr] === "");
const byLabel = (tree, label) => [...walk(tree)].find((node) => node.type === "button" && node.props?.["aria-label"] === label);

async function show(params, extra = {}) {
  const { default: SellWithItems } = await loadJsx("src/pos/SellWithItems.jsx");
  setLiveQuery(() => ({ products: [], error: "" }));
  const updates = [];
  const opened = [];
  try {
    const view = render({ type: SellWithItems, props: { params, onBack() {}, onNavigate: (...args) => opened.push(args), onUpdateParams: (next) => updates.push(next), ...extra } });
    return { view, updates, opened };
  } finally {
    setLiveQuery(null);
  }
}

// V2-2 (layout_v2 point 7): the summary is the left part of the one-row bar, Next is on its right; no Back (20 is the
// Sell tab's root). It is 56px, the height of Next. Was: a 48px row directly above Back and Next.
test("the summary: count of lines, singular for one, 56px, named Show this sale, left of Next in the one-row bar", async () => {
  for (const [saleItems, text] of [[[BREAD], "1 item in this sale"], [[BREAD, RICE], "2 items in this sale"], [[OTHER, BREAD, RICE], "3 items in this sale"]]) {
    const { view } = await show({ saleItems });
    const bar = find(view.tree, "data-next-bar");
    const row = find(bar, "data-sale-summary");
    assert.equal(textOf(row), text);
    assert.equal(row.props["aria-label"], "Show this sale");
    assert.equal(row.props["aria-expanded"], false);
    assert.ok(classes(row).includes("h-14"), "56px");
    const left = find(bar, "data-sell-bar-left");
    assert.ok([...walk(left)].includes(row), "the summary is the bar's left part");
    const barButtons = [...walk(bar)].filter((node) => node.type === "button");
    assert.deepEqual(barButtons.map((node) => node.props["data-look"] ?? (node === row ? "summary" : textOf(node))), ["summary", "main"], "the summary, then Next; no Back");
    assert.equal(byLabel(view.tree, "Remove Bread"), undefined, "the lines are not in the page");
    assert.equal(find(view.tree, "data-sale-sheet"), undefined, "the sheet never opens by itself");
  }
});

// sweep_30b point 10 (23 Dec 2026): white with the thin line, as every secondary button. Was: the look of a tile in the sale.
test("ROW LOOK: the row is a white button with the thin line, with the Next label's weight", async () => {
  const { SECONDARY_TINT } = await loadJsx("src/pos/softTile.js");
  const { view } = await show({ saleItems: [BREAD, RICE] });
  const row = find(view.tree, "data-sale-summary");
  // V2-2: 56px (h-14) beside Next; the weight token is on the count words inside it.
  for (const name of `${SECONDARY_TINT} rounded-[14px] h-14`.split(" ")) assert.ok(classes(row).includes(name), name);
  assert.ok(classes(find(row, "data-sale-summary-count")).includes("font-button"), "the count words have the Next label's weight token");
  for (const name of ["bg-light", "border-2", "border-primary-alt", "text-[#0F172A]"]) assert.ok(!classes(row).includes(name), `no longer ${name}`);
  const next = [...walk(view.tree)].find((node) => node.props?.["data-look"] === "main");
  assert.ok(classes(next).includes("font-button"), "the Next label has the same weight token");
});

test("an Other amount alone counts as one line; an empty sale has no row and Next stays disabled", async () => {
  assert.equal(textOf(find((await show({ amountPesewas: 200 })).view.tree, "data-sale-summary")), "1 item in this sale");
  const { view } = await show({ saleItems: [] });
  assert.equal(find(view.tree, "data-sale-summary"), undefined);
  const next = [...walk(view.tree)].find((node) => node.type === "button" && /^Next/.test(textOf(node)));
  assert.equal(next.props.disabled, true);
});

test("tapping the row opens This sale with Close and the same lines; Close puts it away", async () => {
  const { view } = await show({ saleItems: [OTHER, BREAD, RICE] });
  find(view.tree, "data-sale-summary").props.onClick();
  view.rerender();
  const sheet = find(view.tree, "data-sale-sheet");
  assert.equal(sheet.props.role, "dialog");
  assert.equal(sheet.props["aria-modal"], undefined, "Next stays usable: not modal");
  assert.match(textOf(sheet), /^This sale/);
  assert.ok(byLabel(sheet, "Close"), "Close, by its accessible name");
  for (const label of ["Remove Other amount", "Less Bread", "Quantity Bread", "More Bread", "Remove Bread", "Remove Rice"]) assert.ok(byLabel(sheet, label), label);
  assert.equal(find(view.tree, "data-sale-summary").props["aria-expanded"], true);
  assert.ok(find(view.tree, "data-sale-sheet-dim"), "the tiles are dimmed");
  const behind = [...walk(view.tree)].find((node) => node.type === "div" && classes(node).includes("contents"));
  assert.equal(behind.props.inert, true, "the tiles and Find item are inert");
  byLabel(sheet, "Close").props.onClick();
  view.rerender();
  assert.equal(find(view.tree, "data-sale-sheet"), undefined);
  assert.equal(find(view.tree, "data-sale-sheet-dim"), undefined);
});

// V2-2: 20 has no on-screen Back any more (a tab root); the phone's Back is checked in the whole app below.
test("a tap on the dimmed tiles closes the sheet and does not leave; there is no on-screen Back", async () => {
  let left = 0;
  const { view } = await show({ saleItems: [BREAD] }, { onBack: () => { left += 1; } });
  assert.equal(byLabel(view.tree, "Back"), undefined, "no on-screen Back on the Sell tab root");
  for (const close of [() => find(view.tree, "data-sale-sheet-dim").props.onClick()]) {
    find(view.tree, "data-sale-summary").props.onClick();
    view.rerender();
    assert.ok(find(view.tree, "data-sale-sheet"));
    close();
    view.rerender();
    assert.equal(find(view.tree, "data-sale-sheet"), undefined);
  }
  assert.equal(left, 0);
});

test("the quantity in the sheet marks the return before How many? opens; the mark is dropped on return", async () => {
  const { view, updates, opened } = await show({ saleItems: [BREAD], saleSheetOpen: true });
  assert.ok(find(view.tree, "data-sale-sheet"), "open again on return");
  flushEffects(view);
  assert.deepEqual(updates, [{ saleSheetOpen: undefined }], "the mark is dropped as soon as 20 shows");
  byLabel(view.tree, "Quantity Bread").props.onClick();
  assert.deepEqual(updates.at(-1), { saleSheetOpen: true });
  assert.equal(opened.at(-1)[0], "HowManyItem");
});

test("the keypad hint and the summary row count lines with one shared function", () => {
  assert.equal(saleLineCount([OTHER, BREAD, RICE]), 3);
  assert.equal(saleLineCount(undefined), 0);
  for (const file of ["src/pos/Sell.jsx", "src/pos/routes.js", "src/pos/SellWithItems.jsx"]) {
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /saleLineCount\(/, file);
  }
  assert.doesNotMatch(readFileSync(new URL("../src/pos/Sell.jsx", import.meta.url), "utf8"), /count: saleItems\.length/);
});

// The whole app (harness): both returns, the phone's Back, removing the last line.
globalThis.HTMLElement ??= class {};
let liveResults = new Map();
function useHarnessQueries() {
  setLiveQuery((deps, query) => {
    const key = `${String(query)}|${JSON.stringify(deps)}`;
    if (!liveResults.has(key)) {
      liveResults.set(key, undefined);
      Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
    }
    return liveResults.get(key);
  });
}

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.products, db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await createProduct({ name: "Rice", pricePesewas: 300 });
});

async function to20WithBread() {
  useHarnessQueries();
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await app.sellByAmount();
  await app.tap(/^(Sell with items|Items, \d+ added)$/);
  await app.tap(/^B?Bread/);
  await app.tap("2");
  await app.tap(/^Add 2/);
  assert.equal(app.route, "SellWithItems");
  return app;
}
const sheetOpen = (app) => Boolean(find(app.view.tree, "data-sale-sheet"));
const lines = (app) => (app.params.saleItems ?? []).map((item) => [item.name, item.quantityMilli / 1000]);

for (const [name, leave38] of [["Back", (app) => app.tap("Back")], ["the phone's Back", (app) => app.phoneBack()], ["Add", async (app) => { await app.tap("3"); await app.tap(/^Add 3/); }]]) {
  test(`back from How many? (${name}) opened in the sheet: the sheet is open again; from 55 or New item it stays closed`, async () => {
    const app = await to20WithBread();
    assert.equal(sheetOpen(app), false, "adding an item never opens the sheet");
    await app.tap("Show this sale");
    await app.tap("Quantity Bread");
    assert.equal(app.route, "HowManyItem");
    await leave38(app);
    assert.equal(app.route, "SellWithItems");
    assert.equal(sheetOpen(app), true, "open again as it was");
    assert.equal(app.params.saleSheetOpen, undefined, "the mark is gone");
    await app.tap("Close");
    await app.tap(/^Next/);
    assert.equal(app.route, "ReviewAndPay");
    await app.tap("Back");
    assert.equal(app.route, "SellWithItems");
    assert.equal(sheetOpen(app), false, "back from 55: closed");
    await app.tap("Show this sale");
    await app.tap("Close");
    await app.tap(/New item/);
    await app.phoneBack();
    assert.equal(app.route, "SellWithItems");
    assert.equal(sheetOpen(app), false, "back from New item: closed");
  });
}

test("the phone's Back closes the sheet and stays on Sell; removing the last line closes the sheet and the row", async () => {
  const app = await to20WithBread();
  await app.tap("Show this sale");
  await app.phoneBack();
  assert.equal(app.route, "SellWithItems");
  assert.equal(sheetOpen(app), false);
  assert.deepEqual(lines(app), [["Bread", 2]]);
  await app.tap("Show this sale");
  await app.tap("Remove Bread");
  assert.deepEqual(lines(app), []);
  assert.equal(sheetOpen(app), false, "the sheet closes with the last line");
  assert.equal(find(app.view.tree, "data-sale-summary"), undefined, "and the row goes");
  await app.tap(/^B?Bread/);
  await app.tap(/^Add 1/);
  assert.equal(sheetOpen(app), false, "a new item does not bring it back");
});

// Real browser at 340x640 and 390x844 (and 1280 for the wide check).
const FEW = `await setPreference("posSetupCompleted", true);
  for (const [name, pricePesewas] of [["Bread", 500], ["Rice", 300], ["Sugar", 200]]) await createProduct({ name, pricePesewas });`;
const THIRTY = `await setPreference("posSetupCompleted", true);
  for (let n = 1; n <= 30; n += 1) await createProduct({ name: "Thing " + String(n).padStart(2, "0"), pricePesewas: 100 });`;
const MANY = `await setPreference("posSetupCompleted", true);
  for (let n = 1; n <= 200; n += 1) await createProduct({ name: "Item " + String(n).padStart(3, "0"), pricePesewas: 100 + n });`;
const rect = (expression) => `(() => { const r = (${expression}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; })()`;
const NEXT = `[...document.querySelector("[data-next-bar]").querySelectorAll("button")].find((b) => /^Next/.test(b.textContent.trim()))`;
const SHEET = `document.querySelector("[data-sale-sheet]")`;
const ROW = `document.querySelector("[data-sale-summary]")`;

test("the sale sheet in a real browser", { skip: !browser && "no browser", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: { few: FEW, thirty: THIRTY, many: MANY }, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
    const text = (expression) => app.evaluate(`(${expression})?.innerText ?? ""`);
    const tap = async (x, y) => {
      for (const type of ["mousePressed", "mouseReleased"]) await app.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    };
    const frames = () => app.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
    const addNew = async (item) => {
      // rules_global.sell_tiles_four: an item outside the four tiles is behind Show more.
      if (!(await app.evaluate(`!!document.querySelector('[data-item-tile="${item}"]')`))) await app.click("^Show more$");
      await app.click(`^${item}, `);
      await app.shows("Delete last digit");
      await app.click("^1$");
      await app.click("^Add 1$");
      await until(`document.querySelector('[data-item-tile="${item}"] [data-count-badge]')`, `${item} in the sale`);
    };
    const nextInView = async (at) => {
      const next = await app.evaluate(rect(NEXT));
      const height = await app.evaluate("innerHeight");
      assert.ok(next.top >= 0 && next.bottom <= height + 0.5, `${at}: Next in view ${JSON.stringify(next)}`);
      const free = await app.evaluate(`(() => { const n = ${NEXT}; const r = n.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return n === hit || n.contains(hit); })()`);
      assert.ok(free, `${at}: nothing covers Next`);
    };
    const noOverflow = async (at) => {
      const over = await app.evaluate(`document.documentElement.scrollWidth - innerWidth`);
      assert.ok(over <= 0, `${at}: ${over}px too wide`);
    };

    for (const [width, height] of [[340, 640], [390, 844]]) {
      const at = `${width}x${height}`;
      await app.open("few", width, height);
      await app.toSell();
      await until(`document.querySelectorAll("[data-item-tile]").length === 3`, `${at}: tiles`);
      await addNew("Bread");
      assert.equal(await text(ROW), "1 item in this sale", `${at}: singular`);
      const breadTile = await app.evaluate(rect(`document.querySelector('[data-item-tile="Rice"]')`));
      await addNew("Rice");
      await addNew("Sugar");
      assert.equal(await app.evaluate(`!!${SHEET}`), false, `${at}: adding never opens the sheet`);
      assert.deepEqual(await app.evaluate(rect(`document.querySelector('[data-item-tile="Rice"]')`)), breadTile, `${at}: the tiles do not move`);
      assert.equal(await text(ROW), "3 items in this sale");
      // V2-2 (layout_v2 point 7): the summary is 56px, left of Next in the one-row bar (was 48px right above Next).
      const row = await app.evaluate(rect(ROW));
      assert.ok(Math.abs(row.height - 56) <= 0.5, `${at}: the summary is 56px (${row.height})`);
      const next = await app.evaluate(rect(NEXT));
      assert.ok(row.right <= next.left && Math.abs(row.top - next.top) <= 0.5, `${at}: the summary is left of Next, in one row`);
      assert.match(await text(NEXT), /Next · (GH)?₵10\.00/);
      await noOverflow(`${at} row`);

      // ROW LOOK (sweep_30b point 10): the real styles of the row: white, the thin line, and the Next label's weight.
      const look = await app.evaluate(`(() => {
        const row = ${ROW}, tile = document.querySelector('[data-item-tile="Bread"]'), next = ${NEXT}, bar = document.querySelector("[data-next-bar]");
        const back = [...bar.querySelectorAll("button")].filter((b) => b.textContent.trim() === "Back").length;
        const s = getComputedStyle(row.querySelector("[data-sale-summary-count]")), box = getComputedStyle(row), ts = getComputedStyle(tile), chevron = getComputedStyle(row.querySelector("svg"));
        const barStyle = getComputedStyle(bar), barBox = bar.getBoundingClientRect(), r = row.getBoundingClientRect();
        return { background: box.backgroundColor, border: box.borderTopColor, borderWidth: box.borderTopWidth, color: s.color, chevron: chevron.color, weight: s.fontWeight,
          tileBackground: ts.backgroundColor, tileBorder: ts.borderTopColor, nextWeight: getComputedStyle(next).fontWeight,
          left: r.left - barBox.left - parseFloat(barStyle.paddingLeft), right: r.right, nextLeft: next.getBoundingClientRect().left,
          back, overflow: row.scrollWidth > row.clientWidth };
      })()`);
      assert.equal(look.background, "rgb(255, 255, 255)", `${at}: the row is white`);
      assert.notEqual(look.border, look.tileBorder, `${at}: not the border of a tile in the sale`);
      assert.equal(look.borderWidth, "1px", `${at}: the thin line`);
      assert.equal(look.color, "rgb(6, 78, 59)", `${at}: dark green text`);
      assert.equal(look.chevron, look.color, `${at}: dark green chevron`);
      assert.equal(look.weight, look.nextWeight, `${at}: the weight of the Next label`);
      const lum = (rgb) => { const [r, g, b] = rgb.match(/\d+/g).slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const [light, dark] = [lum(look.background), lum(look.color)].sort((a, b) => b - a);
      assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, `${at}: text contrast ${((light + 0.05) / (dark + 0.05)).toFixed(2)}`);
      // V2-2: the summary takes the bar's left side up to Next (8px gap); there is no Back to overlap.
      assert.ok(Math.abs(look.left) <= 0.5 && Math.abs(look.nextLeft - look.right - 8) <= 0.5, `${at}: from the bar's left edge to 8px before Next (${JSON.stringify(look)})`);
      assert.equal(look.back, 0, `${at}: no Back in the bar`);
      assert.equal(look.overflow, false, `${at}: the row text fits`);

      // Open: the same lines and amounts; at most 70% high; Next visible and usable under it.
      await app.click("^Show this sale$");
      await until(SHEET, `${at}: the sheet`);
      await frames();
      const sheetText = await text(SHEET);
      for (const part of ["This sale", "Bread", "Rice", "Sugar", "₵5.00", "₵3.00", "₵2.00"]) assert.ok(sheetText.includes(part), `${at}: ${part} in the sheet`);
      assert.ok(await app.evaluate(`!!${SHEET}.querySelector('button[aria-label="Close"]')`), `${at}: Close in the sheet`);
      const sheet = await app.evaluate(rect(SHEET));
      assert.ok(sheet.height <= height * 0.7 + 0.5, `${at}: ${sheet.height} is at most 70%`);
      assert.ok(sheet.bottom <= next.top, `${at}: the sheet sits above the bar`);
      await nextInView(`${at} sheet open`);
      const focused = await app.evaluate(`document.activeElement?.getAttribute("aria-label")`);
      assert.equal(focused, "Close", `${at}: focus on Close`);
      const steps = await app.evaluate(`[...${SHEET}.querySelectorAll("button")].filter((b) => /^(Less|More|Quantity|Remove) /.test(b.getAttribute("aria-label") ?? "")).map((b) => b.getBoundingClientRect().height)`);
      assert.equal(steps.length, 12);
      for (const h of steps) assert.ok(h >= 47.5, `${at}: 48px targets`);
      await noOverflow(`${at} sheet`);
      // sweep_30b point 10: no shadow of the sheet on the bar.
      assert.equal(await app.evaluate(`getComputedStyle(${SHEET}).boxShadow`), "none", `${at}: no shadow on the bar`);

      // More, Less and the bin in the sheet: the tile badges and the Next total follow.
      await app.click("^More Bread$");
      await until(`document.querySelector('[data-item-tile="Bread"] [data-count-badge]').textContent === "×2"`, `${at}: badge ×2`);
      await until(`/₵15\\.00/.test(${NEXT}.textContent)`, `${at}: Next · 15.00`);
      await app.click("^Less Bread$");
      await until(`/₵10\\.00/.test(${NEXT}.textContent)`, `${at}: Next back to 10.00`);
      await app.click("^Remove Sugar$");
      await until(`!document.querySelector('[data-item-tile="Sugar"] [data-count-badge]')`, `${at}: Sugar's badge goes`);
      assert.equal(await text(ROW), "2 items in this sale");

      // Close, Escape, a tap on the dimmed tiles and Back each close it and stay on Sell; focus returns.
      const closers = {
        Close: () => app.click("^Close$"),
        Escape: () => app.evaluate(`(document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), true)`),
        "a tap outside": () => tap(width / 2, 120),
        Back: () => app.evaluate(`(history.back(), true)`)
      };
      for (const [how, close] of Object.entries(closers)) {
        if (!(await app.evaluate(`!!${SHEET}`))) await app.click("^Show this sale$");
        await until(SHEET, `${at}: open before ${how}`);
        await frames();
        await close();
        await until(`!${SHEET}`, `${at}: ${how} closes the sheet`);
        await frames();
        assert.ok(await app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 3`), `${at}: ${how} stays on Sell`);
        assert.equal(await app.evaluate(`document.activeElement === ${ROW}`), true, `${at}: ${how}: focus back on the row`);
      }

      // Quantity in the sheet opens How many?; back from it the sheet is open again.
      await app.click("^Show this sale$");
      await app.click("^Quantity Rice$");
      await app.shows("Delete last digit");
      await app.click("^4$");
      await app.click("^Add 4$");
      await until(SHEET, `${at}: open again after How many?`);
      assert.ok((await text(SHEET)).includes("₵12.00"), `${at}: Rice × 4`);

      // Removing the last lines closes the sheet and removes the row.
      await app.click("^Remove Bread$");
      await app.click("^Remove Rice$");
      await until(`!${SHEET} && !${ROW}`, `${at}: sheet and row gone`);
      assert.equal(await app.evaluate(`${NEXT}.disabled`), true);
    }

    // An Other amount typed on 15 counts as a line and shows in the sheet with its Remove.
    await app.open("few", 390, 844);
    await app.sellByAmount();
    for (const key of ["2", "0", "0"]) await app.click(`^${key}$`);
    await app.evaluate(`(document.querySelector('[role="radio"][aria-label="Sell with items"]').click(), true)`);
    await until(ROW, "the row with the Other amount");
    assert.equal(await text(ROW), "1 item in this sale");
    await app.click("^Show this sale$");
    await until(`[...${SHEET}.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Remove Other amount")`, "Other amount with its Remove");

    // Thirty lines: the sheet stays at most 70% high and scrolls inside; Next stays in view and works.
    await app.open("thirty", 390, 844);
    await app.toSell();
    await until(`document.querySelectorAll("[data-item-tile]").length === 4`, "4 tiles of 30");
    for (let n = 1; n <= 30; n += 1) await addNew(`Thing ${String(n).padStart(2, "0")}`);
    assert.equal(await text(ROW), "30 items in this sale");
    await app.click("^Show this sale$");
    await until(SHEET, "the sheet with 30 lines");
    await frames();
    assert.ok((await app.evaluate(rect(SHEET))).height <= 844 * 0.7 + 0.5, "30 lines: at most 70%");
    const scrolls = await app.evaluate(`(() => { const box = document.querySelector("[data-sale-sheet-lines]"); return box.scrollHeight > box.clientHeight + 10 && getComputedStyle(box).overflowY === "auto"; })()`);
    assert.ok(scrolls, "the sheet scrolls inside itself");
    await nextInView("30 lines");
    assert.match(await text(NEXT), /Next · (GH)?₵30\.00/);
    await app.click("^Next · ");
    await waitFor(async () => /How is it paid\?/.test(await app.evaluate("document.body.innerText")), "Review and pay");
    assert.match(await app.evaluate("document.body.innerText"), /₵30\.00/);

    // 200 items: the row and Next stay in view while the tiles scroll.
    await app.open("many", 340, 640);
    await app.toSell();
    await until(`document.querySelectorAll("[data-item-tile]").length === 4`, "4 tiles of 200");
    await addNew("Item 001");
    await app.click("^Show more$");
    await until(`document.querySelectorAll("[data-item-tile]").length === 200`, "200 tiles");
    for (const share of [0.5, 1]) {
      await app.evaluate(`(() => { const a = document.querySelector("[data-page-area]"); a.scrollTop = a.scrollHeight * ${share}; return true; })()`);
      await frames();
      const row = await app.evaluate(rect(ROW));
      assert.ok(row.top >= 0 && row.bottom <= 640, `200 items, scrolled ${share}: the row in view`);
      await nextInView(`200 items, scrolled ${share}`);
    }

    // Wide: nothing changes, the lines stay in the right pane and there is no row or sheet.
    await app.open("few", 1280, 900);
    await app.toSell();
    await until(`document.querySelectorAll("[data-item-tile]").length === 3`, "wide tiles");
    await addNew("Bread");
    await until(`[...document.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Remove Bread" && b.offsetParent)`, "wide: the line in the pane");
    assert.equal(await app.evaluate(`!!${ROW} || !!document.querySelector("[data-next-bar]")`), false, "wide: no row, no bar");
  });
});
