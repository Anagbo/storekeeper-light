import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { stripeOf } from "./helpers/rowStripe.js";

// SLOW tier. rules_global.column_headings in real Edge at 340, 1024 and 1280: Best sellers, Who owes you by how long,
// Customers who paid you most and Sales by seller (here and on My money) have one heading row and rows with the values
// only; from 1024px the deliveries of the Stock page too, and a row opens its item; the lines in the Deliveries cards
// are striped. Names of 40 characters and amounts of ₵1,234,567.00. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const LONG = "Nana Akosua Perfumed Long Grain Rice 5kg";
// The biggest amount of each shop: a long one, the longest beside which no word of a name may break (point 11), and one
// between them.
const SHOPS = { long: [123_456_700, "₵1,234,567.00"], ordinary: [9_999_900, "₵99,999.00"], six: [99_999_900, "₵999,999.00"] };

async function seedLists(name, big) {
  const { recordStockArrived, recordStockAdjust } = await import("./src/db/stock.js");
  const { recordDebtCollection } = await import("./src/db/debts.js");
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const now = Date.now();
  const day = 86_400_000;
  const items = [];
  // Two deliveries today of the long name and of Soap; 1 Soap is lost, so the table of the Stock page has its Lost.
  for (const [itemName, price] of [[name, big], ["Soap", 600], ["Milk", 500], ["Tea", 400]]) {
    const counts = price > 500;
    const item = await createProduct({ name: itemName, pricePesewas: price, ...(counts ? { stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } } : {}) });
    for (const units of counts ? [5, 6] : []) await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas: 100 }], now });
    if (itemName === "Soap") await recordStockAdjust({ productId: item.id, signedQuantityMilli: -1000, reason: "damaged", now });
    items.push([item, price]);
  }
  const saleItems = items.map(([item, price]) => ({ productId: item.id, name: item.name, unit: "piece", quantityMilli: 1000, unitPricePesewas: price, total_amount: price }));
  await recordCashSale({ amountPesewas: saleItems.reduce((sum, line) => sum + line.total_amount, 0), attemptId: "heads", now, saleItems });
  // Delivered 40 days ago: two never sold (Not sold in 30 days), two sold on three days with 3 days left (Running out soon).
  for (const [itemName, unit, sells] of [["Golden Harvest Parboiled Rice Family 5kg", "piece", 0], ["Cooking oil", "bottle", 0], ["Sunlight Washing Powder Lemon Fresh 500g", "piece", 3], ["Sugar", "kg", 3]]) {
    const item = await createProduct({ name: itemName, pricePesewas: 500, stock: { trackStock: true, unit, countedQuantityMilli: null } });
    await recordStockArrived({ lines: [{ productId: item.id, quantityMilli: 10_000, unitCostPesewas: 100 }], now: now - 40 * day });
    for (let back = sells; back > 0; back -= 1) {
      await recordCashSale({ amountPesewas: 1500, attemptId: `${itemName}-${back}`, now: now - back * day, saleItems: [{ productId: item.id, name: itemName, unit, quantityMilli: 3000, unitPricePesewas: 500, total_amount: 1500 }] });
    }
  }
  // Five people in two ranges; the first two have paid half today. The first has the long name and amounts, the last a
  // word of 12 letters, the longest that has to stay whole (point 11).
  for (const [who, amountPesewas, back] of [[name, big * 2, 101], ["Akosua", 18_000, 100], ["Nana Akosua", 4500, 3], ["Kwabena Mensah", 1500, 3], ["Christabella", 1000, 3]]) {
    const { debtId } = await recordCreditSale({ name: who, amountPesewas, creditReason: "Rice", now: now - back * day });
    if (back > 90) await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: amountPesewas / 2 }], now });
  }
  const database = currentShopDatabase();
  await database.syncState.put({ key: "staffNames", staff: [{ userId: "s-1", name }, { userId: "s-2", name: "Christabella" }] });
  const sold = (id, soldBy, amountPesewas) => ({ shopId, deviceId: "seed", actorId: "seed-phone", v: 1, id, createdAt: now, updatedAt: now, total_amount: amountPesewas, payment_method: "cash", items_json: "[]", note: "", type: "sale", paymentType: "cash", soldBy, amountPesewas });
  await database.transactions.bulkAdd([sold("a", "s-1", big), sold("b", "s-2", 700)]);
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
  // The words that stand on two lines: each word of the text measured on its own.
  const broken = (el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const found = [];
    while (walker.nextNode()) for (const match of walker.currentNode.data.matchAll(/\\S+/g)) {
      const range = document.createRange();
      range.setStart(walker.currentNode, match.index);
      range.setEnd(walker.currentNode, match.index + match[0].length);
      if (new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.bottom))).size > 1) found.push(match[0]);
    }
    return found;
  };
  return {
    sideways, tables: card.querySelectorAll("[data-columns]").length,
    headRows: card.querySelectorAll("[data-column-heads]").length,
    heads: heads.map((head) => ({ word: text(head), scope: head.scope, display: getComputedStyle(head).display, size: getComputedStyle(head).fontSize, lines: lines(head), inside: inside(head), right: right(head), colours: [head, head.parentElement, head.parentElement.parentElement].map(colour) })),
    // A table that is too wide first eats the padding at the right of its card.
    offCentre: Math.abs((table.getBoundingClientRect().left - own.left) - (own.right - table.getBoundingClientRect().right)),
    bodies: table.querySelectorAll("tbody.row-stripes").length,
    rows: [...table.querySelectorAll(".row-stripes > tr")].map((row) => {
      // All its words but the name, and the date the phone has under a name (points 2 and 10).
      const rest = row.cloneNode(true);
      rest.querySelectorAll("[data-row-name], [data-owing-since], [data-last-visit]").forEach((el) => el.remove());
      const lead = row.querySelector("[data-row-lead]");
      return {
        rest: text(rest), colour: colour(row), height: row.getBoundingClientRect().height, name: text(row.querySelector("[data-row-name]")),
        broken: [lead, row.querySelector("[data-row-name]")].flatMap((el) => (el ? broken(el) : [])),
        edges: [...row.cells].map((cell) => cell.getBoundingClientRect().right),
        lead: lead && text(lead), leadInside: !lead || inside(lead), nameInside: inside(row.querySelector("[data-row-name]")),
        values: [...row.querySelectorAll("[data-row-fact]")].map((cell) => ({ text: text(cell), lines: lines(cell), inside: inside(cell), right: right(cell), cut: cell.scrollWidth > cell.clientWidth + 1 }))
      };
    })
  };
})()`;

// Where a tap at the left, in the middle and at the right of the first row goes: the button of the row, or not.
const ROW_TAPS = `(() => {
  const row = document.querySelector("[data-stock-table] .row-stripes > tr");
  row.scrollIntoView({ block: "center" });
  const r = row.getBoundingClientRect();
  return [r.left + 4, (r.left + r.right) / 2, r.right - 4].map((x) => !!document.elementFromPoint(x, (r.top + r.bottom) / 2)?.closest("[data-stock-row]"));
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

// The Total under the table of My money (point 8): plain, no row of the table, as wide as the words of the card.
const TOTAL = `(() => {
  const card = document.querySelector('[data-card="sales-by-seller"]');
  const total = card.querySelector("[data-row=sales-total]");
  ${HELPERS}
  return { colour: colour(total), inTable: !!total.closest("table"), below: total.getBoundingClientRect().top >= card.querySelector("table").getBoundingClientRect().bottom, words: text(total) };
})()`;

// [the page of More details, or My money itself; the card, its headings, how many rows, the least height of a row]
const LISTS = (phone) => [
  ["MyMoney", '[data-card="sales-by-seller"]', ["Seller", "Sales", "Amount"], 3, 48],
  ["WhatSells", '[data-what-sells-list="best"]', ["Item", "Sold", "Sales"], 5, 40], // the fifth: Sales with no item, of the two sellers
  ["WhatSells", '[data-what-sells-list="slow"]', ["Item", "Left", "Last sold"], 2, 40],
  ["HowMyStockFared", "[data-run-out-list]", ["Item", "Days left", "Left"], 2, 40],
  ["CustomersAndSellers", "[data-owed-age-list]", phone ? ["How long", "Name", "Amount"] : ["How long", "Name", "Owing since", "Amount"], 5, 40],
  ["CustomersAndSellers", "[data-customers-list]", phone ? ["Name", "Paid"] : ["Name", "Paid", "Last visit"], 2, 40],
  ["CustomersAndSellers", '[data-money-card="sellers"]', ["Seller", "Sales", "Amount"], 3, 40],
  ...(phone ? [] : [["HowMyStockFared", "[data-stock-table]", ["Item", "Arrived", "Quantity", "Sold", "Lost", "Left", "Sales", "Profit"], 4, 48]])
];
const AMOUNT = /^−?₵[\d,]+\.\d\d$/;

test("one heading row, values without their words, the Stock table and striped Deliveries cards, at 340, 1024 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const seeds = Object.fromEntries(Object.entries(SHOPS).map(([shop, [big]]) => [shop, `await (${seedLists})(${JSON.stringify(LONG)}, ${big});`]));
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      // What was read is painted two frames later.
      await app.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height, shop] of [[340, 2000, "long"], [1024, 1200, "long"], [1280, 1000, "long"], [340, 2000, "ordinary"], [1024, 1200, "ordinary"], [1280, 1000, "ordinary"], [340, 2000, "six"]]) {
      await app.open(shop, width, height);
      const BIG = SHOPS[shop][1];
      for (const [group, card, heads, count, least] of LISTS(width === 340)) {
        const at = `${width}px, ${shop}, ${card}`;
        const money = heads.some((head) => ["Sales", "Amount", "Paid"].includes(head));
        await app.tab("Money");
        if (group !== "MyMoney") {
          await press(app, "[data-more-details-row]");
          await press(app, `[data-details-group="${group}"]`);
        }
        const page = await waitFor(() => app.evaluate(TABLE(card)), at);
        if (group === "MyMoney") {
          await app.evaluate(`document.querySelector('${card}').scrollIntoView({ block: "center" })`);
          const total = await app.evaluate(TOTAL);
          assert.deepEqual([total.colour, total.inTable, total.below], [null, false, true], `${at}: the Total stays plain, below the table`);
          assert.match(total.words, /^Total ?₵[\d,]+\.\d\d$/, `${at}: the Total has no new figure`);
        }
        await shot(`columns-${group}-${width}${shop === "long" ? "" : `-${shop}`}`);
        assert.ok(page.sideways <= 0, `${at}: no sideways scroll`);
        assert.ok(page.offCentre <= 1, `${at}: the table is not wider than its place (${page.offCentre}px)`);
        assert.deepEqual([page.tables, page.headRows], [1, 1], `${at}: one heading row`);
        assert.deepEqual(page.heads.map(({ word }) => word), heads, at);
        for (const head of page.heads) {
          assert.deepEqual([head.scope, head.display, head.size], ["col", "table-cell", "17px"], `${at}, ${head.word}: a column header`);
          assert.equal(head.lines, 1, `${at}, ${head.word}: does not wrap`);
          assert.ok(head.inside, `${at}, ${head.word}: inside the card`);
          assert.deepEqual(head.colours, [null, null, null], `${at}, ${head.word}: not tinted`);
        }
        assert.deepEqual([page.bodies, page.rows.length], [1, count], `${at}: its rows, in one part`);
        checkColours(at, page.rows);
        // Point 11: with amounts up to 99,999.00 every word is whole, and a column ends at one place in all its rows.
        if (shop === "ordinary") for (const { name, broken } of page.rows) assert.deepEqual(broken, [], `${at}, ${name}: no word is split`);
        page.rows[0].edges.forEach((_, column) => {
          const ends = page.rows.map(({ edges }) => edges[column]);
          assert.ok(Math.max(...ends) - Math.min(...ends) <= 1, `${at}, column ${column + 1}: its rows end at one place (${ends.join(", ")})`);
        });
        page.rows[0].values.forEach((_, column) => {
          const ends = page.rows.map(({ values }) => values[column].right).filter((right) => right !== null);
          assert.ok(Math.max(...ends) - Math.min(...ends) <= 1, `${at}, value ${column + 1}: its numbers end at one place (${ends.join(", ")})`);
        });
        for (const row of page.rows) {
          assert.ok(row.height >= least, `${at}, ${row.name}: ${least}px or taller (${row.height})`);
          assert.ok(row.leadInside && row.nameInside, `${at}, ${row.name}: its words are inside the card`);
          for (const word of heads) assert.ok(!row.rest.includes(word), `${at}, ${row.name}: ${word} is not repeated`);
          if (money) assert.ok(row.values.some(({ text }) => AMOUNT.test(text)), `${at}, ${row.name}: its amount`);
          const before = heads.length - row.values.length;
          row.values.forEach((value, index) => {
            if (value.text === "") return; // Sales with no item has no quantity, a delivery with nothing lost no Lost.
            assert.ok(value.lines === 1 && value.inside && !value.cut, `${at}, ${row.name}: ${value.text} is whole, on one line`);
            assert.ok(Math.abs(value.right - page.heads[before + index].right) <= 1, `${at}, ${row.name}: ${value.text} ends under ${heads[before + index]}`);
          });
        }
        if (money) assert.ok(page.rows.some(({ name, values }) => name === LONG && values.some(({ text }) => text === BIG)), `${at}: the long name with the long amount`);
        if (heads[0] === "How long") assert.deepEqual(page.rows.map(({ lead, name }) => [lead, name]), [["More than 90 days", LONG], ["More than 90 days", "Akosua"], ["7 days or less", "Nana Akosua"], ["7 days or less", "Kwabena Mensah"], ["7 days or less", "Christabella"]], at);
        if (card === "[data-stock-table]") {
          assert.deepEqual(await app.evaluate(ROW_TAPS), [true, true, true], `${at}: the whole row is the button`);
          const { name } = page.rows[0];
          await press(app, "[data-stock-row]");
          await waitFor(() => app.evaluate(`document.querySelector("[data-deliveries-item]")?.textContent === ${JSON.stringify(name)}`), `${at}: a row opens the deliveries of its item`);
        }
      }
      if (width === 340) {
        await app.tab("Money");
        await press(app, "[data-more-details-row]");
        await press(app, '[data-details-group="HowMyStockFared"]');
        const cards = await waitFor(() => app.evaluate(`(() => {
          const cards = [...document.querySelectorAll("button[data-stock-row]")];
          return cards.length === 4 && { tables: document.querySelectorAll("[data-stock-table]").length, words: cards.every((card) => /Arrived.*Sold.*Left.*Sales/.test(card.textContent)), striped: cards.some((card) => card.closest(".row-stripes") || card.querySelector(".row-stripes")) };
        })()`), "340px, Stock: its cards");
        assert.deepEqual(cards, { tables: 0, words: true, striped: false }, "340px, Stock: still cards, not striped");
      }

      const at = `${width}px, Deliveries`;
      await app.tab("Items");
      await app.click(`^${LONG}`);
      await press(app, "[data-deliveries-row]");
      const page = await waitFor(() => app.evaluate(DELIVERIES), at);
      if (shop === "long") await shot(`columns-deliveries-${width}`);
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
