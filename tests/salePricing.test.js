import assert from "node:assert/strict";
import { test } from "node:test";
import { linePricing, repriceLines, repriceSaleParams } from "../src/lib/salePricing.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../src/lib/saleItems.js";
import { productIdFor } from "./helpers/builders.js";

// Price levels on Sell, part 2: the price of a line at the sale's level, and the cart priced again when it moves.
const BASE = { id: "0193a8c0-0000-7000-8000-000000000b00", isBase: true };
const WHOLE = { id: "0193a8c0-0000-7000-8000-000000000b01" };
const DIST = { id: "0193a8c0-0000-7000-8000-000000000b02" };
const OLD = { id: "0193a8c0-0000-7000-8000-000000000b03", archivedAt: 5 };
const MILO = { id: productIdFor(1), name: "Milo", unit: "piece", defaultPricePesewas: 1_200 };
const RICE = { id: productIdFor(2), name: "Rice", unit: "kg", defaultPricePesewas: 800 };
// Priced only at Wholesale: no price of its own.
const NEW = { id: productIdFor(3), name: "New", unit: "piece", defaultPricePesewas: null };
const price = (product, level, pricePesewas) => ({ id: `${product.id}-${level.id}`, productId: product.id, priceLevelId: level.id, pricePesewas, deletedAt: null });
const PRICES = [price(MILO, WHOLE, 1_000), price(MILO, DIST, 0), price(MILO, OLD, 1), price(NEW, WHOLE, 300)];
const BOOK = { levels: [BASE, WHOLE, DIST, OLD], itemPrices: PRICES, products: new Map([MILO, RICE, NEW].map((product) => [product.id, product])) };

const line = (product, levelId, quantityMilli = 1_000, more = {}) => normalizeSaleItems([{
  productId: product.id, name: product.name, quantityMilli, unit: product.unit, ...linePricing(product, levelId, BOOK), ...more
}])[0];
const OTHER = { productId: null, name: "Other amount", subtitle: "From Sell", quantityMilli: 1_000, unit: "piece", unitPricePesewas: 500 };
const told = (lines) => lines.map((entry) => [entry.unitPricePesewas, entry.total_amount, entry.priceLevelId, entry.priceSource]);

test("the base level, a level price, and the base price where the level has none or 0", () => {
  assert.deepEqual(linePricing(MILO, null, BOOK), { unitPricePesewas: 1_200, priceLevelId: BASE.id, priceSource: "level" });
  assert.deepEqual(linePricing(MILO, BASE.id, BOOK), { unitPricePesewas: 1_200, priceLevelId: BASE.id, priceSource: "level" });
  assert.deepEqual(linePricing(MILO, WHOLE.id, BOOK), { unitPricePesewas: 1_000, priceLevelId: WHOLE.id, priceSource: "level" });
  assert.deepEqual(linePricing(RICE, WHOLE.id, BOOK), { unitPricePesewas: 800, priceLevelId: WHOLE.id, priceSource: "fallback" });
  assert.deepEqual(linePricing(MILO, DIST.id, BOOK), { unitPricePesewas: 1_200, priceLevelId: DIST.id, priceSource: "fallback" });
  assert.equal(linePricing(NEW, null, BOOK).unitPricePesewas, null, "no price at all at the base");
  assert.equal(linePricing(NEW, WHOLE.id, BOOK).unitPricePesewas, 300);
});

test("an archived or unknown level is the base level; with no base record the base carries no fields", () => {
  for (const levelId of [OLD.id, "0193a8c0-0000-7000-8000-000000000bff"]) {
    assert.deepEqual(linePricing(MILO, levelId, BOOK), { unitPricePesewas: 1_200, priceLevelId: BASE.id, priceSource: "level" });
  }
  assert.deepEqual(linePricing(MILO, null, { levels: [], itemPrices: [] }), { unitPricePesewas: 1_200 });
  assert.deepEqual(linePricing(MILO, WHOLE.id, { levels: [WHOLE], itemPrices: PRICES }), { unitPricePesewas: 1_000, priceLevelId: WHOLE.id, priceSource: "level" });
});

