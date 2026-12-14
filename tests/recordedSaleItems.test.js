import assert from "node:assert/strict";
import { test } from "node:test";
import { productIdFor, saleLine } from "./helpers/builders.js";
import { loadJsx } from "./helpers/renderJsx.js";

const { recordedSaleItems } = await loadJsx("src/pos/useItemsSaleSave.js");

// one_path_select_first 5 and 9 (ITEM 27, architect 14 Dec 2026): a sale with no real item (the typed
// amount alone, shown as the Other amount line on 55 and D9) is recorded exactly as the keypad sale always
// was: NO lines. A cart with a real item is recorded as it is, its Other amount line included.

const OTHER = saleLine({ productId: null, name: "Other amount", unitPricePesewas: 500 });
const RICE = saleLine({ productId: productIdFor(1), name: "Rice", quantity: 2, unitPricePesewas: 400 });

test("recordedSaleItems: the Other amount line alone records no lines", () => {
  assert.deepEqual(recordedSaleItems([OTHER]), []);
  assert.deepEqual(recordedSaleItems([]), []);
  assert.deepEqual(recordedSaleItems(), []);
});

test("recordedSaleItems: a cart with a real item is kept as it is, Other amount line included", () => {
  assert.deepEqual(recordedSaleItems([OTHER, RICE]), [OTHER, RICE]);
  assert.deepEqual(recordedSaleItems([RICE]), [RICE]);
});
