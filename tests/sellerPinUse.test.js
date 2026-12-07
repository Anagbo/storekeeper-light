import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase } from "../src/db/db.js";
import { updateShopState } from "../src/db/shopState.js";
import { makeSellerHash, verifySellerPin } from "../src/lib/sellerPinHash.js";
import { ApiError } from "../src/sync/auth.js";
import {
  SELLERS_KEY, keepOwnPin, loadSellerList, needsOwnPin, noteWrongTry, readTries, refreshSellerList, resetSellerListMemory, sellerListOf, writeStoredSellers
} from "../src/sync/sellerList.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Shared phone, item 4: 88 USE checks the PIN on the phone; 5 wrong tries give a 1-minute wait kept
// per person (it survives a reload); CHANGE keeps the new hash at once, sends it when online, and a
// pin_version_conflict drops it and brings the owner's PIN back.
const contract = JSON.parse(readFileSync(new URL("./fixtures/contract/shared-phone.json", import.meta.url), "utf8"));
const [OWNER_SET, OTHER] = contract.vectors;
const SHOP = "shop-pin";
const SALESPERSON = Object.freeze({ state: "signedIn", role: "salesperson", userId: "c2", shopIds: [SHOP] });
const kofi = (changes = {}) => ({ userId: "c3", name: "Kofi", pinSet: true, salt: OWNER_SET.salt, hash: OWNER_SET.hash, pinVersion: 1, iterations: 20000, ...changes });
let database;
let counter = 0;

beforeEach(async () => {
  counter += 1;
  updateShopState({ shopId: SHOP });
  database = createShopDatabase(SHOP, { name: `seller-pin-${counter}` });
  await database.open();
  resetSellerListMemory();
  await writeStoredSellers(database, { shared: true, sellers: [kofi()] });
});
// Each rendered 88 is dropped after its test (effect cleanups run), so no countdown keeps the process alive.
const views = [];
function dispose(view) {
  for (const instance of view.instances.values()) for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup();
  view.instances.clear();
}
afterEach(() => {
  views.splice(0).forEach(dispose);
  database.close();
});

const fetchAs = (sellers) => async () => ({ shopId: SHOP, shared: true, sellers });
const list = () => sellerListOf(SHOP);
const seller = () => list().sellers[0];

test("5 wrong tries start a 1-minute wait, kept on the phone per person; the count starts again after it", async () => {
  const at = 1_000_000;
  for (let index = 1; index <= 4; index += 1) assert.deepEqual(await noteWrongTry(database, "c3", at), { count: index, lockedUntil: 0 });
  assert.deepEqual(await noteWrongTry(database, "c3", at), { count: 0, lockedUntil: at + 60_000 });
  assert.deepEqual(await readTries(database, "c3"), { count: 0, lockedUntil: at + 60_000 }, "read back as after a reload");
  assert.deepEqual(await readTries(database, "c4"), { count: 0, lockedUntil: 0 }, "another person is not affected");
});

// A1: the count is read in the same transaction as the write, so two wrong PINs at once both count.
test("two wrong PINs at once count 2 tries", async () => {
  const at = 1_000_000;
  const entries = await Promise.all([noteWrongTry(database, "c3", at), noteWrongTry(database, "c3", at)]);
  assert.deepEqual(entries, [{ count: 1, lockedUntil: 0 }, { count: 2, lockedUntil: 0 }]);
  assert.deepEqual(await readTries(database, "c3"), { count: 2, lockedUntil: 0 });
});

test("CHANGE offline then online: the new PIN works at once, is sent with baseVersion, and is not asked again", async () => {
  assert.equal(needsOwnPin(list(), seller()), true, "the owner set it: CHANGE is asked");
  await keepOwnPin(database, "c3", await makeSellerHash(OTHER.pin));
  assert.equal(await verifySellerPin(OTHER.pin, seller()), true, "the new PIN works offline");
  assert.equal(await verifySellerPin(OWNER_SET.pin, seller()), false);
  assert.equal(needsOwnPin(list(), seller()), false);

  const sent = [];
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(() => refreshSellerList(SHOP, { fetchSellers: offline, sendSellerPin: offline, database, auth: SALESPERSON }));
  assert.ok(list().pending.c3, "still waiting");

  const sendSellerPin = async (userId, body) => { sent.push({ userId, body }); return { userId, pinVersion: 2 }; };
  const { salt, hash } = list().pending.c3;
  await refreshSellerList(SHOP, { fetchSellers: fetchAs([kofi({ salt, hash, pinVersion: 2 })]), sendSellerPin, database, auth: SALESPERSON });
  assert.deepEqual(sent, [{ userId: "c3", body: { shopId: SHOP, baseVersion: 1, salt, hash } }]);
  assert.deepEqual(list().pending, {});
  assert.equal(list().ownVersion.c3, 2);
  assert.equal(needsOwnPin(list(), seller()), false);
  assert.equal(await verifySellerPin(OTHER.pin, seller()), true);
});

test("a list read before the change is sent keeps the phone's new PIN", async () => {
  await keepOwnPin(database, "c3", await makeSellerHash(OTHER.pin));
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  await refreshSellerList(SHOP, { fetchSellers: fetchAs([kofi()]), sendSellerPin: offline, database, auth: SALESPERSON });
  assert.equal(await verifySellerPin(OTHER.pin, seller()), true);
});

