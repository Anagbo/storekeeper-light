import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { SCREEN_SYMBOL } from "./helpers/money.js";

// M2d item 2, wiring 33 PROFIT DETAILS in real Edge at 340, 768 and 1280: the line on the profit card
// is a 48px row that opens the sheet (bottom sheet on the phone, small dialog on wide); nothing
// overflows, every row and button is 48px or taller, a long item name wraps and keeps its amount in the
// row, Hide amounts hides the money (names and quantities stay), Back and Close close it, and Add cost
// opens that item.
const LONG = "Golden Harvest long grain parboiled rice family size bag";
const SEEDS = {
  details: `await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, costPricePesewas: 300 });
  const rice = await createProduct({ name: ${JSON.stringify(LONG)}, pricePesewas: 123450, costPricePesewas: 100000 });
  const sugar = await createProduct({ name: "Sugar", pricePesewas: 98765400 });
  await recordCashSale({ amountPesewas: 1000, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 2000, unit: "piece", unitPricePesewas: 500 }] });
  await recordCashSale({ amountPesewas: 123450, saleItems: [{ productId: rice.id, name: ${JSON.stringify(LONG)}, quantityMilli: 1000, unit: "piece", unitPricePesewas: 123450 }] });
  await recordCashSale({ amountPesewas: 98765400, saleItems: [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 98765400 }] });
  await recordCashSale({ amountPesewas: 700 });`
};

// Bread and the long-named item have a cost (N = 2); Sugar has none and the keypad sale has no item (M = 4).
const OPEN = "^Profit counts 2 of 4 sales lines$";
const SHEET = `document.querySelector("[data-profit-details-sheet] [role=dialog]")`;

const MEASURE = `(() => {
  const dialog = ${SHEET};
  if (!dialog?.querySelector("[data-not-counted-row]") || !dialog.querySelector("[data-close-profit-details]")) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const visible = (el) => el.getClientRects().length > 0;
  const long = [...dialog.querySelectorAll("[data-counted-row]")].find((row) => row.textContent.includes(${JSON.stringify(LONG.slice(0, 20))}));
  const name = long?.querySelector("[data-row-name]");
  const amount = long && [...long.querySelectorAll("[data-row-fact]")].at(-1);
  const texts = (el, selector) => [...el.querySelectorAll(selector)].map((node) => node.textContent.replace(/\\s+/g, " ").trim());
  return {
    // The counted items (rules_global.column_headings point 9): the headings, and of each row the name, the values and,
    // on the phone, what stands under the name.
    heads: texts(dialog, "[data-column-heads] th"),
    counted: [...dialog.querySelectorAll("[data-counted-row]")].map((row) => [...texts(row, "[data-row-name]"), ...texts(row, "[data-row-fact]"), ...texts(row, "[data-counted-fact]")]),
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
    dialog: box(dialog),
    innerDialogWidth: dialog.clientWidth - parseFloat(getComputedStyle(dialog).paddingLeft) - parseFloat(getComputedStyle(dialog).paddingRight),
    text: dialog.innerText,
    overflows: [...dialog.querySelectorAll("*")].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible").length,
    outside: [...dialog.querySelectorAll("*")].filter(visible).map(box).filter((b) => b.l < box(dialog).l - 0.5 || b.r > box(dialog).r + 0.5).length,
    rows: [...dialog.querySelectorAll("li")].map((li) => box(li).h),
    strips: [...dialog.querySelectorAll("[data-counted-row]")].map((row) => box(row).h),
    buttons: [...dialog.querySelectorAll("button")].map((b) => ({ text: b.textContent.trim(), name: b.getAttribute("aria-label") || b.textContent.trim(), ...box(b) })),
    long: long ? { row: box(long), nameLines: Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight)), amount: box(amount) } : null,
    soldLine: (() => {
      const row = dialog.querySelector("[data-not-counted-row]");
      const line = row?.firstElementChild.children[1];
      return line ? { lines: Math.round(line.getBoundingClientRect().height / parseFloat(getComputedStyle(line).lineHeight)), box: box(line), row: box(row), color: getComputedStyle(line).color, overflow: line.scrollWidth > line.clientWidth + 1 } : null;
    })(),
    line: (() => { const row = document.querySelector("[data-profit-counts]"); return row ? { h: box(row).h, chevron: !!row.querySelector("svg") } : null; })()
  };
})()`;

