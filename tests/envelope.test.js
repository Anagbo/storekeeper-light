import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { stampEvent, stampThing, touchThing } from "../src/db/envelope.js";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

test("stampEvent fills id, shopId, deviceId, actorId, createdAt and v when missing", async () => {
  const meta = await getMeta();
  const record = await stampEvent({ type: "sale", amountPesewas: 1500 }, db, 1234);
  assert.match(record.id, UUID_V7);
  assert.deepEqual({ ...record, id: "x" }, {
    id: "x", type: "sale", amountPesewas: 1500,
    shopId: meta.shopId, deviceId: meta.deviceId, actorId: meta.localOwnerActorId, createdAt: 1234, v: 1
  });
  assert.equal("updatedAt" in record, false);
  assert.equal("deletedAt" in record, false);
});

test("stampThing fills the envelope with updatedAt and deletedAt null, and no actorId", async () => {
  const meta = await getMeta();
  const record = await stampThing({ name: "Bread", createdAt: 500 }, db, 900);
  assert.match(record.id, UUID_V7);
  assert.equal(record.shopId, meta.shopId);
  assert.equal(record.deviceId, meta.deviceId);
  assert.equal(record.createdAt, 500);
  assert.equal(record.updatedAt, 500);
  assert.equal(record.deletedAt, null);
  assert.equal(record.v, 1);
  assert.equal("actorId" in record, false);
});

test("a value already there is never overwritten", async () => {
  const given = { id: "given-id", shopId: "shop-x", deviceId: "device-x", actorId: "actor-x", createdAt: 7, v: 3, updatedAt: 8, deletedAt: 9 };
  assert.deepEqual(await stampEvent({ ...given }, db, 1000), given);
  assert.deepEqual(await stampThing({ ...given }, db, 1000), given);
});

test("touchThing sets updatedAt only, and keeps an updatedAt the caller already set", () => {
  assert.deepEqual(touchThing({ name: "Rice" }, 50), { name: "Rice", updatedAt: 50 });
  assert.deepEqual(touchThing({ name: "Rice", updatedAt: 40 }, 50), { name: "Rice", updatedAt: 40 });
});