test("pin_version_conflict: the change is dropped, the owner's new PIN works, the notice shows and CHANGE is asked again", async () => {
  await keepOwnPin(database, "c3", await makeSellerHash(OTHER.pin));
  const sendSellerPin = async () => { throw new ApiError(409, "pin_version_conflict"); };
  const reset = await makeSellerHash("1357");
  await refreshSellerList(SHOP, { fetchSellers: fetchAs([kofi({ ...reset, pinVersion: 3 })]), sendSellerPin, database, auth: SALESPERSON });
  assert.deepEqual(list().pending, {});
  assert.equal(list().resetNotice.c3, true);
  assert.equal(await verifySellerPin("1357", seller()), true);
  assert.equal(await verifySellerPin(OTHER.pin, seller()), false);
  assert.equal(needsOwnPin(list(), seller()), true);
});

test("the owner reset while the change waited offline: the next read drops it the same way", async () => {
  await keepOwnPin(database, "c3", await makeSellerHash(OTHER.pin));
  const reset = await makeSellerHash("1357");
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  await refreshSellerList(SHOP, { fetchSellers: fetchAs([kofi({ ...reset, pinVersion: 2 })]), sendSellerPin: offline, database, auth: SALESPERSON });
  assert.equal(list().resetNotice.c3, true);
  assert.equal(await verifySellerPin("1357", seller()), true);
});

// --- 88 rendered ---

async function settle(view, rounds = 6) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  view.rerender();
}
async function until(view, check, what) {
  const end = Date.now() + 10_000;
  while (!check()) {
    assert.ok(Date.now() < end, `${what}: ${textOf(view.tree)}`);
    await settle(view, 2);
  }
}
const nodes = (view) => [...walk(view.tree)];
const pinInputs = (view) => nodes(view).filter((node) => node.type === "input" && node.props.inputMode === "numeric");
const type = (view, index, value) => { pinInputs(view)[index].props.onChange({ target: { value } }); view.rerender(); };
const has = (view, text) => textOf(view.tree).includes(text);

async function open88(SellerPin, { clock, chosen }) {
  const view = render({
    type: SellerPin,
    props: { seller: seller(), list: list(), database, now: () => clock.now, runSync() {}, onBack() {}, onChosen: (person) => chosen.push(person.userId) }
  }, { unmount: true });
  views.push(view);
  await settle(view);
  return view;
}

test("88 USE: a wrong PIN says so; the fifth starts the wait with the field disabled and a countdown, also after a reload", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const { default: SellerPin } = await loadJsx("src/pos/SellerPin.jsx");
  const clock = { now: 5_000_000 };
  const chosen = [];
  let view = await open88(SellerPin, { clock, chosen });
  assert.ok(has(view, "Kofi, type your seller PIN"));
  for (let index = 1; index <= 4; index += 1) {
    type(view, 0, "0000");
    await until(view, () => has(view, "That PIN is not right. Try again."), `wrong try ${index}`);
  }
  type(view, 0, "0000");
  await until(view, () => has(view, "Too many tries. Wait 1 minute."), "the wait");
  assert.equal(pinInputs(view)[0].props.disabled, true, "the field is disabled");
  assert.equal(pinInputs(view)[0].props["aria-describedby"], "seller-pin-wait", "it says why");
  assert.ok(has(view, "You can type again in 60 seconds."));
  dispose(view);

  clock.now += 20_000;
  view = await open88(SellerPin, { clock, chosen });
  await until(view, () => has(view, "You can type again in 40 seconds."), "after a reload the wait goes on");
  assert.equal(pinInputs(view)[0].props.disabled, true);
  clock.now += 40_000;
  await settle(view);
  await until(view, () => !pinInputs(view)[0].props.disabled, "the wait ended");
  assert.deepEqual(chosen, []);
});

test("88: the right PIN asks CHANGE once; the two PINs must be the same; Save keeps only a hash and chooses the person", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const { default: SellerPin } = await loadJsx("src/pos/SellerPin.jsx");
  const clock = { now: Date.now() };
  const chosen = [];
  const view = await open88(SellerPin, { clock, chosen });
  type(view, 0, OWNER_SET.pin);
  await until(view, () => has(view, "Kofi, choose your own seller PIN"), "CHANGE");
  type(view, 0, "2468");
  type(view, 1, "2469");
  assert.ok(has(view, "The two PINs are not the same"));
  const save = () => nodes(view).find((node) => node.type === "button" && node.props.type === "submit");
  assert.equal(save().props.disabled, true);
  type(view, 1, "2468");
  assert.equal(save().props.disabled, false);
  const form = nodes(view).find((node) => node.type === "form");
  form.props.onSubmit({ preventDefault() {} });
  await until(view, () => chosen.length === 1, "chosen after Save");
  assert.deepEqual(chosen, ["c3"]);
  const stored = JSON.stringify(await database.syncState.toArray());
  assert.ok(!stored.includes("2468"), "the typed PIN is not kept");
  await loadSellerList(database);
  assert.equal(await verifySellerPin("2468", seller()), true);
  assert.equal(list().pending.c3.baseVersion, 1, "queued with the version it started from");
});

test("88: a person who already chose their own PIN goes straight to selling; the reset notice shows", async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const { default: SellerPin } = await loadJsx("src/pos/SellerPin.jsx");
  await writeStoredSellers(database, { shared: true, sellers: [kofi()], ownVersion: { c3: 1 }, resetNotice: { c3: true } });
  const chosen = [];
  const view = await open88(SellerPin, { clock: { now: Date.now() }, chosen });
  assert.ok(has(view, "Your PIN was reset by the owner. Type the new PIN."));
  type(view, 0, OWNER_SET.pin);
  await until(view, () => chosen.length === 1, "chosen");
  assert.equal((await database.syncState.get(SELLERS_KEY)).resetNotice.c3, undefined, "the notice is gone after the right PIN");
});