async function openSheet(app, width, height) {
  await app.open("details", width, height);
  await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-profit-counts]")`), `${width}px: the Profit counts line`);
  await app.click(OPEN);
  return waitFor(() => app.evaluate(MEASURE), `${width}px: Profit details rows and Close action`);
}

test("Profit details in Edge: the Settings switch hides the card line and the sheet, and brings them back", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = `${width}px`;
      const goTo = (page) => (width < 768 ? app.menuRow(page) : app.steps([`^${page}$`]));
      const toggle = async (on) => {
        await goTo("Settings");
        await waitFor(() => app.evaluate(`document.getElementById("settings-profit")?.checked === ${!on}`), `${at}: the switch`);
        await app.evaluate(`document.getElementById("settings-profit").click(), true`);
        await waitFor(() => app.evaluate(`document.getElementById("settings-profit").checked === ${on}`), `${at}: the switch moved`);
        await sleep(300);
        await goTo("My money");
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-tiles]")`), `${at}: My money has loaded`);
        await sleep(300);
      };
      await app.open("details", width, height);
      await goTo("My money");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-profit-counts]")`), `${at}: on by default`);

      await toggle(false);
      assert.deepEqual(await app.evaluate(`[
        !!document.querySelector("[data-profit-counts]"),
        !!document.querySelector("[data-card=profit]"),
        !!${SHEET},
        [...document.querySelectorAll("button")].some((b) => /Profit counts|Profit details/.test(b.textContent + (b.getAttribute("aria-label") || "")))
      ]`), [false, false, false, false], `${at}: no line, no card, no sheet and nothing that opens it`);

      await toggle(true);
      await app.click(OPEN);
      await waitFor(() => app.evaluate(`!!${SHEET}`), `${at}: the line is back and opens the sheet`);
      await app.click("^Close$");
    }
  });
});

