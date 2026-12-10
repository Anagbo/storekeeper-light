import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createShopDatabase } from "../src/db/db.js";
import { buildBatch } from "../src/sync/push.js";

const shopId = "scale";
const db = createShopDatabase(shopId);
afterEach(async () => { db.close(); await Dexie.delete(db.name); });

// Each synthetic sale has three synced records. Keep setup memory bounded as on the phone.
const idOf = i => String(i).padStart(6, "0");
async function seedRows(size) {
  for (let start = 0; start < size; start += 500) {
    const records = Array.from({ length: Math.min(size - start, 500) }, (_, n) => ({
      id: idOf(start + n), shopId, deviceId: "phone", actorId: "seller", createdAt: 1,
      customerName: "Ama", channel: "sms", saleId: Math.floor((start + n) / 3)
    }));
    await db.reminders.bulkAdd(records);
    await db.outbox.bulkAdd(records.map(({ id }) => ({
      recordId: id, opId: id, table: "reminders", kind: "event", createdAt: 1, resend: true
    })));
  }
}

test("buildBatch reads 400 of 60,000 outbox rows and sends the first 200 in opId order", async t => {
  await seedRows(60_000);
  const original = db.outbox.orderBy.bind(db.outbox);
  let reads = 0;
  t.mock.method(db.outbox, "orderBy", index => {
    const query = original(index);
    const toArray = query.toArray.bind(query);
    query.toArray = async () => {
      const rows = await toArray();
      reads += rows.length;
      return rows;
    };
    return query;
  });
  const batch = await buildBatch(db, shopId, "phone");
  assert.equal(reads, 400);
  assert.deepEqual(batch.events.map(row => row.id), Array.from({ length: 200 }, (_, i) => idOf(i)));
  assert.equal(batch.restore, true);
});
