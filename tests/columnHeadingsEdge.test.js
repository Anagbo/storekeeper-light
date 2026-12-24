import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { stripeOf } from "./helpers/rowStripe.js";

// SLOW tier. rules_global.column_headings in real Edge at 340 and 1280: Best sellers, Who owes you by how long and
// Sales by seller have one heading row and rows with the values only; the lines in the Deliveries cards are striped.
// Names of 40 characters and amounts of ₵1,234,567.00. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const LONG = "Nana Akosua Perfumed Long Grain Rice 5kg";
const BIG = "₵1,234,567.00";

async function seedLists(name) {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const now = Date.now();
  const day = 86_400_000;
  const items = [];
  for (const [itemName, price] of [[name, 123_456_700], ["Soap", 600], ["Milk", 500], ["Tea", 400]]) {
    const item = await createProduct({ name: itemName, pricePesewas: price, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
    for (const back of [20, 10]) await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 5000, unitCostPesewas: price - 100 }], now: now - back * day });
    items.push([item, price]);
  }
  const saleItems = items.map(([item, price]) => ({ productId: item.id, name: item.name, unit: "piece", quantityMilli: 1000, unitPricePesewas: price, total_amount: price }));
  await recordCashSale({ amountPesewas: saleItems.reduce((sum, line) => sum + line.total_amount, 0), attemptId: "heads", now, saleItems });
  // Two people in each of two groups, the first with the long name and the long amount.
  for (const [who, amountPesewas, back] of [[name, 123_456_700, 100], ["Esi", 9000, 100], ["Kofi", 4500, 3], ["Yaw", 1500, 3]]) await recordCreditSale({ name: who, amountPesewas, creditReason: "Rice", now: now - back * day });
  const database = currentShopDatabase();
  await database.syncState.put({ key: "staffNames", staff: [{ userId: "s-1", name }, { userId: "s-2", name: "Ama" }] });
  const sold = (id, soldBy, amountPesewas) => ({ shopId, deviceId: "seed", actorId: "seed-phone", v: 1, id, createdAt: now, updatedAt: now, total_amount: amountPesewas, payment_method: "cash", items_json: "[]", note: "", type: "sale", paymentType: "cash", soldBy, amountPesewas });
  await database.transactions.bulkAdd([sold("a", "s-1", 123_456_700), sold("b", "s-2", 700)]);
}

const HELPERS = `
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const colour = (el) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = getComputedStyle(el).backgroundColor;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : [r, g, b];
  };
  // Of the words themselves: a cell is one box however its text breaks.
  const words = (el) => { const range = document.createRange(); range.selectNodeContents(el); return [...range.getClientRects()].filter((r) => r.width); };
  const lines = (el) => new Set(words(el).map((r) => Math.round(r.bottom))).size;
  const sideways = document.documentElement.scrollWidth - innerWidth;`;

const TABLE = (card) => `(() => {
  const card = document.querySelector(${JSON.stringify(card)});
  const table = card?.querySelector("[data-columns]");
  if (!table || document.fonts.status !== "loaded") return null;
  ${HELPERS}
  const own = card.getBoundingClientRect();
  const inside = (el) => words(el).every((r) => r.left >= own.left && r.right <= own.right);
  const right = (el) => { const all = words(el); return all.length ? Math.max(...all.map((r) => r.right)) : null; };
  const heads = [...table.querySelectorAll("thead th")];
  return {
    sideways, tables: card.querySelectorAll("[data-columns]").length,
    headRows: card.querySelectorAll("[data-column-heads]").length,
    heads: heads.map((head) => ({ word: text(head), scope: head.scope, display: getComputedStyle(head).display, size: getComputedStyle(head).fontSize, lines: lines(head), inside: inside(head), right: right(head), colours: [head, head.parentElement, head.parentElement.parentElement].map(colour) })),
    groups: [...table.querySelectorAll(".row-stripes")].map((group) => [...group.children].map((row) => ({
      text: text(row), colour: colour(row), height: row.getBoundingClientRect().height, name: text(row.querySelector("[data-row-name]")),
      values: [...row.querySelectorAll("[data-row-fact]")].map((cell) => ({ text: text(cell), lines: lines(cell), inside: inside(cell), right: right(cell), cut: cell.scrollWidth > cell.clientWidth + 1 }))
    })))
  };
})()`;

const DELIVERIES = `(() => {
  const cards = [...document.querySelectorAll("[data-delivery]")];
  if (cards.length !== 2) return null;
  ${HELPERS}
  return { sideways, cards: cards.map((card) => ({
    rows: [...card.querySelectorAll("[data-delivery-line]")].map((row) => ({ label: row.dataset.deliveryLine, colour: colour(row), height: row.getBoundingClientRect().height })),
    arrived: colour(card.querySelector("h2")),
    correct: { found: !!card.querySelector("[data-correct-delivery]"), striped: !!card.querySelector("[data-correct-delivery]")?.closest(".row-stripes") }
  })) };
})()`;

