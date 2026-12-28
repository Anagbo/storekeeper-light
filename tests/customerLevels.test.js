import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { saveCustomerContact } from "../src/db/customerContact.js";
import { upsertCustomer } from "../src/db/customers.js";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { customerLevelChanges, customerLevels } from "../src/lib/customerLevels.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// A customer's price levels (price levels design, section 13): the one function that reads them, what a save of
// the customer form writes, and allowedPriceLevelIds in the database and in sync.

const fixture = JSON.parse(readFileSync(new URL("./fixtures/contract/things/customer.json", import.meta.url), "utf8"));
const SHOP = fixture.shopId;

const level = (id, sort, more = {}) => ({ id, name: id, isBase: false, sort, archivedAt: null, ...more });
const BASE = level("base", 0, { isBase: true, name: null });
const WHOLE = level("whole", 1);
const DIST = level("dist", 2);
const OLD = level("old", 3, { archivedAt: 5 });
const LEVELS = [DIST, OLD, BASE, WHOLE];

const read = (customer, levels = LEVELS) => customerLevels(customer, levels);
const save = (customer, ticked, start, levels = LEVELS) => customerLevelChanges(customer, levels, { ticked, start });

test("no list: the base level and priceLevelId, and sales start at priceLevelId", () => {
  assert.deepEqual(read({}), { allowed: ["base"], start: "base" });
  assert.deepEqual(read(undefined), { allowed: ["base"], start: "base" });
  assert.deepEqual(read({ priceLevelId: null, allowedPriceLevelIds: null }), { allowed: ["base"], start: "base" });
  assert.deepEqual(read({ priceLevelId: "whole" }), { allowed: ["base", "whole"], start: "whole" });
});

test("the list: every level in use that it names, in order, besides the base", () => {
  assert.deepEqual(read({ priceLevelId: "dist", allowedPriceLevelIds: ["dist", "whole"] }), { allowed: ["base", "whole", "dist"], start: "dist" });
  assert.deepEqual(read({ priceLevelId: "base", allowedPriceLevelIds: ["base", "whole"] }), { allowed: ["base", "whole"], start: "base" });
});

test("an archived start counts as the base level; an archived or unknown id in the list is ignored", () => {
  assert.deepEqual(read({ priceLevelId: "old" }), { allowed: ["base"], start: "base" });
  assert.deepEqual(read({ priceLevelId: "old", allowedPriceLevelIds: ["whole"] }), { allowed: ["base", "whole"], start: "base" });
  assert.deepEqual(read({ priceLevelId: "whole", allowedPriceLevelIds: ["old", "not-pulled", "whole"] }), { allowed: ["base", "whole"], start: "whole" });
  assert.deepEqual(read({ priceLevelId: "not-pulled" }), { allowed: ["base"], start: "base" });
});

test("a start that is not in the list (two phones changed one each) is still allowed", () => {
  assert.deepEqual(read({ priceLevelId: "whole", allowedPriceLevelIds: ["dist"] }), { allowed: ["base", "whole", "dist"], start: "whole" });
});

test("a phone with no record of the base level: it is null", () => {
  assert.deepEqual(read({ priceLevelId: "whole" }, [WHOLE]), { allowed: [null, "whole"], start: "whole" });
});

test("a save: none ticked, one, two and three", () => {
  const saved = { priceLevelId: "whole", allowedPriceLevelIds: ["whole"] };
  assert.deepEqual(save(saved, [], "whole"), { priceLevelId: "base", allowedPriceLevelIds: [] });
  assert.deepEqual(save(saved, ["dist"], "whole"), { priceLevelId: "dist", allowedPriceLevelIds: ["dist"] }, "one ticked is the start");
  assert.deepEqual(save(saved, ["dist", "whole"], "dist"), { priceLevelId: "dist", allowedPriceLevelIds: ["whole", "dist"] });
  assert.deepEqual(save(saved, ["dist", "whole"], "base"), { priceLevelId: "whole", allowedPriceLevelIds: ["whole", "dist"] },
    "a start that is not ticked: the first in order");
  const extra = level("extra", 4);
  assert.deepEqual(save(saved, ["extra", "dist", "whole"], "extra", [...LEVELS, extra]),
    { priceLevelId: "extra", allowedPriceLevelIds: ["whole", "dist", "extra"] });
  assert.deepEqual(save(undefined, [], "base"), { priceLevelId: "base", allowedPriceLevelIds: [] }, "a new person gets both");
});

