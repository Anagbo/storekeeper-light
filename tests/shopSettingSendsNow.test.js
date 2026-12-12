import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { setPreference } from "../src/db/preferences.js";
import { recordCashSale } from "../src/db/sales.js";
import { updateShopFields } from "../src/db/shops.js";
import { startShopSync, stopShopSync } from "../src/sync/engine.js";
import { resetServerAwake } from "../src/sync/push.js";
import { PUSH_MAX_WAIT_MS, SHOP_SETTING_SEND_MS } from "../src/sync/syncPolicy.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// rules_global.sync_status, last sentence (phone test 1, 12 Dec 2026): the owner switched “Salespersons
// must add items” off and the salesperson's phone only heard after the 15-minute send window. A change
// to the SHOP record is now sent at once (no new timer), quick changes share one send, a setting kept
// only on this phone and an ordinary record still wait for the window.

const SHOP = "0193a8c0-0000-7000-8000-0000000000b7";
let database;

function manualTimers() {
  let next = 0;
  let time = Date.now();
  const pending = new Map();
  const add = (kind) => (fn, ms) => {
    next += 1;
    pending.set(next, { kind, fn, ms, due: time + ms });
    return next;
  };
  return {
    setTimeout: add("timeout"),
    setInterval: add("interval"),
    clearTimeout: (id) => pending.delete(id),
    clearInterval: (id) => pending.delete(id),
    now: () => time,
    async advance(ms, engine) {
      const end = time + ms;
      while (pending.size) {
        const [id, timer] = [...pending].sort((a, b) => a[1].due - b[1].due)[0];
        if (timer.due > end) break;
        time = timer.due;
        if (timer.kind === "interval") timer.due += timer.ms;
        else pending.delete(id);
        timer.fn();
        await engine.idle();
      }
      time = end;
    }
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(async () => {
  await Dexie.delete("shop-setting-now");
  database = createShopDatabase(SHOP, { name: "shop-setting-now" });
  database.deviceId = "device-owner";
  await database.open();
  setCurrentShopDatabase(database);
  resetServerAwake();
});
afterEach(() => {
  stopShopSync();
  setCurrentShopDatabase(null);
  database.close();
});

async function open(t, options = {}) {
  const timers = manualTimers();
  t.mock.method(Date, "now", timers.now);
  const server = createFakeServer({ shops: [SHOP] });
  const page = new EventTarget();
  page.visibilityState = "visible";
  const engine = startShopSync(SHOP, { database, timers, target: new EventTarget(), page, transport: { send: server.send, fetchPage: server.fetchPage }, prepare: async () => {}, isSignedIn: () => true, ...options });
  await engine.idle();
  const idle = async () => { for (let i = 0; i < 3; i += 1) { await settle(); await engine.idle(); } };
  return { server, engine, timers, idle };
}

test("the owner changes a shop setting: one push at once (after the one-second pause)", async (t) => {
  const { server, engine, timers, idle } = await open(t);
  assert.equal(SHOP_SETTING_SEND_MS, 1_000);
  assert.equal(server.metrics.pushes, 0);
  await updateShopFields({ requireItems: true }, { database });
  await idle();
  await timers.advance(SHOP_SETTING_SEND_MS, engine);
  await idle();
  assert.equal(server.metrics.pushes, 1);
  assert.equal(await database.outbox.count(), 0, "nothing left waiting");
});

test("five quick flips of the switch: one push", async (t) => {
  const { server, engine, timers, idle } = await open(t);
  for (let i = 0; i < 5; i += 1) {
    await updateShopFields({ requireItems: i % 2 === 0 }, { database });
    await idle();
    await timers.advance(200, engine);
  }
  assert.equal(server.metrics.pushes, 0, "still flipping");
  await timers.advance(SHOP_SETTING_SEND_MS, engine);
  await idle();
  assert.equal(server.metrics.pushes, 1);
  assert.equal(await database.outbox.count(), 0);
});

test("a setting kept only on this phone sends nothing and queues nothing", async (t) => {
  const { server, engine, timers, idle } = await open(t);
  await setPreference("hideAmounts", true);
  await idle();
  await timers.advance(SHOP_SETTING_SEND_MS, engine);
  assert.equal(server.metrics.pushes, 0);
  assert.equal(await database.outbox.count(), 0);
});

test("an ordinary record (a sale) still waits for the 15-minute window", async (t) => {
  const { server, engine, timers, idle } = await open(t);
  await recordCashSale({ amountPesewas: 1200 });
  await idle();
  await timers.advance(SHOP_SETTING_SEND_MS, engine);
  assert.equal(server.metrics.pushes, 0, "a sale is not sent at once");
  await timers.advance(PUSH_MAX_WAIT_MS - SHOP_SETTING_SEND_MS - 1, engine);
  assert.equal(server.metrics.pushes, 0);
  await timers.advance(1, engine);
  assert.equal(server.metrics.pushes, 1);
});

test("offline: the setting stays waiting and nothing blocks", async (t) => {
  const { server, engine, timers, idle } = await open(t, { isOnline: () => false });
  await updateShopFields({ requireItems: true }, { database });
  await idle();
  await timers.advance(SHOP_SETTING_SEND_MS, engine);
  await idle();
  assert.equal(server.metrics.pushes, 0);
  assert.ok((await database.outbox.where("table").equals("shop").count()) > 0, "it waits for the connection");
});
