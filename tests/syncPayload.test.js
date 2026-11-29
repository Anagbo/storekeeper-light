import assert from "node:assert/strict";
import { test } from "node:test";
import { createIdempotencyKey, createSyncPayload } from "../src/lib/syncPayload.js";
import { product, productIdFor } from "./helpers/builders.js";

test("sync payload preserves records while making batch order deterministic", () => {
  const a = product({ id: productIdFor(1), name: "A" });
  const b = product({ id: productIdFor(2), name: "B" });
  const first = createSyncPayload({
    products: [b, a],
    transactions: [],
    debts: []
  });
  const second = createSyncPayload({
    products: [a, b],
    transactions: [],
    debts: []
  });

  assert.deepEqual(first.body.records.products, [a, b]);
  assert.equal(first.serializedBody, second.serializedBody);
});

test("identical sync snapshots receive the same idempotency key", async () => {
  const records = {
    products: [],
    transactions: [{ id: "sale-1", updatedAt: 10, syncStatus: "pending" }],
    debts: []
  };
  const first = createSyncPayload(records);
  const second = createSyncPayload(records);

  assert.equal(
    await createIdempotencyKey(first.serializedBody),
    await createIdempotencyKey(second.serializedBody)
  );
});

test("a changed record receives a different idempotency key", async () => {
  const first = createSyncPayload({
    products: [],
    transactions: [{ id: "sale-1", updatedAt: 10 }],
    debts: []
  });
  const second = createSyncPayload({
    products: [],
    transactions: [{ id: "sale-1", updatedAt: 11 }],
    debts: []
  });

  assert.notEqual(
    await createIdempotencyKey(first.serializedBody),
    await createIdempotencyKey(second.serializedBody)
  );
});