test("Profit details in Edge at 340, 768 and 1280: layout, Hide amounts, Back, Close and Add cost", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [768, 1024], [1280, 800]]) {
      const at = `${width}px`;
      const m = await openSheet(app, width, height);
      assert.ok(m.line.h >= 48 && m.line.chevron, `${at}: the line is a 48px row with a chevron`);
      assert.match(m.text, /^Profit details\n+Today\n/, `${at}: title and period`);
      assert.match(m.text, /Counted \(cost known\)/);
      const bread = ({ counted }) => counted.find(([name]) => name === "Bread");
      const [four, ten, three] = ["4.00", "10.00", "3.00"].map((amount) => `${SCREEN_SYMBOL}${amount}`);
      assert.deepEqual(m.heads, width >= 1024 ? ["Item", "Quantity", "Sold", "Paid for one", "Profit"] : ["Item", "Profit"], `${at}: the headings`);
      assert.deepEqual(bread(m), width >= 1024 ? ["Bread", "2", ten, three, four] : ["Bread", four, "Quantity 2", `Sold ${ten}`, `Paid for one ${three}`], `${at}: the figures of a counted item`);
      // Bread (5.00 - 3.00) x 2 and the long-named item 1,234.50 - 1,000.00: the card amount.
      assert.match(m.text, /Profit counted\s*(?:GH)?₵\s?238\.50/, `${at}: Profit counted is the card amount`);
      assert.doesNotMatch(m.text, /Corrected/, `${at}: no Corrected row when nothing was corrected`);
      assert.match(m.text, /Sugar × 1\nCost not set, sold\s+(?:GH)?₵\s?987,654\.00/, `${at}: Sugar is not counted, with what it sold for`);
      assert.equal(m.soldLine.color, "rgb(71, 85, 105)", `${at}: the line is grey`);
      assert.ok(!m.soldLine.overflow && m.soldLine.box.l >= m.soldLine.row.l && m.soldLine.box.r <= m.soldLine.row.r + 0.5, `${at}: the line stays in its row`);
      if (width === 340) assert.ok(m.soldLine.lines >= 2, `${at}: the line wraps`);
      assert.doesNotMatch(m.text, /₵\s?0\.00/,`${at}: an unknown cost is never 0.00`);
      assert.match(m.text, /Amounts typed without an item\n1 line/, `${at}: the typed row shows lines`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
      assert.equal(m.overflows, 0, `${at}: nothing in the sheet overflows`);
      assert.equal(m.outside, 0, `${at}: nothing sticks out of the sheet`);
      assert.ok(m.dialog.l >= 0 && m.dialog.r <= m.innerWidth + 0.5 && m.dialog.b <= m.innerHeight + 0.5, `${at}: the sheet is on the screen`);
      for (const h of m.rows) assert.ok(h >= 47.5, `${at}: every row is 48px or taller (${h})`);
      assert.ok(m.strips.length && m.strips.every((h) => h >= 43.5), `${at}: a strip is 44px or taller (${m.strips})`);
      for (const b of m.buttons) assert.ok(b.h >= 47.5, `${at}: ${b.text} is 48px or taller`);
      // sweep_30b U23 (23 Dec 2026): one Close, the X at the top; no second one at the bottom.
      const closes = m.buttons.filter((b) => b.name === "Close");
      assert.equal(closes.length, 1, `${at}: one Close`);
      assert.ok(closes[0].w >= 47.5 && closes[0].t - m.dialog.t < 40, `${at}: Close is at the top, 48px`);
      if (width === 340) assert.ok(m.long.nameLines >= 2, `${at}: the long name wraps`);
      assert.ok(m.long.amount.r <= m.long.row.r + 0.5 && m.long.amount.l >= m.long.row.l, `${at}: the long name does not push the amount out`);
      if (width >= 1024) {
        // 720px: five columns with their amounts (rules_global.column_headings point 9).
        assert.ok(m.dialog.w <= 720.5 && m.dialog.l > 0 && m.dialog.b < m.innerHeight, `${at}: a small dialog, not a bottom sheet`);
      } else {
        assert.ok(Math.abs(m.dialog.b - m.innerHeight) < 1 && Math.abs(m.dialog.w - m.innerWidth) < 1, `${at}: a bottom sheet`);
      }

      // Back closes it, as on every sheet.
      await app.evaluate("history.back(), true");
      await waitFor(() => app.evaluate(`!${SHEET}`), `${at}: Back closes the sheet`);
      assert.ok(await app.evaluate(`!!document.querySelector("[data-card=profit]")`), `${at}: still on My money`);

      // Hide amounts: every money figure hidden, names and quantities stay; Close closes.
      await app.click("^Hide amounts$");
      await app.shows("Show amounts"); // saved first, then the screen redraws
      await app.click(OPEN);
      await waitFor(() => app.evaluate(`!!${SHEET}`), `${at}: the sheet again`);
      const hidden = await app.evaluate(MEASURE);
      assert.doesNotMatch(hidden.text, /\d\.\d\d/, `${at}: no amount shows`);
      const dots = `${SCREEN_SYMBOL} ••••`;
      assert.deepEqual(bread(hidden), width >= 1024 ? ["Bread", "2", dots, dots, dots] : ["Bread", dots, "Quantity 2", `Sold ${dots}`, `Paid for one ${dots}`], `${at}: names and quantities stay`);
      assert.match(hidden.text, new RegExp(`Sugar × 1\\nCost not set, sold\\s+${SCREEN_SYMBOL} ••••`), `${at}: the sold amount is hidden too`);
      await app.click("^Close$");
      await waitFor(() => app.evaluate(`!${SHEET}`), `${at}: Close closes the sheet`);
      await app.click("^Show amounts$");

      // Add cost opens that item.
      await app.click(OPEN);
      await app.click("^Add cost: Sugar$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-cost-field] input") && !document.querySelector("[data-card=profit]")`), `${at}: Add cost opens Sugar`);
      assert.match(await app.evaluate(`document.querySelector("main").innerText`), /Sugar/, `${at}: the Sugar item`);
    }
  });
});
