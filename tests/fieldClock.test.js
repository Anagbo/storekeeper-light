import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { addThing, putThing, updateThing, writeCache } from "../src/db/envelope.js";
import { buildBackup } from "../src/utils/backup.js";

// Client sync 1, step 3: a thing keeps a clock per merged field ({ t, d }: epoch ms and device) that
// moves only when that field really changes. Caches and local-only fields have none.

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

async function newCustomer() {
  return addThing(db.customers, { name: "Ama", phone: "", nameLower: "ama", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1000 });
}

test("field clock: a new thing has a clock for each merged field at its creation time", async () => {
  const { deviceId } = await getMeta();
  const id = await newCustomer();
  const { fieldClock } = await db.customers.get(id);
  assert.deepEqual(Object.keys(fieldClock).sort(), ["createdAt", "deletedAt", "name", "phone"]);
  for (const entry of Object.values(fieldClock)) assert.deepEqual(entry, { t: 1000, d: deviceId });
});

test("field clock: two edits to different fields each move only their own field", async () => {
  const { deviceId } = await getMeta();
  const id = await newCustomer();
  await updateThing(db.customers, id, { name: "Ama Mensah", updatedAt: 2000 });
  await updateThing(db.customers, id, { phone: "0241234567", updatedAt: 3000 });
  const { fieldClock } = await db.customers.get(id);
  assert.deepEqual(fieldClock.name, { t: 2000, d: deviceId });
  assert.deepEqual(fieldClock.phone, { t: 3000, d: deviceId });
  assert.deepEqual(fieldClock.createdAt, { t: 1000, d: deviceId });
});

test("field clock: the same field edited twice keeps the later time", async () => {
  const id = await newCustomer();
  await updateThing(db.customers, id, { name: "Ama M.", updatedAt: 2000 });
  await updateThing(db.customers, id, { name: "Ama Mensah", updatedAt: 3000 });
  const stored = await db.customers.get(id);
  assert.equal(stored.name, "Ama Mensah");
  assert.equal(stored.fieldClock.name.t, 3000);
});

test("field clock: writing the same value again, a local-only field or a cache does not move a clock", async () => {
  const id = await newCustomer();
  const before = (await db.customers.get(id)).fieldClock;
  await updateThing(db.customers, id, { name: "Ama", phone: "", updatedAt: 2000 });
  await updateThing(db.customers, id, { ghanaCardNumber: "GHA-1", nameLower: "ama", updatedAt: 3000 });
  await writeCache(db.customers, id, { totalDebtPesewas: 500 });
  const stored = await db.customers.get(id);
  assert.deepEqual(stored.fieldClock, before);
  assert.equal("totalDebtPesewas" in stored.fieldClock, false);
  assert.throws(() => writeCache(db.customers, id, { fieldClock: {} }), /cannot change fieldClock/);
});

test("field clock: a whole record written back (putThing) moves only the fields that differ", async () => {
  const id = await newCustomer();
  const saved = await db.customers.get(id);
  await putThing(db.customers, { ...saved, phone: "0201234567", updatedAt: 5000 });
  const { fieldClock } = await db.customers.get(id);
  assert.equal(fieldClock.phone.t, 5000);
  assert.equal(fieldClock.name.t, 1000);
});

test("field clock: a tombstone is a clocked change of deletedAt", async () => {
  const id = await newCustomer();
  await updateThing(db.customers, id, { deletedAt: 4000, updatedAt: 4000 });
  assert.equal((await db.customers.get(id)).fieldClock.deletedAt.t, 4000);
});

test("field clock: the backup carries each thing's clock", async () => {
  const id = await newCustomer();
  await updateThing(db.customers, id, { name: "Ama Mensah", updatedAt: 2000 });
  const backup = await buildBackup(new Date(5000));
  const [customer] = backup.data.customers;
  assert.deepEqual(customer.fieldClock, (await db.customers.get(id)).fieldClock);
  assert.equal(customer.fieldClock.name.t, 2000);
});
