import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createShopDatabase } from "../src/db/db.js";
import { buildBatch } from "../src/sync/push.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { createFakeServer } from "./helpers/fakeServer.js";

const shopId = "scale";
const db = createShopDatabase(shopId);
afterEach(async () => { db.close(); await Dexie.delete(db.name); });

// Each synthetic sale has three synced records. Keep setup memory bounded as on the phone.
const idOf = i => String(i).padStart(6, "0");
async function seedRows(size) {
  await db.open();
  const tables = ["transactions", "payments", "reminders"];
  for (let start = 0; start < size; start += 500) {
    const records = Array.from({ length: Math.min(size - start, 500) }, (_, n) => ({
      id: idOf(start + n), shopId, deviceId: "phone", actorId: "seller", createdAt: 1_790_000_000_000,
      customerName: "Ama", channel: "sms", saleId: Math.floor((start + n) / 3)
    }));
    for (const [index, table] of tables.entries()) {
      await db.table(table).bulkAdd(records.filter((_, n) => (start + n) % 3 === index));
    }
    await db.outbox.bulkAdd(records.map(({ id }, n) => ({
      recordId: id, opId: id, table: tables[(start + n) % 3], kind: "event", createdAt: 1, resend: true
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

for (const drop of [false, true]) {
  test(`20,000 synthetic sales with three synced rows each, connection drop=${drop}`, async t => {
    await seedRows(60_000);
    const server = createFakeServer({ shops: [shopId], now: () => 1_800_000_000_000 });
    const transport = {
      fetchPage: server.fetchPage,
      async send(body) {
        const reply = await server.send(body);
        if (drop && server.metrics.pushes === 150) throw new Error("connection lost after acknowledgement");
        return reply;
      }
    };
    const openEngine = () => createSyncEngine({ shopId, database: db, transport, prepare: async () => {},
      isHeld: () => false, isParked: () => false, isSignedIn: () => true, isOnline: () => true });
    let engine = openEngine();
    const start = performance.now();
    try {
      let result = await engine.run("start");
      if (drop) {
        assert.match(result.error?.message, /connection lost/);
        engine.stop();
        db.close();
        await db.open();
        engine = openEngine();
        result = await engine.run("start");
      }
      assert.deepEqual(result, { ok: true });
      assert.equal(await db.outbox.count(), 0);
      assert.equal(server.eventCount(), 60_000);
      for (let i = 0; i < 60_000; i++) assert.ok(server.event(idOf(i)));
      const seconds = (performance.now() - start) / 1000;
      const mib = process.resourceUsage().maxRSS / 1024;
      t.diagnostic(`${server.metrics.pushes} pushes, ${seconds.toFixed(1)} seconds, process peak RSS ${mib.toFixed(1)} MiB`);
      assert.ok(seconds < 180 && mib < 1024, "desktop fake-server budget: 180 s and 1 GiB");
    } finally { engine.stop(); }
  });
}
