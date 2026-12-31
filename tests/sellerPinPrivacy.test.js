import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Shared phone: a typed seller PIN is never in storage, logs or snapshots. A scan of the files that
// handle it, then the whole 88 flow (a wrong PIN, the owner's PIN, the person's own PIN) with every
// console call, every IndexedDB table, localStorage and the in-memory state checked for the digits.
const contract = JSON.parse(readFileSync(new URL("./fixtures/contract/shared-phone.json", import.meta.url), "utf8"));
const [OWNER_SET, OWN] = contract.vectors;
const WRONG = "1590";
const PINS = [OWNER_SET.pin, OWN.pin, WRONG];
const FILES = [
  "src/lib/sellerPinHash.js", "src/lib/pbkdf2Js.js", "src/sync/sellerList.js", "src/sync/sellingAs.js", "src/pos/sellingAsHooks.js",
  "src/pos/SellerPin.jsx", "src/pos/SellerPinOwnerSets.jsx", "src/pos/WhoIsSelling.jsx", "src/pos/PinField.jsx"
];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("scan: the seller PIN files never log, never use web storage, never put a PIN in params or drafts", () => {
  for (const path of FILES) {
    const source = read(path);
    assert.doesNotMatch(source, /\bconsole\.\w+\(/, `${path}: no console calls`);
    assert.doesNotMatch(source, /\b(localStorage|sessionStorage)\b/, `${path}: no web storage`);
    assert.doesNotMatch(source, /onUpdateParams|draftSales|setPreference/, `${path}: no params, drafts or preferences`);
  }
  // What sellerList keeps is built from the reply, the salt and the hash; no field named pin.
  assert.doesNotMatch(read("src/sync/sellerList.js"), /\bpin\s*:/, "no pin field in what is kept");
});

let app;
let logged;
const originals = {};

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/sellerPinPrivacyEntry.js");
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await app.startShops();
  app.resetSellerListMemory();
  app.resetSellingAs();
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originals[level] = console[level];
    console[level] = (...args) => { logged.push(args.map(String).join(" ")); };
  }
});
afterEach(() => {
  for (const [level, fn] of Object.entries(originals)) console[level] = fn;
});

async function settle(view, rounds = 4) {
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

async function everythingStored() {
  const dump = { localStorage: globalThis.localStorage ? Object.entries(globalThis.localStorage) : [] };
  for (const name of await Dexie.getDatabaseNames()) {
    const database = new Dexie(name);
    await database.open();
    for (const table of database.tables) dump[`${name}.${table.name}`] = await table.toArray();
    database.close();
  }
  return JSON.stringify(dump);
}

// The PIN as a whole value or field name, at any depth and inside kept JSON text. Not as a substring:
// the random ids and millisecond times also kept here can hold any four digits by chance.
function holds(value, pin) {
  if (value !== null && typeof value === "object") return Object.entries(value).some(([key, inner]) => key === pin || holds(inner, pin));
  if (String(value) === pin) return true;
  if (typeof value !== "string" || !/^\s*[[{"]/.test(value)) return false;
  try {
    return holds(JSON.parse(value), pin);
  } catch {
    return false;
  }
}
// A log line: the PIN standing on its own, not part of a longer number or an id.
const inLine = (line, pin) => new RegExp(`(?<![\\w-])${pin}(?![\\w-])`).test(line);
// The PIN inside longer text, only where a word says what it is: pin, code or passcode on either side,
// up to 3 characters of punctuation or space away (and "is", "the" as in "1590 is the pin").
function labelled(text, pin) {
  const word = "(?:pin|code|passcode)";
  const gap = "[^a-z0-9]{0,3}(?:is[^a-z0-9]{1,3})?(?:the[^a-z0-9]{1,3})?";
  const digits = `(?<!\\d)${pin}(?!\\d)`;
  return new RegExp(`${word}${gap}${digits}|${digits}${gap}${word}`, "i").test(text);
}
// Every string kept, field names included, at any depth.
function stringsIn(value) {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...stringsIn(inner)]);
}

test("the labelled PIN check reads a PIN beside its word, not four digits inside other data", () => {
  for (const text of ["pin=1590", '{"pin":"1590"}', "1590 is the pin", "Passcode: 1590", "code 1590", "sellerPin=1590"]) {
    assert.ok(labelled(text, WRONG), text);
  }
  for (const text of ["1590", "id-1590-a2", "1767159012345", "pin=15901", "pinVersion 1, at 1590", "spent 1590 pesewas"]) {
    assert.ok(!labelled(text, WRONG), text);
  }
});

test("the 88 flow leaves no typed PIN in IndexedDB, web storage, logs, or the state in memory", async () => {
  const database = app.currentShopDatabase();
  await app.writeStoredSellers(database, { shared: true, sellers: [
    { userId: "c3", name: "Kofi", pinSet: true, salt: OWNER_SET.salt, hash: OWNER_SET.hash, pinVersion: 1, iterations: 20000 }
  ] });
  // A fixed salt, so the check below cannot meet the digits by chance in a random salt.
  const makeHash = async (pin) => ({ salt: OWN.salt, hash: await app.sellerPinHash(pin, OWN.salt), iterations: 20000 });
  const list = () => app.sellerListOf(app.currentShopId());
  const chosen = [];
  const view = render({ type: app.SellerPin, props: {
    seller: list().sellers[0], list: list(), database, makeHash, runSync() {}, onBack() {}, onChosen: (seller) => { chosen.push(seller); app.chooseSeller(seller); }
  } }, { unmount: true });
  await settle(view);
  const pinInputs = () => [...walk(view.tree)].filter((node) => node.type === "input" && node.props.inputMode === "numeric");
  const type = (index, value) => { pinInputs()[index].props.onChange({ target: { value } }); view.rerender(); };

  type(0, WRONG);
  await until(view, () => textOf(view.tree).includes("That PIN is not right."), "wrong PIN");
  type(0, OWNER_SET.pin);
  await until(view, () => textOf(view.tree).includes("choose your own seller PIN"), "CHANGE");
  type(0, OWN.pin);
  type(1, OWN.pin);
  [...walk(view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await until(view, () => chosen.length === 1, "chosen");
  for (const instance of view.instances.values()) for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup();

  const stored = await everythingStored();
  assert.ok(stored.includes(OWN.hash), "the new hash is kept (the scan sees the stores)");
  const kept = JSON.parse(stored);
  const memory = JSON.parse(JSON.stringify([app.getSellingAs(), list()]));
  const keptStrings = stringsIn(kept);
  for (const pin of PINS) {
    assert.ok(!keptStrings.some((text) => labelled(text, pin)), `${pin} not written beside pin or code in IndexedDB or web storage`);
    assert.ok(!logged.some((line) => labelled(line, pin)), `${pin} not logged beside pin or code`);
    assert.ok(!holds(kept, pin), `${pin} not in IndexedDB or web storage`);
    assert.ok(!holds(memory, pin), `${pin} not in the state in memory`);
    assert.ok(!logged.some((line) => inLine(line, pin)), `${pin} not logged`);
  }
});
