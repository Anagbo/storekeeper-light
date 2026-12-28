import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. Price levels on Sell in real Edge (phones 340 and 393, wide 768, 1024 and 1280): a wholesale customer changes
// the tile prices and the total and back, a price typed by hand stays, both answers of 17's question, a long name in
// the picker, nothing wider than the page and the bottom bar where it was.
const LONG = "Kwabena Asamoah-Boateng Of Adum Market Road";
const SEEDS = {
  levels: `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);
  const milo = await createProduct({ name: "Milo 400g", price: "12", cost: "9" });
  await db.itemPrices.add({ id: "p-w", productId: milo.id, priceLevelId: "w", pricePesewas: 1000, createdAt: 1, updatedAt: 1, deletedAt: null, shopId });
  await recordCreditSale({ amountPesewas: 500, name: "Ama", customerPriceLevelId: "w" });
  await recordCreditSale({ amountPesewas: 300, name: "Kofi" });
  await recordCreditSale({ amountPesewas: 200, name: ${JSON.stringify(LONG)} });`,
  // Two levels and not one saved customer.
  nobody: `
  const shopId = await openFreshShop();
  const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
  await db.priceLevels.bulkAdd([level("base", null, 0, true), level("w", "Wholesale", 1)]);
  await createProduct({ name: "Milo 400g", price: "12", cost: "9" });`
};
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.PRICE_SHOTS_DIR;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}

