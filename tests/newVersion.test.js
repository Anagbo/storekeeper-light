import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { runTransactionWithTimeout, saveRunning } from "../src/db/runTransactionWithTimeout.js";
import { createNewVersion, LOOK_AGAIN_MS, somethingUnfinished } from "../src/pos/newVersion.js";
import { clearSaleDraft, patchSaleDraft, removeSaleCustomer, resetSaleDraft, setKeptDrafts } from "../src/pos/saleDraft.js";

// rules_global.new_version_message: when a new version is looked for, when it may be offered, and that nothing but the tap
// reloads the app. The real service worker is in newVersionEdge.test.js.

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const HOME = { current: "Home", params: {}, history: [] };
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

// A phone: the windows that are open, and a waiting worker that takes over when it is told to (unless it is stuck).
function phone({ windows = 1, waiting = true, controlled = true, stuck = false, takeOverMs = 30, answers = true } = {}) {
  const calls = { updates: 0, skips: 0, homes: 0, reloads: 0 };
  const world = { windows, online: true, saving: false, time: 1_000_000, visibility: "visible" };
  const container = new EventTarget();
  const registration = new EventTarget();
  const takeOver = () => {
    container.controller = registration.waiting ?? container.controller;
    registration.waiting = null;
    container.dispatchEvent(new Event("controllerchange"));
  };
  const worker = {
    postMessage(message, [port] = []) {
      if (message.type === "COUNT_WINDOWS" && answers) port.postMessage(world.windows);
      if (message.type === "SKIP_WAITING") {
        calls.skips += 1;
        if (!stuck) setTimeout(takeOver, 0);
      }
    }
  };
  container.controller = controlled ? worker : null;
  registration.waiting = waiting ? worker : null;
  registration.installing = null;
  registration.update = async () => { calls.updates += 1; };
  const page = new EventTarget();
  Object.defineProperty(page, "visibilityState", { get: () => world.visibility });
  const target = new EventTarget();
  const version = createNewVersion({
    page, target, container, takeOverMs, answerMs: 20,
    isOnline: () => world.online, isSaving: () => world.saving, now: () => world.time,
    openHome: () => { calls.homes += 1; }, reload: () => { calls.reloads += 1; }
  });
  version.start(registration);
  return {
    calls, world, version, registration, worker, takeOver,
    toFront: async () => { page.dispatchEvent(new Event("visibilitychange")); await tick(5); },
    ready: async () => { await version.check(); return version.getStatus().ready; }
  };
}

beforeEach(resetSaleDraft);

test("the message: only with a new version that waits, and in the only window", async () => {
  assert.equal(await phone().ready(), true);
  assert.equal(await phone({ waiting: false }).ready(), false, "no new version");
  assert.equal(await phone({ windows: 2 }).ready(), false, "another window is open");
  assert.equal(await phone({ answers: false }).ready(), false, "the windows could not be counted");
  assert.equal(await phone({ controlled: false }).ready(), false, "the first load of a new phone");
});

test("the message comes when the install ends, and not while it runs", async () => {
  const app = phone({ waiting: false });
  const installing = new EventTarget();
  app.registration.installing = installing;
  app.registration.dispatchEvent(new Event("updatefound"));
  await tick(5);
  assert.equal(app.version.getStatus().ready, false);
  Object.assign(app.registration, { installing: null, waiting: app.worker });
  installing.dispatchEvent(new Event("statechange"));
  await tick(5);
  assert.equal(app.version.getStatus().ready, true);
});

test("a new version is looked for when the app comes back: at most once an hour, online, not during a save", async () => {
  const app = phone({ waiting: false });
  await app.toFront();
  assert.equal(app.calls.updates, 0, "the browser looked when the app was opened");
  app.world.time += LOOK_AGAIN_MS;
  app.world.saving = true;
  await app.toFront();
  assert.equal(app.calls.updates, 0, "a sale is being saved");
  app.world.saving = false;
  app.world.online = false;
  await app.toFront();
  assert.equal(app.calls.updates, 0, "no internet");
  app.world.online = true;
  app.world.visibility = "hidden";
  await app.toFront();
  assert.equal(app.calls.updates, 0, "it went to the back");
  app.world.visibility = "visible";
  await app.toFront();
  await app.toFront();
  assert.equal(app.calls.updates, 1);
  app.world.time += LOOK_AGAIN_MS - 1;
  await app.toFront();
  assert.equal(app.calls.updates, 1);
  app.world.time += 1;
  await app.toFront();
  assert.equal(app.calls.updates, 2);
});

test("the tap: the worker takes over, one reload to Home; a second tap does nothing", async () => {
  const app = phone();
  await app.ready();
  await Promise.all([app.version.update(() => true), app.version.update(() => true)]);
  await app.version.update(() => true);
  assert.deepEqual(app.calls, { updates: 0, skips: 1, homes: 1, reloads: 1 });
});

test("a take-over without the tap reloads nothing", async () => {
  const app = phone();
  assert.equal(await app.ready(), true);
  app.takeOver();
  await tick(5);
  assert.deepEqual([app.calls.reloads, app.version.getStatus().ready], [0, false]);
  // No other place of the app follows the worker.
  assert.doesNotMatch(read("src/main.jsx"), /controllerchange/);
});

