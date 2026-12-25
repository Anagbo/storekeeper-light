import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The item's Deliveries in real Edge, 340px and wide: open the item, tap Deliveries, see the cards, Back.
// A long name and long amounts, so anything that can run out of a card does. SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const NAME = "Nana Akosua Special Perfumed Rice 50kg Extra Long Grain";

async function seedDeliveries(name) {
  const { recordStockArrived } = await import("./src/db/stock.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const item = await createProduct({ name, pricePesewas: 99_999_900, stock: { trackStock: true, unit: "bottle", countedQuantityMilli: null } });
  const at = (day) => new Date(2026, 10, day, 10).getTime();
  const deliver = (day, units, unitCostPesewas) => recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now: at(day) });
  const sell = (day, units) => recordCashSale({
    amountPesewas: units * 99_999_900, attemptId: `edge-${day}`, now: at(day),
    saleItems: [{ productId: item.id, name, unit: "bottle", quantityMilli: units * 1000, unitPricePesewas: 99_999_900, total_amount: units * 99_999_900 }]
  });
  await deliver(1, 12, 99_000_000);
  await sell(3, 9);
  await deliver(5, 12, 100_500_000);
  await sell(6, 5);
  // A salesperson does not enter what was paid.
  await becomeRole(shopId, "salesperson");
  await deliver(8, 6, null);
  await becomeRole(shopId, "owner");
}

// The same shop, then 4 bottles damaged: they come from the delivery of 05/11, the oldest with stock left.
async function seedLost(seed, name) {
  await seed(name);
  const { recordStockAdjust } = await import("./src/db/stock.js");
  const [item] = await db.products.toArray();
  await recordStockAdjust({ productId: item.id, signedQuantityMilli: -4000, reason: "damaged", now: new Date(2026, 10, 9, 10).getTime() });
}

const SCREEN = `(() => {
  const main = document.querySelector("main");
  const cards = [...document.querySelectorAll("[data-delivery]")];
  if (cards.length !== 3) return null;
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const back = main.querySelector('button[aria-label="Back"]').getBoundingClientRect();
  const inside = (el, box) => { const r = el.getBoundingClientRect(); return r.left >= box.left - 0.5 && r.right <= box.right + 0.5; };
  const leaves = [...main.querySelectorAll("h1, h2, h2 span, p, dt, dd")];
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    cards: cards.map((card) => [...card.querySelectorAll("h2 span, [data-delivery-line]")].map(text)),
    cardWidth: Math.max(...cards.map((card) => card.getBoundingClientRect().width)),
    back: { width: back.width, height: back.height },
    outside: [...leaves, ...cards].filter((el) => !inside(el, { left: 0, right: innerWidth })).map(text),
    outsideCard: cards.flatMap((card) => [...card.querySelectorAll("*")].filter((el) => !inside(el, card.getBoundingClientRect())).map(text)),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): only the shared text-helper class may be under 17px.
    small: leaves.filter((el) => !el.closest(".text-helper, [data-strips]") && parseFloat(getComputedStyle(el).fontSize) < 17).map(text),
    note: text(document.querySelector("[data-deliveries-note]"))
  };
})()`;

const ROW = `(() => {
  const row = document.querySelector("[data-deliveries-row]");
  if (!row) return null;
  row.scrollIntoView({ block: "center" });
  const r = row.getBoundingClientRect();
  return { left: r.left, right: r.right, width: r.width, height: r.height, innerWidth, scrollWidth: document.documentElement.scrollWidth };
})()`;

const CARDS = [
  ["Arrived 08/11/2026", "6 bottles", "Cost not entered", "Sold0 bottles", "Left6 bottles", "Sales₵0.00"],
  ["Arrived 05/11/2026", "12 bottles", "Paid for one₵1,005,000.00", "Sold2 bottles", "Left10 bottles", "Sales₵1,999,998.00", "Profit−₵10,002.00", "First sale06/11/2026"],
  ["Arrived 01/11/2026", "12 bottles", "Paid for one₵990,000.00", "Sold12 bottles", "Left0 bottles", "Sales₵11,999,988.00", "Profit₵119,988.00", "First sale03/11/2026", "Sold out06/11/2026", "Days to sell out5"]
];

test("Deliveries in Edge at 340, 800 and 1280: the row, the three cards, Back", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  const seeds = { deliveries: `await (${seedDeliveries})(${JSON.stringify(NAME)});` };
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    const shot = async (name) => {
      if (!SHOTS) return;
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 640], [800, 900], [1280, 800]]) {
      const at = `${width}x${height}`;
      await app.open("deliveries", width, height);
      await app.tab("Items");
      await app.click(`^${NAME}`);
      const row = await waitFor(() => app.evaluate(ROW), `${at}: the Deliveries row`);
      await shot(`row-${width}`);
      assert.ok(row.height >= 48, `${at}: the row is 48px or taller (${row.height})`);
      assert.ok(row.left >= 0 && row.right <= row.innerWidth && row.scrollWidth <= row.innerWidth, `${at}: the row is inside the screen`);
      await app.click("^Deliveries$");
      const screen = await waitFor(() => app.evaluate(SCREEN), `${at}: the three cards`);
      await shot(`deliveries-${width}`);
      assert.deepEqual(screen.cards, CARDS, at);
      assert.equal(screen.note, "Oldest stock is counted as sold first.", at);
      assert.ok(screen.scrollWidth <= screen.innerWidth, `${at}: no sideways scroll (${screen.scrollWidth})`);
      assert.deepEqual(screen.outside, [], `${at}: nothing outside the screen`);
      assert.deepEqual(screen.outsideCard, [], `${at}: nothing outside its card`);
      assert.deepEqual(screen.small, [], `${at}: no text under 17px`);
      assert.ok(screen.back.height >= 48 && screen.back.width >= 48, `${at}: Back is 48px or more`);
      // rules_global.wide_v2 F (23 Dec 2026): two columns of cards from 1024px; at 800 the page's one column beside the rail.
      if (width > 340) assert.ok(screen.cardWidth <= (width === 1280 ? 600 : 680), `${at}: the cards stay in their column (${screen.cardWidth})`);
      await app.click("^Back$");
      await waitFor(() => app.evaluate(ROW), `${at}: the item again after Back`);
    }
  });
});

test("Deliveries in Edge at 340: a card with Lost between Sold and Left, inside its card", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  const seeds = { lost: `await (${seedLost})(${seedDeliveries}, ${JSON.stringify(NAME)});` };
  await withEdgeApp({ seeds, env: ENV }, async (app) => {
    await app.open("lost", 340, 640);
    await app.tab("Items");
    await app.click(`^${NAME}`);
    await waitFor(() => app.evaluate(ROW), "340: the Deliveries row");
    await app.click("^Deliveries$");
    const screen = await waitFor(() => app.evaluate(SCREEN), "340: the three cards");
    if (SHOTS) {
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, "deliveries-lost-340.png"), Buffer.from(data, "base64"));
    }
    const [newest, partly, oldest] = CARDS;
    assert.deepEqual(screen.cards, [newest, [...partly.slice(0, 3), "Sold2 bottles", "Lost4 bottles", "Left6 bottles", ...partly.slice(5)], oldest]);
    assert.ok(screen.scrollWidth <= screen.innerWidth, `no sideways scroll (${screen.scrollWidth})`);
    assert.deepEqual(screen.outside, [], "nothing outside the screen");
    assert.deepEqual(screen.outsideCard, [], "nothing outside its card");
    assert.deepEqual(screen.small, [], "no text under 17px");
  });
});