const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
const there = (app, selector, label) => waitFor(() => app.evaluate(`!!${q(selector)}`), label);
const gone = (app, selector, label) => waitFor(() => app.evaluate(`!${q(selector)}`), label);
async function tap(app, selector) {
  await waitFor(() => app.evaluate(`(() => { const el = ${q(selector)}; if (!el || el.disabled) return false; el.click(); return true; })()`), selector);
  await sleep(250);
}
async function click(app, source) {
  await app.click(source);
  await sleep(250);
}
// A person's row in the picker, by the whole name.
async function choose(app, name) {
  await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === ${JSON.stringify(name)});
    if (!el) return false; el.closest("button").click(); return true; })()`), `${name} in the picker`);
  await sleep(250);
}
const reads = (app, expression, expected, label) => waitFor(async () => (await app.evaluate(expression)) === expected, `${label}: ${expected}`);
const TILE_PRICE = `${q("[data-item-tile] [data-tile-price]")}.textContent`;
const NEXT = `[...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("Next · "))?.textContent`;
const OWED = `${q("[data-owed-tile]")}?.textContent`;
const QUESTION = '[role="alertdialog"]';
const noSideways = async (app, width, label) => {
  const found = await app.evaluate("document.documentElement.scrollWidth");
  assert.ok(found <= width, `${label}: no sideways scroll (${found})`);
};
// Where Sell's bottom bar stands.
const bar = (app) => app.evaluate(`(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.width)]; };
  const next = [...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("Next · "));
  return { next: box(next), summary: box(${q("[data-sale-summary]")}), tabs: box(${q("[data-tab-bar]")}) };
})()`);

// Wide: the two answers are 160 to 240px at the right of the dialog, one under the other, the dialog in the middle.
async function narrowAnswers(app, width) {
  const found = await app.evaluate(`(() => { const box = ${q(QUESTION)}, at = box.getBoundingClientRect(), style = getComputedStyle(box);
    return { centre: Math.round(at.left + at.width / 2 - document.documentElement.clientWidth / 2), inside: box.scrollWidth <= box.clientWidth,
      edge: at.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      buttons: [...box.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect(); return { width: r.width, right: r.right, top: r.top, whole: b.scrollWidth <= b.clientWidth }; }),
      focused: document.activeElement?.textContent.trim() }; })()`);
  const told = `${width}: ${JSON.stringify(found)}`;
  assert.ok(Math.abs(found.centre) <= 1 && found.inside, told);
  for (const button of found.buttons) {
    assert.ok(button.width >= 159.5 && button.width <= 240.5 && button.whole, told);
    assert.ok(Math.abs(button.right - found.edge) <= 1, told);
  }
  assert.ok(found.buttons[0].top < found.buttons[1].top, told);
  assert.equal(found.focused, "Use Retail prices", `${width}: focus starts on the first answer`);
}

// The question over Sell: the sheet is gone, the tile behind has the person at the level as it is, the two answers are
// whole and on the page, and the phone's Back is Keep.
async function sellQuestion(app, width) {
  await there(app, QUESTION, `${width}: the question over Sell`);
  await gone(app, "[data-customer-sheet]", `${width}: the sheet closed first`);
  assert.match(await app.evaluate(`${q("[data-customer-tile]")}.getAttribute("aria-label")`), /^Customer Kofi, Selling at Wholesale$/);
  const answers = await app.evaluate(`[...${q(QUESTION)}.querySelectorAll("button")].map((b) => [b.textContent.trim(), b.getBoundingClientRect().height, b.scrollWidth <= b.clientWidth])`);
  assert.deepEqual(answers.map(([words]) => words), ["Use Retail prices", "Keep Wholesale prices"], `${width}: ${JSON.stringify(answers)}`);
  assert.ok(answers.every(([, height, whole]) => height >= 47.5 && whole), `${width}: ${JSON.stringify(answers)}`);
  await noSideways(app, width, `${width}: the question over Sell`);
  if (width >= 768) await narrowAnswers(app, width);
  await shot(app, `${width}-sell-question`);
}

// Both answers of the question on 17. The sale's customer is removed before it and the level is Wholesale, set by
// hand; `held` and `used` are the owed amounts at Wholesale and at Retail, Kofi's only level.
async function bothAnswers(app, width, { held, used }) {
  await reads(app, OWED, `Owed${held}`, `${width}: 17`);
  await choose(app, "Kofi");
  await there(app, QUESTION, `${width}: the question`);
  const asked = await app.evaluate(`(() => { const box = ${q(QUESTION)};
    return { words: box.textContent, buttons: [...box.querySelectorAll("button")].map((b) => [b.textContent.trim(), b.getBoundingClientRect().height]) }; })()`);
  assert.match(asked.words, /Use Kofi’s Retail prices\?/);
  assert.deepEqual(asked.buttons.map(([words]) => words), ["Use Retail prices", "Keep Wholesale prices"], `${width}: two answers, no Back and no Cancel`);
  assert.ok(asked.buttons.every(([, height]) => height >= 47.5), `${width}: the answers are ${asked.buttons}`);
  await noSideways(app, width, `${width}: the question`);
  if (width >= 768) await narrowAnswers(app, width);
  await shot(app, `${width}-question`);
  await click(app, "^Keep Wholesale prices$");
  await gone(app, QUESTION, `${width}: Keep closes it`);
  await reads(app, OWED, `Owed${held}`, `${width}: Keep`);

  await choose(app, "Ama");
  assert.equal(await app.evaluate(`!!${q(QUESTION)}`), false, `${width}: a level she may buy at asks nothing`);
  await choose(app, "Kofi");
  await there(app, QUESTION, `${width}: asked again`);
  await click(app, "^Use Retail prices$");
  await gone(app, QUESTION, `${width}: Use closes it`);
  await reads(app, OWED, `Owed${used}`, `${width}: Use`);
}

test("phones 340 and 393: the level on the tiles and the total, a typed amount, 17's question and a long name", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [340, 393]) {
      await app.open("levels", width, 700);
      await there(app, "[data-customer-tile]", `${width}: the tile`);
      // A typed amount becomes the Other amount line; its price is the person's own, at every level.
      await app.sellByAmount();
      await click(app, "^5$");
      await click(app, "^Sell with items$");
      await there(app, "[data-item-tile]", `${width}: the items`);
      await tap(app, "[data-item-tile]");
      await there(app, "[data-sale-summary]", `${width}: the summary`);
      await reads(app, NEXT, "Next · ₵17.00", `${width}: Retail`);
      await reads(app, TILE_PRICE, "₵12.00", `${width}: Retail tile`);
      const before = await bar(app);
      await shot(app, `${width}-tile`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-customer-sheet] [data-person-name]", `${width}: the sheet`);
      await noSideways(app, width, `${width}: the sheet`);
      await shot(app, `${width}-sheet`);
      await choose(app, "Ama");
      await gone(app, "[data-customer-sheet]", `${width}: a customer closes the sheet`);
      await reads(app, TILE_PRICE, "₵10.00", `${width}: Wholesale tile`);
      await reads(app, NEXT, "Next · ₵15.00", `${width}: Wholesale total, the typed 5 kept`);
      assert.deepEqual(await bar(app), before, `${width}: Next, the summary button and the tab bar are where they were`);
      await noSideways(app, width, `${width}: Sell`);
      await shot(app, `${width}-wholesale`);

      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-sale-level="base"]');
      await tap(app, "[data-remove-customer]");
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      await reads(app, TILE_PRICE, "₵12.00", `${width}: back to Retail tile`);
      await reads(app, NEXT, "Next · ₵17.00", `${width}: back to Retail`);
      assert.deepEqual(await bar(app), before, `${width}: the bar after switching back`);

      // The priced cart: Review and pay at Wholesale, then 17's question.
      // Wholesale set by hand and Kofi may buy at Retail only, so he is asked about: over Sell, the sheet closed, his
      // name on the tile behind (PL-7 F2, design section 13).
      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-sale-level="w"]');
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      await tap(app, "[data-customer-tile]");
      await choose(app, "Kofi");
      await sellQuestion(app, width);
      await click(app, "^Keep Wholesale prices$");
      await gone(app, QUESTION, `${width}: Keep closes it`);
      await reads(app, NEXT, "Next · ₵15.00", `${width}: still Wholesale`);
      await click(app, "^Next · ");
      await noSideways(app, width, `${width}: Review and pay`);
      await shot(app, `${width}-cart`);
      await tap(app, '[aria-label="Close"]');
      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-sale-level="base"]');
      await tap(app, "[data-remove-customer]");
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      await reads(app, NEXT, "Next · ₵17.00", `${width}: Retail again`);

      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-sale-level="w"]');
      await tap(app, '[data-customer-sheet] [aria-label="Close"]');
      await reads(app, NEXT, "Next · ₵15.00", `${width}: Wholesale by hand`);

      await click(app, "^Next · ");
      await click(app, "^Owe$");
      await click(app, "^Next$");
      await bothAnswers(app, width, { held: "₵15.00", used: "₵17.00" });

      const long = await app.evaluate(`(() => { const el = [...document.querySelectorAll("[data-person-name]")].find((n) => n.textContent === ${JSON.stringify(LONG)});
        const style = getComputedStyle(el), text = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        return { cut: style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth, oneLine: text < parseFloat(style.lineHeight) * 1.5 }; })()`);
      assert.deepEqual(long, { cut: true, oneLine: true }, `${width}: the long name in the picker`);
      await noSideways(app, width, `${width}: 17`);
      await shot(app, `${width}-owe`);
    }
  });
});

test("340, a long name on the sale: Edit contact and Remove are one line each, the name cut", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    await app.open("levels", 340, 700);
    await there(app, "[data-item-tile]", "the items");
    await tap(app, "[data-item-tile]");
    await tap(app, "[data-customer-tile]");
    await choose(app, LONG);
    await tap(app, "[data-customer-tile]");
    await there(app, "[data-remove-customer]", "the actions");
    const found = await app.evaluate(`["[data-edit-sale-customer]", "[data-remove-customer]"].map((selector) => {
      const button = document.querySelector(selector), words = button.querySelector("span");
      return { height: button.getBoundingClientRect().height, name: button.textContent, cut: getComputedStyle(words).textOverflow === "ellipsis" && words.scrollWidth > words.clientWidth }; })`);
    for (const button of found) assert.ok(button.height >= 47.5 && button.height <= 56.5, JSON.stringify(found));
    assert.deepEqual(found.map((button) => [button.name, button.cut]), [["Edit contact", false], [`Remove ${LONG}`, true]]);
    await noSideways(app, 340, "the sheet with a long name");
    await shot(app, "340-long-name-sheet");
  });
});

test("340, no saved customers: the sheet and 17 each say their own line, whole", { skip, timeout: 420_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    // The paragraph with these words: there, and not wider than its box.
    const line = (words) => app.evaluate(`(() => { const el = [...document.querySelectorAll("p")].find((p) => p.textContent === ${JSON.stringify(words)});
      return el ? el.scrollWidth <= el.clientWidth : null; })()`);
    await app.open("nobody", 340, 700);
    await there(app, "[data-item-tile]", "the items");
    await tap(app, "[data-item-tile]");
    await tap(app, "[data-customer-tile]");
    await there(app, "[data-customer-sheet]", "the sheet");
    await waitFor(async () => (await line("No customers yet. Add a new person to continue.")) === true, "the sheet's line");
    await noSideways(app, 340, "the empty sheet");
    await shot(app, "340-nobody-sheet");
    await tap(app, '[data-customer-sheet] [aria-label="Close"]');

    await click(app, "^Next · ");
    await click(app, "^Owe$");
    await click(app, "^Next$");
    await waitFor(async () => (await line("No existing debtors yet. Add a new person to continue.")) === true, "17's line");
    await noSideways(app, 340, "17 with nobody");
    await shot(app, "340-nobody-owe");
  });
});

test("wide 768, 1024 and 1280: the level changes the pane and the tiles, and 17's question is a dialog", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [768, 1024, 1280]) {
      await app.open("levels", width, 800);
      await there(app, "[data-customer-tile]", `${width}: the tile`);
      await tap(app, "[data-item-tile]");
      const paneSays = (amount, label) => waitFor(() => app.evaluate(`${q('section[aria-labelledby="this-sale"]')}.textContent.includes("${amount}")`), `${width} ${label}: ${amount} in the pane`);
      await paneSays("₵12.00", "Retail");
      await shot(app, `${width}-tile`);

      await tap(app, "[data-customer-tile]");
      await there(app, "[data-wide-dialog] [data-person-name]", `${width}: the dialog`);
      await shot(app, `${width}-sheet`);
      await choose(app, "Ama");
      await gone(app, "[data-wide-dialog]", `${width}: a customer closes it`);
      await reads(app, TILE_PRICE, "₵10.00", `${width}: Wholesale tile`);
      await paneSays("₵10.00", "Wholesale");
      await noSideways(app, width, `${width}: Sell`);
      // Wide: the cart is the pane beside the tiles.
      await shot(app, `${width}-cart`);

      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-wide-dialog] [data-sale-level="base"]');
      await tap(app, "[data-wide-dialog] [data-remove-customer]");
      await tap(app, '[data-wide-dialog] [aria-label="Close"]');
      await reads(app, TILE_PRICE, "₵12.00", `${width}: back to Retail`);
      await paneSays("₵12.00", "back to Retail");

      // Wholesale set by hand, so picking Kofi (Retail only) asks over Sell; the phone's Back is Keep.
      await tap(app, "[data-customer-tile]");
      await tap(app, '[data-wide-dialog] [data-sale-level="w"]');
      await tap(app, '[data-wide-dialog] [aria-label="Close"]');
      await tap(app, "[data-customer-tile]");
      await choose(app, "Kofi");
      await sellQuestion(app, width);
      await app.evaluate("history.back()");
      await gone(app, QUESTION, `${width}: Back closes it`);
      await reads(app, TILE_PRICE, "₵10.00", `${width}: Back is Keep`);
      await tap(app, "[data-customer-tile]");
      await tap(app, "[data-wide-dialog] [data-remove-customer]");
      await tap(app, '[data-wide-dialog] [aria-label="Close"]');

      await click(app, "^Owe$");
      await click(app, "^Next$");
      await bothAnswers(app, width, { held: "₵10.00", used: "₵12.00" });
    }
  });
});
