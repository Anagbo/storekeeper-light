import { createId } from "../../src/lib/ids.js";

// Data model 1B builders: valid records in the v15 shape, so a test names only what it is about.
// The id is a fresh UUID v7 each time; pass { id } to keep one across a test.

// A fixed item id for test number n (1 → 00000000-0000-7000-8000-000000000001): UUID v7 in shape,
// the same in every run, and in order (productIdFor(1) sorts before productIdFor(2)). For tests that
// link a sale line to an item, or need two items in a known order.
export function productIdFor(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`productIdFor needs a whole number, got ${n}`);
  return `00000000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

// An item: string id, whole-pesewas price (0 = no price yet, shows Set price), sold now.
export function product(overrides = {}) {
  const now = Date.now();
  return {
    id: createId(),
    name: "Bread",
    defaultPricePesewas: 0,
    active: true,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}
