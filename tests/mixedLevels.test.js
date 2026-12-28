import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { mayBuyAt, ownLinesOutside } from "../src/lib/customerLevels.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../src/lib/saleItems.js";
import { lineLevelId, linePricing, priceLineAt, repriceLines } from "../src/lib/salePricing.js";
import { getSaleDraft, patchSaleDraft, removeSaleCustomer, resetSaleDraft, saleLineLevelsOf, setLineLevels } from "../src/pos/saleDraft.js";
import { productIdFor } from "./helpers/builders.js";

// Mixed price levels in one sale (design section 13, point 8): a line follows the sale's level or has its own.
const BASE = { id: "0193a8c0-0000-7000-8000-000000000b00", isBase: true, sort: 0 };
const WHOLE = { id: "0193a8c0-0000-7000-8000-000000000b01", sort: 1 };
const DIST = { id: "0193a8c0-0000-7000-8000-000000000b02", sort: 2 };
const OLD = { id: "0193a8c0-0000-7000-8000-000000000b03", sort: 3, archivedAt: 5 };
const LEVELS = [BASE, WHOLE, DIST, OLD];
const MILO = { id: productIdFor(1), name: "Milo", unit: "piece", defaultPricePesewas: 1_200 };
const RICE = { id: productIdFor(2), name: "Rice", unit: "kg", defaultPricePesewas: 800 };
const SALT = { id: productIdFor(3), name: "Salt", unit: "kg", defaultPricePesewas: 600 };
const price = (product, level, pricePesewas) => ({ id: `${product.id}-${level.id}`, productId: product.id, priceLevelId: level.id, pricePesewas, deletedAt: null });
const BOOK = {
  levels: LEVELS,
  itemPrices: [price(MILO, WHOLE, 1_000), price(MILO, DIST, 900), price(RICE, WHOLE, 700), price(SALT, WHOLE, 100)],
  products: new Map([MILO, RICE, SALT].map((product) => [product.id, product]))
};

const line = (product, levelId, quantityMilli = 1_000) => normalizeSaleItems([{
  productId: product.id, name: product.name, quantityMilli, unit: product.unit, ...linePricing(product, levelId, BOOK)
}])[0];
const told = (lines) => lines.map((entry) => [entry.unitPricePesewas, entry.priceLevelId, entry.priceSource]);

beforeEach(() => resetSaleDraft());

test("a line's level: the sale's while it follows, its own while that one is in use", () => {
  const own = { [MILO.id]: DIST.id, [RICE.id]: OLD.id, [SALT.id]: null };
  assert.equal(lineLevelId(productIdFor(9), WHOLE.id, LEVELS, own), WHOLE.id, "no entry: follows");
  assert.equal(lineLevelId(null, WHOLE.id, LEVELS, own), WHOLE.id, "the Other amount line follows");
  assert.equal(lineLevelId(MILO.id, WHOLE.id, LEVELS, own), DIST.id);
  assert.equal(lineLevelId(RICE.id, WHOLE.id, LEVELS, own), WHOLE.id, "an archived own level: the line follows");
  assert.equal(lineLevelId(SALT.id, WHOLE.id, LEVELS, own), BASE.id, "null is the base level as its own");
});

test("a change of the sale's level moves only the lines that follow it", () => {
  const cart = [line(MILO, DIST.id), line(RICE, null)];
  const own = { [MILO.id]: DIST.id };
  const whole = repriceLines(cart, WHOLE.id, BOOK, own);
  assert.deepEqual(told(whole), [[900, DIST.id, "level"], [700, WHOLE.id, "level"]]);
  assert.equal(totalSaleItemsPesewas(whole), 1_600);
  assert.equal(repriceLines(whole, WHOLE.id, BOOK, own), whole, "nothing more to move: the same list");
  assert.deepEqual(told(repriceLines(whole, null, BOOK, own)), [[900, DIST.id, "level"], [800, BASE.id, "level"]]);
  assert.deepEqual(told(repriceLines(whole, DIST.id, BOOK, own)), [[900, DIST.id, "level"], [800, DIST.id, "fallback"]]);
});

test("an entry set prices the line at it; the entry taken away, the line follows again", () => {
  const cart = [line(MILO, null)];
  const own = repriceLines(cart, null, BOOK, { [MILO.id]: WHOLE.id });
  assert.deepEqual(told(own), [[1_000, WHOLE.id, "level"]]);
  assert.deepEqual(told(repriceLines(own, null, BOOK, {})), [[1_200, BASE.id, "level"]]);
});

test("one price function, and the too-small and total-too-large rules stay per line", () => {
  const little = line(SALT, null, 1);
  assert.equal(priceLineAt(little, WHOLE.id, BOOK), null, "100 pesewas a kg for a gram rounds to nothing");
  assert.deepEqual(told(repriceLines([little, line(MILO, null)], WHOLE.id, BOOK)), [[600, BASE.id, "level"], [1_000, WHOLE.id, "level"]]);
  assert.equal(priceLineAt(line(RICE, null), DIST.id, BOOK).priceSource, "fallback");
  assert.equal(priceLineAt({ ...little, productId: productIdFor(9) }, WHOLE.id, BOOK), null, "an item this phone does not hold");

  const huge = Math.floor(Number.MAX_SAFE_INTEGER / 1_000);
  const dear = { ...BOOK, itemPrices: [price(MILO, WHOLE, huge), price(RICE, WHOLE, huge)] };
  const cart = [line(MILO, null, 900_000), line(RICE, null, 900_000)];
  assert.equal(repriceLines(cart, WHOLE.id, dear), cart, "too large to add up: nothing moves");
});

test("the own levels a person may not stay at: not the base, not an allowed one, not one no longer in use", () => {
  const own = { a: DIST.id, b: WHOLE.id, c: null, d: BASE.id, e: OLD.id };
  const buyer = (...ids) => ({ allowedPriceLevelIds: ids });
  assert.deepEqual(ownLinesOutside(own, buyer(WHOLE.id), LEVELS), ["a"]);
  assert.deepEqual(ownLinesOutside(own, buyer(), LEVELS), ["a", "b"]);
  assert.deepEqual(ownLinesOutside(own, buyer(WHOLE.id, DIST.id), LEVELS), []);
  assert.deepEqual([null, BASE.id, WHOLE.id, DIST.id, OLD.id].map((id) => mayBuyAt(buyer(WHOLE.id), id, LEVELS)), [true, true, true, false, true]);
});

test("the draft keeps own levels with the sale: set, follow again, and gone with the customer for a sale back at the base", () => {
  patchSaleDraft("saleCustomer", { customerId: "c", priceLevelId: WHOLE.id });
  setLineLevels([MILO.id, RICE.id], DIST.id);
  setLineLevels([SALT.id], null);
  assert.deepEqual(saleLineLevelsOf(), { [MILO.id]: DIST.id, [RICE.id]: DIST.id, [SALT.id]: null });
  setLineLevels([RICE.id], undefined);
  assert.deepEqual(saleLineLevelsOf(), { [MILO.id]: DIST.id, [SALT.id]: null });

  removeSaleCustomer();
  assert.deepEqual(saleLineLevelsOf(), { [MILO.id]: DIST.id, [SALT.id]: null }, "removing keeps the levels");
  removeSaleCustomer({ toBase: true });
  assert.deepEqual(saleLineLevelsOf(), {});
  assert.equal("saleLineLevels" in getSaleDraft(), false);
});
