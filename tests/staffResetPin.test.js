import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// 83 Reset PIN (decided 26 Dec 2026): the owner gives a salesperson a temporary PIN. The sheet has the
// Temporary PIN field of 84; the PIN goes to the server only, and is never stored, logged or shown again.
const LINE = "Could not reach the server. Check your connection and try again.";
const NOTE = "Kofi will be signed out and must choose a new PIN.";
const TEMP = "482915";
let app;
let shopId;
let calls;
let answer;
let logged;
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const originals = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));

async function signInAs(role) {
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId], phone: "+233244123456" });
  await app.rememberShopAccounts([shopId], { userId: "me", role }, { replace: true });
  app.resetAuthMemory();
  await app.loadAuth();
}

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  logged = [];
  for (const name of consoleMethods) console[name] = (...args) => { logged.push(args.map(String).join(" ")); };
  app = await loadJsx("tests/helpers/sellerOwnerEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  calls = [];
  answer = () => [204, null];
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    let status = 200;
    let reply = { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role: "owner", shopIds: [shopId] };
    if (path !== "/v1/auth/refresh") {
      calls.push([`${init.method} ${path}`, init.body ? JSON.parse(init.body) : null]);
      [status, reply] = await answer();
    }
    return { ok: status < 300, status, text: async () => (reply == null ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
  shopId = app.currentShopId();
  await signInAs("owner");
});
afterEach(() => {
  setOnline(true);
  Object.assign(console, originals);
});

function setOnline(online) {
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => online });
}
async function settle(view, rounds = 12) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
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
const has = (view, text) => textOf(view.tree).includes(text);
const marked = (view, name) => nodes(view).find((node) => node.type === "button" && node.props[name] !== undefined);
const opener = (view) => marked(view, "data-staff-reset");
const confirm = (view) => marked(view, "data-staff-reset-confirm");
const sheet = (view) => nodes(view).find((node) => node.props?.["data-staff-reset-sheet"] !== undefined);
const pinInput = (view) => nodes(view).find((node) => node.type === "input" && node.props["data-field-exempt"] === "pin");
const submit = (view) => nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
const cancel = (view) => nodes(view).find((node) => node.type === "button" && textOf(node) === "Cancel");

async function open83() {
  const returned = [];
  const view = render({ type: app.StaffMember, props: { params: { staffMember: { userId: "u-2", name: "kofi", phone: "+233208765432", devices: [] } }, onBack() {}, onReturnTo: (...args) => returned.push(args) } });
  await settle(view);
  return { view, returned };
}
async function openSheet() {
  const opened = await open83();
  opener(opened.view).props.onClick();
  opened.view.rerender();
  return opened;
}
function type(view, value) {
  pinInput(view).props.onChange({ target: { value } });
  view.rerender();
}

test("83: Reset PIN is above Remove; its sheet has the question, the masked Temporary PIN, the note and two buttons", async () => {
  const { view } = await open83();
  const text = textOf(view.tree);
  assert.ok(text.indexOf("Reset PIN") > 0 && text.indexOf("Reset PIN") < text.indexOf("Remove Kofi"));
  opener(view).props.onClick();
  view.rerender();
  const words = textOf(sheet(view));
  for (const part of ["Reset Kofi’s PIN?", "Temporary PIN", "Show", NOTE, "Cancel", "Reset PIN"]) assert.ok(words.includes(part), part);
  assert.equal(pinInput(view).props.style.WebkitTextSecurity, "disc");
  assert.equal(has(view, LINE), false);
});

test("83 Reset PIN: nothing is sent until the temporary PIN has six digits", async () => {
  const { view } = await openSheet();
  for (const value of ["", "4829", "48291"]) {
    type(view, value);
    assert.equal(confirm(view).props.disabled, true, `${value.length} digits: disabled`);
    submit(view);
    await settle(view);
    assert.deepEqual(calls, [], `${value.length} digits: nothing sent`);
  }
  assert.ok(has(view, "The temporary PIN must be 6 digits."), "the same check line as on 84");
  type(view, TEMP);
  assert.equal(confirm(view).props.disabled, false);
});

