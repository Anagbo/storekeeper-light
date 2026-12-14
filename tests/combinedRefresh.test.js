import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase } from "../src/db/db.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { startCombinedRefresh } from "../src/sync/combinedRefresh.js";

// rules_global.combined_money part 6 (33, All shops): a pull-only refresh of the other included shops,
// one at a time, signed in and online only; a failure marks that shop alone; stop ends the queue.

async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}
beforeEach(freshDevice);

const tick = () => new Promise((resolve) => setImmediate(resolve));
const emptyPage = { events: [], things: [], cursor: 7, hasMore: false, serverEpoch: "e-1" };

async function threeShops() {
  const a = await createShop("Accra Main");
  const b = await createShop("Kumasi");
  const c = await createShop("Tema");
  for (const shop of [a, b, c]) {
    // A shop opened once on this phone has its meta record, as every real one does.
    await openShop(shop.id);
  }
  await openShop(a.id);
  return [a.id, b.id, c.id];
}

async function syncStateOf(shopId) {
  const database = createShopDatabase(shopId);
  await database.open();
  try {
    return { sync: await database.syncState.get("sync"), outbox: await database.outbox.count() };
  } finally {
    database.close();
  }
}

test("only a pull, for the other shops, one after the other; the open shop is never refreshed and nothing is pushed", async () => {
  const [open, b, c] = await threeShops();
  const asked = [];
  let running = 0;
  let most = 0;
  const fetchPage = async ({ shopId }) => {
    running += 1;
    most = Math.max(most, running);
    asked.push(shopId);
    await tick();
    running -= 1;
    return emptyPage;
  };
  const seen = [];
  const before = await syncStateOf(open);
  const outboxBefore = { [b]: (await syncStateOf(b)).outbox, [c]: (await syncStateOf(c)).outbox };
  const queue = startCombinedRefresh([open, b, c], { openId: open, fetchPage, isOnline: () => true, isSignedIn: () => true, onShop: (...args) => seen.push(args) });
  await queue.done;
  assert.deepEqual(asked, [b, c], "the open shop is not pulled here");
  assert.equal(most, 1, "never two at once");
  assert.deepEqual(seen, [[b, "updating"], [b, "done"], [c, "updating"], [c, "done"]]);
  for (const id of [b, c]) {
    const state = await syncStateOf(id);
    assert.ok(Number.isFinite(state.sync.lastPullAt), "the pull is recorded in that shop");
    assert.equal(state.outbox, outboxBefore[id], "nothing queued to send, nothing taken from the queue (no push)");
  }
  assert.deepEqual(await syncStateOf(open), before, "the open shop is untouched");
});

test("a 403 on one shop marks that shop only; the next one is still refreshed", async () => {
  const [open, b, c] = await threeShops();
  const fetchPage = async ({ shopId }) => {
    if (shopId === b) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return emptyPage;
  };
  const seen = [];
  await startCombinedRefresh([b, c], { openId: open, fetchPage, isOnline: () => true, isSignedIn: () => true, onShop: (...args) => seen.push(args) }).done;
  assert.deepEqual(seen, [[b, "updating"], [b, "failed"], [c, "updating"], [c, "done"]]);
});

test("offline: nothing is pulled and no line changes; signed out of a shop: that shop is skipped", async () => {
  const [open, b, c] = await threeShops();
  const asked = [];
  const seen = [];
  const fetchPage = async ({ shopId }) => { asked.push(shopId); return emptyPage; };
  await startCombinedRefresh([b, c], { openId: open, fetchPage, isOnline: () => false, isSignedIn: () => true, onShop: (...args) => seen.push(args) }).done;
  assert.deepEqual(asked, []);
  assert.deepEqual(seen, []);
  await startCombinedRefresh([b, c], { openId: open, fetchPage, isOnline: () => true, isSignedIn: (id) => id === c, onShop: (...args) => seen.push(args) }).done;
  assert.deepEqual(asked, [c]);
});

test("stop (leaving the screen or another selection) ends the queue after the pull that is running", async () => {
  const [open, b, c] = await threeShops();
  const asked = [];
  const seen = [];
  let release;
  const fetchPage = async ({ shopId }) => {
    asked.push(shopId);
    if (shopId === b) await new Promise((resolve) => { release = resolve; });
    return emptyPage;
  };
  const queue = startCombinedRefresh([b, c], { openId: open, fetchPage, isOnline: () => true, isSignedIn: () => true, onShop: (...args) => seen.push(args) });
  while (!release) await tick();
  queue.stop();
  release();
  await queue.done;
  assert.deepEqual(asked, [b], "the next shop is never pulled");
  assert.deepEqual(seen, [[b, "updating"]], "nothing is reported after stop");
});

test("two queues never pull at the same time", async () => {
  const [open, b, c] = await threeShops();
  let running = 0;
  let most = 0;
  const fetchPage = async () => {
    running += 1;
    most = Math.max(most, running);
    await tick();
    await tick();
    running -= 1;
    return emptyPage;
  };
  const options = { openId: open, fetchPage, isOnline: () => true, isSignedIn: () => true };
  const first = startCombinedRefresh([b, c], options);
  const second = startCombinedRefresh([c, b], options);
  await Promise.all([first.done, second.done]);
  assert.equal(most, 1);
});