test("a worker that does not take over: all stays as it was; when it comes late the next tap reloads", async () => {
  const app = phone({ stuck: true });
  await app.version.update(() => true);
  assert.deepEqual([app.calls.reloads, app.version.getStatus()], [0, { ready: true, updating: false }]);
  app.takeOver();
  await tick(5);
  assert.deepEqual([app.calls.reloads, app.version.getStatus().ready], [0, true]);
  await app.version.update(() => true);
  assert.deepEqual([app.calls.skips, app.calls.reloads], [1, 1]);
});

test("the tap asks again: a sale, a save or another window since then stops it", async () => {
  const sale = phone();
  await sale.version.update(() => false);
  assert.deepEqual([sale.calls.skips, sale.calls.reloads], [0, 0], "a sale is open");
  const saving = phone();
  saving.world.saving = true;
  await saving.version.update(() => true);
  assert.deepEqual([saving.calls.skips, saving.calls.reloads], [0, 0], "a save is running");
  const second = phone();
  await second.ready();
  second.world.windows = 2;
  await second.version.update(() => true);
  assert.deepEqual([second.calls.skips, second.calls.reloads, second.version.getStatus().ready], [0, 0, false], "another window");
  // Started while the worker took over.
  const late = phone();
  let asked = 0;
  await late.version.update(() => (asked += 1) === 1);
  assert.deepEqual([late.calls.skips, late.calls.reloads, late.version.getStatus()], [1, 0, { ready: true, updating: false }]);
});

test("unfinished: a basket, a typed amount, a customer, a level, a kept draft, a received MoMo payment", () => {
  const drafts = {
    basket: () => patchSaleDraft("SellWithItems", { saleItems: [{ productId: "p1", name: "Rice", quantityMilli: 1000, unitPricePesewas: 500 }], amountPesewas: 500 }),
    "typed amount": () => patchSaleDraft("Sell", { amountText: "5", amountPesewas: 500 }),
    customer: () => patchSaleDraft("saleCustomer", { customerId: "c1" }),
    level: () => patchSaleDraft("saleCustomer", { priceLevelId: "l1" }),
    "a new person typed on 34": () => setKeptDrafts({ NewPerson: { key: "k", draft: { newPersonName: "Ama" } } }),
    "a delivery being typed": () => setKeptDrafts({ StockArrived: { key: "k", draft: { stockLines: [{ productId: "p1", quantity: "3" }] } } }),
    "MoMo received": () => patchSaleDraft("ReviewAndPay", { splitDraft: { splitParts: [{ paymentMethod: "momo", amountPesewas: 300, verification: "merchant_confirmed" }] } })
  };
  for (const [name, draft] of Object.entries(drafts)) {
    resetSaleDraft();
    assert.equal(somethingUnfinished(HOME), false, `${name}: nothing yet`);
    draft();
    assert.equal(somethingUnfinished(HOME), true, name);
    clearSaleDraft();
    assert.equal(somethingUnfinished(HOME), false, `${name}: ended`);
  }
  // In the open screens.
  const collecting = { ...HOME, history: [{ current: "CollectPayment", params: { amountPesewas: 200 } }] };
  assert.equal(somethingUnfinished(collecting), true);
});

test("an empty Sell screen is nothing unfinished", () => {
  patchSaleDraft("Sell", { amountText: "", amountPesewas: 0, saleItems: [] });
  patchSaleDraft("SellWithItems", { amountPesewas: 0, saleItems: [], creditReason: "" });
  setKeptDrafts({ SellWithItems: { key: "sale-cart", draft: {} } });
  assert.equal(somethingUnfinished(HOME), false);
  patchSaleDraft("Sell", { amountText: "0.00" });
  assert.equal(somethingUnfinished(HOME), false);
  // A customer chosen and taken out again.
  patchSaleDraft("saleLevelOrigin", { by: "customer" });
  patchSaleDraft("saleCustomer", { customerId: "c1" });
  removeSaleCustomer();
  assert.equal(somethingUnfinished(HOME), false);
});

test("a save counts as running until its transaction has ended, also when it failed", async () => {
  let end;
  const db = { transaction: () => new Promise((resolve, reject) => { end = { resolve, reject }; }) };
  assert.equal(saveRunning(), false);
  const good = runTransactionWithTimeout(db, [], () => {});
  assert.equal(saveRunning(), true);
  end.resolve(1);
  await good;
  assert.equal(saveRunning(), false);
  const bad = runTransactionWithTimeout(db, [], () => {});
  end.reject(new Error("no"));
  await assert.rejects(bad);
  assert.equal(saveRunning(), false);
  // Timed out with no answer: still running.
  const silent = runTransactionWithTimeout(db, [], () => {}, 1, 1);
  await assert.rejects(silent, { name: "SaveOutcomeUnknownError" });
  assert.equal(saveRunning(), true);
  end.resolve(1);
  await tick();
  assert.equal(saveRunning(), false);
});