test("another level prices every item line again; there and back gives the same lines", () => {
  const cart = [line(MILO, null, 3_000), line(RICE, null, 2_500)];
  const whole = repriceLines(cart, WHOLE.id, BOOK);
  assert.deepEqual(told(whole), [[1_000, 3_000, WHOLE.id, "level"], [800, 2_000, WHOLE.id, "fallback"]]);
  assert.equal(totalSaleItemsPesewas(whole), 5_000);
  assert.deepEqual(repriceLines(whole, BASE.id, BOOK), cart);
  assert.equal(repriceLines(cart, null, BOOK), cart, "already at the level: the same list");
  assert.equal(repriceLines(whole, WHOLE.id, BOOK), whole);
  assert.deepEqual(told(repriceLines(whole, OLD.id, BOOK)), told(cart), "an archived level resolves to base");
});

test("a price typed by hand and the typed Other amount never change", () => {
  const manual = line(MILO, null, 1_000, { unitPricePesewas: 1_111, priceSource: "manual" });
  const cart = [normalizeSaleItems([OTHER])[0], manual, line(MILO, null)];
  const whole = repriceLines(cart, WHOLE.id, BOOK);
  assert.deepEqual(whole[0], cart[0]);
  assert.deepEqual(whole[1], cart[1]);
  assert.deepEqual(told(whole.slice(2)), [[1_000, 1_000, WHOLE.id, "level"]]);
});

test("a line whose item has no price at the level keeps its price and the level it was priced at", () => {
  const cart = [line(NEW, WHOLE.id)];
  assert.equal(repriceLines(cart, BASE.id, BOOK), cart);
});

test("large quantities and a very large price stay whole pesewas; a total too large to add up changes nothing", () => {
  const dear = { ...BOOK, itemPrices: [price(MILO, WHOLE, 1_000_000_000_000)] };
  const [big] = repriceLines([line(MILO, null, 1_000_000)], WHOLE.id, dear);
  assert.equal(big.total_amount, 1_000_000_000_000_000);
  assert.ok(Number.isSafeInteger(big.total_amount));
  const [fraction] = repriceLines([line(RICE, null, 333)], WHOLE.id, { ...BOOK, itemPrices: [price(RICE, WHOLE, 1_001)] });
  assert.equal(fraction.total_amount, 333, "rounded half up, as every line");

  const cart = [line(MILO, null, 10_000_000)];
  assert.equal(repriceLines(cart, WHOLE.id, dear), cart);
});

test("priced at one level with no row at the other: there the base price as fallback, and back the level price", () => {
  // Milo has a row at Wholesale and, at Distributor, only one of 0; a third level has no row at all.
  const NONE = { id: "0193a8c0-0000-7000-8000-000000000b04" };
  const book = { ...BOOK, levels: [...BOOK.levels, NONE] };
  const atWhole = repriceLines([line(MILO, null, 2_000)], WHOLE.id, book);
  assert.deepEqual(told(atWhole), [[1_000, 2_000, WHOLE.id, "level"]]);
  for (const other of [NONE, DIST]) {
    const atOther = repriceLines(atWhole, other.id, book);
    assert.deepEqual(told(atOther), [[1_200, 2_400, other.id, "fallback"]]);
    assert.deepEqual(told(repriceLines(atOther, WHOLE.id, book)), told(atWhole));
  }
});

