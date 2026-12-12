import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { rememberedSaleSellers } from "../src/db/saleSellers.js";
import { pushOnce, resetServerAwake } from "../src/sync/push.js";
import { pullOnce } from "../src/sync/pull.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// Wiring 24 SELLER TAG ON EVERY PHONE (12 Dec 2026): the remembered sellers (src/db/saleSellers.js) are
// filled when a sale is pulled, in the pull page's own transaction, so "more than one seller" never
// scans the sales history.

const SHOP = "0193a8c0-0000-7000-8000-0000000000c3";
const NAMES = ["sellers-device-a", "sellers-device-b"];
let devices = [];

async function on(database, work) {
  setCurrentShopDatabase(database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

const turns = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

beforeEach(async () => {
  for (const name of NAMES) await Dexie.delete(name);
  devices = NAMES.map((name, index) => {
    const database = createShopDatabase(SHOP, { name });
    database.deviceId = `device-${index}`;
    return database;
  });
  for (const database of devices) await database.open();
  resetServerAwake();
});
afterEach(() => devices.forEach((database) => database.close()));

test("a sale pulled from another phone adds its seller", async () => {
  const [a, b] = devices;
  const server = createFakeServer({ shops: [SHOP] });
  const sale = await on(b, () => recordCashSale({ amountPesewas: 900 }));
  await turns();
  assert.equal((await pushOnce(SHOP, { send: server.send, database: b })).error, undefined);
  assert.deepEqual([...await rememberedSaleSellers(a)], [], "nothing known on A yet");
  assert.equal((await pullOnce(SHOP, { fetchPage: server.fetchPage, database: a })).error, undefined);
  const stored = await a.transactions.get(sale.id);
  assert.ok(stored, "the sale arrived");
  assert.deepEqual([...await rememberedSaleSellers(a)], [stored.soldBy || stored.actorId]);
});