const press = (app, selector) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.offsetParent);
  el?.click();
  return !!el;
})()`), selector);

const STRIPE = [1, 3, 5].map((i) => parseInt(stripeOf("default", 5).slice(i, i + 2), 16));
function checkColours(at, rows) {
  rows.forEach(({ colour, height }, index) => {
    if (index % 2) assert.ok(colour?.every((value, i) => Math.abs(value - STRIPE[i]) <= 1), `${at}, row ${index + 1}: ${colour} is the stripe ${STRIPE}`);
    else assert.equal(colour, null, `${at}, row ${index + 1} is plain`);
    assert.ok(height >= 40, `${at}, row ${index + 1}: ${height}px high`);
  });
}

const LISTS = [
  ["WhatSells", '[data-what-sells-list="best"]', ["Item", "Sold", "Sales"], [5]], // the fifth: Sales with no item, of the two sellers
  ["CustomersAndSellers", "[data-owed-age-list]", ["Name", "Owing since", "Amount"], [2, 2]],
  ["CustomersAndSellers", '[data-money-card="sellers"]', ["Seller", "Sales", "Amount"], [3]]
];

test("one heading row, values without their words, and striped Deliveries cards, at 340 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: { lists: `await (${seedLists})(${JSON.stringify(LONG)});` }, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 2000], [1280, 1000]]) {
      await app.open("lists", width, height);
      for (const [group, card, heads, sizes] of LISTS) {
        const at = `${width}px, ${card}`;
        await app.tab("Money");
        await press(app, "[data-more-details-row]");
        await press(app, `[data-details-group="${group}"]`);
        const page = await waitFor(() => app.evaluate(TABLE(card)), at);
        await shot(`columns-${group}-${width}`);
        assert.ok(page.sideways <= 0, `${at}: no sideways scroll`);
        assert.deepEqual([page.tables, page.headRows], [1, 1], `${at}: one heading row`);
        assert.deepEqual(page.heads.map(({ word }) => word), heads, at);
        for (const head of page.heads) {
          assert.deepEqual([head.scope, head.display, head.size], ["col", "table-cell", "17px"], `${at}, ${head.word}: a column header`);
          assert.equal(head.lines, 1, `${at}, ${head.word}: does not wrap`);
          assert.ok(head.inside, `${at}, ${head.word}: inside the card`);
          assert.deepEqual(head.colours, [null, null, null], `${at}, ${head.word}: not tinted`);
        }
        assert.deepEqual(page.groups.map((rows) => rows.length), sizes, `${at}: its rows`);
        for (const rows of page.groups) {
          checkColours(at, rows);
          for (const row of rows) {
            assert.ok(row.text.startsWith(row.name));
            assert.doesNotMatch(row.text.slice(row.name.length), /Sold|Sales|Owing since/, `${at}, ${row.name}: no repeated word`);
            assert.match(row.values.at(-1).text, /^₵[\d,]+\.\d\d$/, `${at}, ${row.name}: its amount`);
            row.values.forEach((value, index) => {
              if (value.text === "") return; // Sales with no item has no quantity.
              assert.ok(value.lines === 1 && value.inside && !value.cut, `${at}, ${row.name}: ${value.text} is whole, on one line`);
              assert.ok(Math.abs(value.right - page.heads[index + 1].right) <= 1, `${at}, ${row.name}: ${value.text} ends under ${heads[index + 1]}`);
            });
          }
        }
        const long = page.groups.flat().find(({ name }) => name === LONG);
        assert.equal(long?.values.at(-1).text, BIG, `${at}: the long name with the long amount`);
      }

      const at = `${width}px, Deliveries`;
      await app.tab("Items");
      await app.click(`^${LONG}`);
      await press(app, "[data-deliveries-row]");
      const page = await waitFor(() => app.evaluate(DELIVERIES), at);
      await shot(`columns-deliveries-${width}`);
      assert.ok(page.sideways <= 0, `${at}: no sideways scroll`);
      for (const { rows, arrived, correct } of page.cards) {
        assert.deepEqual(rows.slice(0, 5).map(({ label }) => label), ["Paid for one", "Sold", "Left", "Sales", "Profit"], at);
        checkColours(at, rows);
        assert.equal(arrived, null, `${at}: the Arrived line is plain`);
        assert.deepEqual(correct, { found: true, striped: false }, `${at}: Correct is not in the stripes`);
      }
    }
  });
});