test("no reprice gives a price of 0 or a total of 0 or less, at 1, 2, 10, half and the largest the pad takes", () => {
  // Level prices of 0, below 0 and missing count as no price; 1 pesewa is the cheapest real one.
  const books = [0, -500, null, undefined, 1].map((pesewas) => ({ ...BOOK, itemPrices: [price(MILO, WHOLE, pesewas), price(RICE, WHOLE, pesewas)] }));
  // Pieces are whole (999,999 at most on 38); kg takes 3 decimals (999,999.999).
  const sold = [[MILO, 1_000], [MILO, 2_000], [MILO, 10_000], [MILO, 999_999_000],
    [RICE, 1_000], [RICE, 2_000], [RICE, 10_000], [RICE, 500], [RICE, 999_999_999]];
  for (const book of books) {
    for (const [product, quantityMilli] of sold) {
      const [there] = repriceLines([line(product, null, quantityMilli)], WHOLE.id, book);
      const [back] = repriceLines([there], BASE.id, book);
      for (const entry of [there, back]) {
        const at = `${product.name} x ${quantityMilli}: ${entry.unitPricePesewas} and ${entry.total_amount}`;
        assert.ok(entry.unitPricePesewas > 0, at);
        assert.ok(entry.total_amount > 0 && Number.isSafeInteger(entry.total_amount), at);
      }
      assert.equal(there.priceLevelId, WHOLE.id);
    }
  }
});

// A book with Wholesale prices for Rice and Milo only.
const wholeAt = (rice, milo = 1_000) => ({ ...BOOK, itemPrices: [price(RICE, WHOLE, rice), price(MILO, WHOLE, milo)] });

test("a line too small to sell at the new price keeps its price and source; the rest of the cart reprices", () => {
  // 0.001 kg: 800 and 500 a kg round to 1 pesewa, 499 rounds to 0, which add time refuses.
  const cart = [line(RICE, null, 1), line(MILO, null, 2_000)];
  const low = repriceLines(cart, WHOLE.id, wholeAt(499));
  assert.equal(low[0].total_amount, 1);
  assert.deepEqual(low[0], cart[0], "the price, level and source it had");
  assert.deepEqual(told(low.slice(1)), [[1_000, 2_000, WHOLE.id, "level"]]);
  assert.equal(totalSaleItemsPesewas(low), 2_001);
  assert.deepEqual(told(repriceLines(cart, WHOLE.id, wholeAt(500))), [[500, 1, WHOLE.id, "level"], [1_000, 2_000, WHOLE.id, "level"]]);

  const alone = [cart[0]];
  assert.equal(repriceLines(alone, WHOLE.id, wholeAt(499)), alone, "nothing else to price: the same list");

  // Back from a level where it did sell: 1 pesewa stays 1 pesewa when the base would give 0.
  const cheapBase = { ...wholeAt(900), products: new Map([...BOOK.products, [RICE.id, { ...RICE, defaultPricePesewas: 400 }]]) };
  const atWhole = [normalizeSaleItems([{ ...cart[0], unitPricePesewas: 900, priceLevelId: WHOLE.id }])[0]];
  assert.equal(repriceLines(atWhole, BASE.id, cheapBase), atWhole);
});

test("half a piece at the cheapest price is 1 pesewa, never 0", () => {
  const [half] = repriceLines([line(MILO, null, 500)], WHOLE.id, wholeAt(800, 1));
  assert.deepEqual(told([half]), [[1, 1, WHOLE.id, "level"]]);
});

test("the largest quantity at a very large price is a whole number of pesewas", () => {
  const [big] = repriceLines([line(RICE, null, 999_999_999)], WHOLE.id, wholeAt(9_000_000_001));
  assert.equal(big.total_amount, 8_999_999_992_000_000);
  assert.ok(Number.isSafeInteger(big.total_amount));
  assert.equal(totalSaleItemsPesewas([big]), big.total_amount);
});

test("a screen's amount follows the cart only when it was the cart's total", () => {
  const reprice = (lines) => repriceLines(lines, WHOLE.id, BOOK);
  const saleItems = [line(MILO, null)];
  assert.equal(repriceSaleParams({ amountPesewas: 1_200, saleItems }, reprice).amountPesewas, 1_000);
  assert.equal(repriceSaleParams({ amountPesewas: 50, saleItems }, reprice).amountPesewas, 50);
  for (const params of [undefined, {}, { amountPesewas: 700, saleItems: [] }]) assert.equal(repriceSaleParams(params, reprice), params);
});