test("a save that says what is saved already writes nothing", () => {
  assert.equal(save({}, [], "base"), null);
  assert.equal(save({ priceLevelId: "whole" }, ["whole"], "whole"), null, "no list stays no list");
  assert.equal(save({ priceLevelId: "old" }, [], "base"), null, "an archived start is not written over");
  assert.equal(save({ priceLevelId: "dist", allowedPriceLevelIds: ["whole", "dist", "old"] }, ["whole", "dist"], "dist"), null);
});

test("a save keeps an archived or unknown id the stored list has", () => {
  const saved = { priceLevelId: "whole", allowedPriceLevelIds: ["old", "not-pulled", "whole"] };
  assert.deepEqual(save(saved, ["dist"], "dist"), { priceLevelId: "dist", allowedPriceLevelIds: ["dist", "old", "not-pulled"] });
  assert.deepEqual(save(saved, [], "whole"), { priceLevelId: "base", allowedPriceLevelIds: ["old", "not-pulled"] });
});

// --- Database and sync ---

let database;

beforeEach(async () => {
  database = createShopDatabase(SHOP);
  await Dexie.delete(database.name);
  database.deviceId = "device-a";
  await database.open();
  setCurrentShopDatabase(database);
  resetServerAwake();
});
afterEach(() => {
  setCurrentShopDatabase(null);
  database.close();
});

const WHOLE_ID = "0193a8c0-0000-7000-8000-000000000801";
const DIST_ID = "0193a8c0-0000-7000-8000-000000000802";

async function pushed() {
  const things = [];
  await pushOnce(SHOP, {
    database,
    send: async (body) => {
      things.push(...body.things);
      return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [] };
    }
  });
  return things.filter((thing) => thing.kind === "customer");
}

test("a new person is saved with the list only when one is given", async () => {
  const plain = await upsertCustomer({ name: "Kofi" });
  assert.equal("allowedPriceLevelIds" in (await database.customers.get(plain.id)), false);
  const both = await upsertCustomer({ name: "Ama", priceLevelId: WHOLE_ID, allowedPriceLevelIds: [WHOLE_ID, DIST_ID] });
  assert.deepEqual((await database.customers.get(both.id)).allowedPriceLevelIds, [WHOLE_ID, DIST_ID]);
});

test("a credit sale to a new person saves both fields on them", async () => {
  await recordCreditSale({ name: "Ama", amountPesewas: 500, customerPriceLevelId: WHOLE_ID, customerAllowedPriceLevelIds: [WHOLE_ID] });
  const [customer] = await database.customers.toArray();
  assert.equal(customer.priceLevelId, WHOLE_ID);
  assert.deepEqual(customer.allowedPriceLevelIds, [WHOLE_ID]);
});

test("Edit contact writes both fields in one change and sends them; without levels, neither", async () => {
  const made = await upsertCustomer({ name: "Ama" });
  await pushed();

  await saveCustomerContact({ customerId: made.id, name: "Ama", phone: "0241234567" });
  const [phoneOnly] = await pushed();
  assert.equal("allowedPriceLevelIds" in phoneOnly.changes || "priceLevelId" in phoneOnly.changes, false);
  assert.equal("allowedPriceLevelIds" in (await database.customers.get(made.id)), false);

  await saveCustomerContact({ customerId: made.id, name: "Ama", priceLevelId: DIST_ID, allowedPriceLevelIds: [WHOLE_ID, DIST_ID] });
  const sent = await pushed();
  assert.equal(sent.length, 1, "one change");
  assert.equal(sent[0].changes.priceLevelId, DIST_ID);
  assert.deepEqual(sent[0].changes.allowedPriceLevelIds, [WHOLE_ID, DIST_ID]);
});

test("pull: the list arrives as the contract sends it, and a customer without it stays without it", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  const without = { ...structuredClone(fixture), id: "0193a8c0-0000-7000-8000-000000000302", changes: { name: "Kofi", createdAt: fixture.at, deletedAt: null } };
  assert.deepEqual(server.push({ shopId: SHOP, events: [], things: [structuredClone(fixture), without] }).rejected, []);
  const result = await pullOnce(SHOP, { database, fetchPage: async (query) => server.fetchPage(query) });
  assert.equal(result.error, undefined);

  assert.deepEqual((await database.customers.get(fixture.id)).allowedPriceLevelIds, fixture.changes.allowedPriceLevelIds);
  assert.equal("allowedPriceLevelIds" in (await database.customers.get(without.id)), false);
});
