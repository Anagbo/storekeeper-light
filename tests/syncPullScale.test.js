import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createShopDatabase } from "../src/db/db.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { readSyncState } from "../src/sync/push.js";

test("120,000 reminders resume from the committed cursor on the next trigger", async () => {
  const shopId = "large-pull";
  const db = createShopDatabase(shopId);
  const size = 120_000;
  const cursors = [];
  const fetchPage = async ({ since, limit }) => {
    cursors.push(since);
    const cursor = Math.min(since + limit, size);
    const events = Array.from({ length: cursor - since }, (_, n) => ({
      id: String(since + n + 1), type: "reminder", shopId, payload: {}, createdAt: 1
    }));
    return { cursor, events, things: [], serverEpoch: "epoch", latestSeq: size, hasMore: cursor < size };
  };
  const engine = createSyncEngine({ shopId, database: db, transport: { fetchPage },
    isOnline: () => true, isSignedIn: () => true, isParked: () => false, isHeld: () => false, prepare: async () => {} });
  try {
    assert.deepEqual(await engine.run("start"), { ok: true });
    assert.equal(cursors.length, 200);
    assert.equal((await readSyncState(db)).cursor, 100_000);
    db.close();
    await db.open();
    assert.deepEqual(await engine.run("online"), { ok: true });
    assert.equal(cursors[200], 100_000);
    assert.equal(await db.reminders.count(), size);
    assert.equal((await readSyncState(db)).cursor, size);
    assert.deepEqual(await engine.run("online"), { ok: true });
    assert.equal(cursors.length, 240);
  } finally {
    engine.stop();
    await db.delete();
  }
});
