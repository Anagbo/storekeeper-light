import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db, SCHEMA_V15, SCHEMA_V16, SCHEMA_V17, SCHEMA_V18 } from "../src/db/db.js";
import { forgetMetaCache, getMeta, META_KEY } from "../src/db/meta.js";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function reset() {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
}

// Another tab: its own connection to the same database, with the same schema as db.js.
function secondTab() {
  const other = new Dexie(db.name);
  other.version(14.5).stores(Object.fromEntries(Object.keys(SCHEMA_V15).map((name) => [name, null])));
  other.version(15).stores(SCHEMA_V15);
  other.version(16).stores(SCHEMA_V16);
  other.version(17).stores(SCHEMA_V17);
  other.version(18).stores(SCHEMA_V18);
  return other;
}

beforeEach(reset);
after(() => db.close());

test("getMeta makes the one meta record at first use, with UUID v7 ids and the schema version", async () => {
  const meta = await getMeta();
  for (const field of ["deviceId", "installId", "localOwnerActorId", "shopId"]) {
    assert.match(meta[field], UUID_V7, field);
  }
  assert.equal(meta.schemaVersion, 18);
  assert.equal(meta.key, META_KEY);
  assert.equal(await db.meta.count(), 1);
  assert.deepEqual(await db.meta.get(META_KEY), meta);
});

test("the record is made once and never changed: a reload reads the same record", async () => {
  const first = await getMeta();
  db.close();
  await db.open();
  const reloaded = await getMeta();
  assert.deepEqual(reloaded, first);
  forgetMetaCache();
  assert.deepEqual(await getMeta(), first);
  assert.equal(await db.meta.count(), 1);
});

test("the record is cached after the first read", async () => {
  const first = await getMeta();
  assert.equal(await getMeta(), first);
});

test("concurrent getMeta calls (two screens and a second tab at the same moment) make one record", async () => {
  const other = secondTab();
  try {
    forgetMetaCache();
    const results = await Promise.all([getMeta(), getMeta(other), getMeta(), getMeta(other)]);
    assert.equal(await db.meta.count(), 1);
    for (const meta of results) assert.deepEqual(meta, results[0]);
  } finally {
    other.close();
  }
});

test("getMeta works inside another save's transaction that does not include meta", async () => {
  const meta = await db.transaction("rw", db.transactions, async () => {
    const inside = await getMeta();
    await db.transactions.add({ id: "t-1", shopId: inside.shopId });
    return inside;
  });
  assert.equal((await db.transactions.get("t-1")).shopId, meta.shopId);
  assert.equal(await db.meta.count(), 1);
});