test("83 Reset PIN: the server gets tempPin once, the sheet closes with no new text and the PIN is gone", async () => {
  const { view, returned } = await openSheet();
  type(view, TEMP);
  submit(view);
  submit(view);
  await until(view, () => !sheet(view), "the sheet closes");
  assert.deepEqual(calls, [[`POST /v1/shops/${shopId}/staff/u-2/reset-pin`, { tempPin: TEMP }]]);
  assert.deepEqual(returned, [], "stays on 83");
  assert.equal(has(view, LINE), false);
  opener(view).props.onClick();
  view.rerender();
  assert.equal(pinInput(view).props.value, "", "the field is empty when the sheet opens again");
});

test("83 Reset PIN: a refusal and no answer show the server line in the sheet, which stays open", async () => {
  for (const reply of [() => [403, { error: "forbidden" }], () => [404, { error: "not_found" }], () => [500, { error: "failed" }], () => { throw new TypeError("Failed to fetch"); }]) {
    answer = reply;
    const { view, returned } = await openSheet();
    type(view, TEMP);
    submit(view);
    await until(view, () => has(view, LINE), "the server line");
    assert.ok(textOf(sheet(view)).includes(LINE), "in the sheet");
    assert.equal(pinInput(view).props.value, "", "the temporary PIN is dropped after a refusal");
    assert.equal(confirm(view).props.disabled, true, "nothing to send until it is typed again");
    type(view, TEMP);
    assert.equal(confirm(view).props.disabled, false, "can be tried again");
    assert.deepEqual(returned, []);
  }
});

test("83 Reset PIN: the confirm button reads Resetting… while it is sent, and Reset PIN again after a refusal", async () => {
  let refuse;
  answer = () => new Promise((resolve) => { refuse = () => resolve([500, { error: "failed" }]); });
  const { view } = await openSheet();
  type(view, TEMP);
  const look = () => [textOf(confirm(view)), confirm(view).props.disabled, confirm(view).props["aria-busy"]];
  assert.deepEqual(look(), ["Reset PIN", false, undefined]);
  submit(view);
  await until(view, () => refuse, "it is sent");
  assert.deepEqual(look(), ["Resetting…", true, true]);
  refuse();
  await until(view, () => has(view, LINE), "the server line");
  assert.deepEqual(look(), ["Reset PIN", true, undefined], "the PIN is typed again first");
});

test("83 Reset PIN: offline the button still works and the sheet shows the server line; nothing is sent", async () => {
  setOnline(false);
  const { view } = await open83();
  assert.ok(!opener(view).props.disabled);
  opener(view).props.onClick();
  view.rerender();
  assert.ok(textOf(sheet(view)).includes(LINE));
  type(view, TEMP);
  submit(view);
  await settle(view);
  assert.ok(textOf(sheet(view)).includes(LINE));
  assert.deepEqual(calls, []);
});

test("83 Reset PIN: Cancel closes the sheet, sends nothing and empties the field", async () => {
  const { view } = await openSheet();
  type(view, TEMP);
  cancel(view).props.onClick();
  view.rerender();
  assert.equal(sheet(view), undefined);
  assert.deepEqual(calls, []);
  opener(view).props.onClick();
  view.rerender();
  assert.equal(pinInput(view).props.value, "");
});

test("83 Reset PIN: the temporary PIN is never stored or logged, after a refusal or a success", async () => {
  for (const reply of [() => [500, { error: "failed" }], () => { throw new TypeError("Failed to fetch"); }, () => [204, null]]) {
    answer = reply;
    const before = calls.length;
    const { view } = await openSheet();
    type(view, TEMP);
    submit(view);
    await until(view, () => calls.length > before && (!sheet(view) || has(view, LINE)), "answered");
  }
  const kept = [];
  for (const name of await Dexie.getDatabaseNames()) {
    const db = await new Dexie(name).open();
    for (const table of db.tables) kept.push(JSON.stringify(await table.toArray()));
    db.close();
  }
  for (const storage of [globalThis.localStorage, globalThis.sessionStorage]) {
    for (let index = 0; index < (storage?.length ?? 0); index += 1) kept.push(String(storage.getItem(storage.key(index))));
  }
  assert.ok(kept.some((rows) => rows.includes("+233244123456")), "the check reads the real stores");
  assert.equal(kept.join("\n").includes(TEMP), false, "not stored");
  assert.ok(logged.some((line) => line.includes("Could not reset")), "the check reads the real log");
  assert.equal(logged.join("\n").includes(TEMP), false, "not logged");
});

test("83 Reset PIN: only someone who manages staff sees the button", async () => {
  await signInAs("salesperson");
  const { view } = await open83();
  assert.equal(opener(view), undefined);
  assert.equal(has(view, "Reset PIN"), false);
});
