import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Staff and devices of an owner with the right manage_viewers (rules_global.view_only_owner): the owners who may only look,
// adding one, his switch, his PIN and removing him. Only the network is replaced (contract viewers.json and the others).
const PIN = "482915";
const KWAME = { id: "v-1", name: "kwame mensah", phone: "+233245556666", seesProfit: true, addedAt: 1, lastSeenAt: null };
const consoleMethods = ["log", "info", "warn", "error", "debug"];
const originals = Object.fromEntries(consoleMethods.map((name) => [name, console[name]]));
let app;
let shopId;
let capabilities;
let calls;
let viewers;
let answer;
let logged;

const accounts = () => ({ userId: "me", role: "owner", capabilities, limits: { max_salespersons: 1 }, planId: "pilot" });

async function signIn(without = []) {
  capabilities = [...app.CAPABILITIES].filter((name) => !without.includes(name));
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, ...accounts(), shopIds: [shopId], phone: "+233244123456" });
  await app.rememberShopAccounts([shopId], accounts(), { replace: true });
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
  viewers = [KWAME];
  answer = () => null;
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? "" : JSON.stringify(body)) });
    if (path === "/v1/auth/refresh") return reply(200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, ...accounts(), shopIds: [shopId] });
    calls.push([`${init.method} ${path}`, init.body ? JSON.parse(init.body) : null]);
    const special = answer(path);
    if (special) return reply(...special);
    if (path === "/v1/viewers" && init.method === "GET") return reply(200, viewers);
    if (path.startsWith("/v1/viewers")) return path === "/v1/viewers" ? reply(201, { userId: "v-new" }) : reply(204);
    if (path.endsWith("/staff")) return reply(200, [{ userId: "u-2", name: "Esi", phone: "+233208765432", role: "salesperson", devices: [] }]);
    if (path === "/v1/devices") return reply(200, []);
    return reply(404, { error: "not_found" });
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
  shopId = app.currentShopId();
});
afterEach(() => {
  setOnline(true);
  Object.assign(console, originals);
});

function setOnline(online) {
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => online });
}
async function settle(view, rounds = 20) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}
const nodes = (view) => [...walk(view.tree)];
const button = (view, words) => nodes(view).find((node) => node.type === "button" && textOf(node).replace(/^\+/, "").trim() === words);
const marked = (view, name) => nodes(view).find((node) => node.type === "button" && node.props[name] !== undefined);
const input = (view, check) => nodes(view).find((node) => node.type === "input" && check(node.props));
const toggle = (view) => input(view, (props) => props.role === "switch");
const pinInput = (view) => input(view, (props) => props["data-field-exempt"] === "pin");
const changes = () => calls.filter(([call]) => call.startsWith("POST"));
const submit = (view) => nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });

async function open(Screen, params = {}) {
  const went = [];
  const patches = [];
  const go = (...args) => went.push(args);
  const view = render({ type: Screen, props: { params, onBack() {}, onNavigate: go, onReturnTo: go, onUpdateParams: (patch) => patches.push(patch) } });
  await settle(view);
  return { view, went, patches };
}
async function fillIn(view) {
  input(view, (props) => props.maxLength === 100).props.onChange({ target: { value: " Kwame Mensah " } });
  view.rerender();
  input(view, (props) => props.type === "tel" || props.inputMode === "tel" || props.inputMode === "numeric" && props["data-field-exempt"] !== "pin").props.onChange({ target: { value: "0245556666" } });
  view.rerender();
  pinInput(view).props.onChange({ target: { value: PIN } });
  await settle(view, 3);
}

test("82: he stands after the owner and before the salespersons, opens his page, and is no salesperson", async () => {
  await signIn();
  const { view, went } = await open(app.StaffAndDevices);
  const rows = nodes(view).filter((node) => node.props?.["data-staff-row"] !== undefined).map(textOf);
  assert.equal(rows.length, 3);
  assert.match(rows[0], /^You/);
  assert.match(rows[1], /^Kwame MensahOwner \(view only\) · All shops$/);
  assert.match(rows[2], /^EsiSalesperson/);
  nodes(view).find((node) => node.type === "button" && textOf(node).startsWith("Kwame")).props.onClick();
  assert.deepEqual(went, [["ViewerMember", { viewer: KWAME }]]);
  button(view, "Add owner (view only)").props.onClick();
  assert.equal(went[1][0], "AddViewer");
});

test("82: without manage_viewers nothing is new and nothing is asked; with five the button is gone; a server without it changes nothing", async () => {
  await signIn(["manage_viewers"]);
  const without = await open(app.StaffAndDevices);
  assert.equal(calls.some(([call]) => call.includes("viewers")), false);
  assert.ok(button(without.view, "Add a salesperson"));
  assert.equal(button(without.view, "Add owner (view only)"), undefined);
  assert.doesNotMatch(textOf(without.view.tree), /view only/);

  await signIn();
  viewers = [1, 2, 3, 4].map((n) => ({ ...KWAME, id: `v-${n}` }));
  assert.ok(button((await open(app.StaffAndDevices)).view, "Add owner (view only)"), "four");
  viewers.push({ ...KWAME, id: "v-5" });
  const full = await open(app.StaffAndDevices);
  assert.equal(button(full.view, "Add owner (view only)"), undefined, "five");
  assert.ok(button(full.view, "Add a salesperson"));

  answer = (path) => (path === "/v1/viewers" ? [404, { error: "not_found" }] : null);
  const older = await open(app.StaffAndDevices);
  assert.match(textOf(older.view.tree), /Esi/);
  assert.equal(button(older.view, "Add owner (view only)"), undefined);
});

test("Add owner (view only): the switch is on; two taps are one viewer; back to the list; the PIN is nowhere", async () => {
  await signIn();
  const { view, went } = await open(app.AddViewer);
  assert.match(textOf(view.tree), /They see all your shops but can’t sell or change anything\./);
  assert.equal(toggle(view).props.checked, true);
  assert.equal(marked(view, "data-viewer-add").props.disabled, true);
  await fillIn(view);
  submit(view);
  submit(view);
  await settle(view);
  assert.deepEqual(changes(), [["POST /v1/viewers", { name: "Kwame Mensah", phone: "+233245556666", tempPin: PIN, seesProfit: true }]]);
  assert.deepEqual(went, [["StaffAndDevices", { staffNotice: "Kwame Mensah was added.", staffAdded: true }]]);
  assert.equal(logged.join("\n").includes(PIN), false);
  for (const table of [...app.appDb.tables]) assert.equal(JSON.stringify(await table.toArray()).includes(PIN), false, table.name);
});

test("Add owner (view only): the answers of the server in the words of 84", async () => {
  await signIn();
  const { view, went } = await open(app.AddViewer);
  toggle(view).props.onChange({ target: { checked: false } });
  await fillIn(view);
  for (const [status, error, words] of [
    [409, "phone_in_use", /This phone number already has a StoreKeeper account\./],
    [500, "server_error", /The salesperson could not be added\. Try again\./],
    [403, "not_in_plan", null],
    [403, "limit_reached", /Your plan limit was reached\. Contact StoreKeeper to add more\./]
  ]) {
    answer = (path) => (path === "/v1/viewers" ? [status, { error }] : null);
    submit(view);
    await settle(view);
    if (words) assert.match(textOf(view.tree), words, error);
    assert.deepEqual(went, [], error);
  }
  assert.equal(changes()[0][1].seesProfit, false);
  assert.equal(marked(view, "data-viewer-add").props.disabled, true, "the limit: nothing more to send");
  assert.doesNotMatch(textOf(view.tree), /salespersons/);
});

test("his page: who he is; the switch goes over only when the server said yes, and stays on an error", async () => {
  await signIn();
  const { view, patches } = await open(app.ViewerMember, { viewer: KWAME });
  const text = textOf(view.tree);
  for (const words of ["Kwame Mensah", "Owner (view only)", "024 555 6666", "All shops", "Not seen yet", "Kwame can see who changed this, and when.", "Reset PIN", "Remove Kwame"]) assert.ok(text.includes(words), words);
  assert.doesNotMatch(text, /\bMove|not sent/);

  answer = () => [500, { error: "server_error" }];
  toggle(view).props.onChange({ target: { checked: false } });
  await settle(view);
  assert.equal(toggle(view).props.checked, true);
  assert.match(textOf(view.tree), /Could not reach the server\. Check your connection and try again\./);
  assert.deepEqual(patches, []);

  let let_go;
  answer = () => null;
  const waiting = new Promise((resolve) => { let_go = resolve; });
  const { view: slow, patches: slowPatches } = await open(app.ViewerMember, { viewer: KWAME });
  calls = [];
  app.setAuthFetch(async (url, init) => {
    calls.push([`${init.method} ${new globalThis.URL(url).pathname}`, JSON.parse(init.body)]);
    await waiting;
    return { ok: true, status: 204, text: async () => "" };
  });
  toggle(slow).props.onChange({ target: { checked: false } });
  await settle(slow, 5);
  assert.equal(toggle(slow).props.checked, true, "not before the answer");
  assert.equal(toggle(slow).props.disabled, true);
  let_go();
  await settle(slow);
  assert.equal(toggle(slow).props.checked, false);
  assert.deepEqual(calls, [["POST /v1/viewers/v-1/sees-profit", { seesProfit: false }]]);
  assert.deepEqual(slowPatches, [{ viewer: { ...KWAME, seesProfit: false } }]);
});

test("his page: Reset PIN and Remove ask first; offline what needs the server waits", async () => {
  await signIn();
  const { view, went } = await open(app.ViewerMember, { viewer: KWAME });
  marked(view, "data-staff-reset").props.onClick();
  view.rerender();
  pinInput(view).props.onChange({ target: { value: PIN } });
  view.rerender();
  submit(view);
  await settle(view);
  assert.deepEqual(changes(), [["POST /v1/viewers/v-1/reset-pin", { tempPin: PIN }]]);
  assert.equal(pinInput(view), undefined, "closed");

  marked(view, "data-staff-remove").props.onClick();
  view.rerender();
  assert.match(textOf(view.tree), /Remove Kwame\?They will no longer see your shops\. Their phone will say that you removed them\./);
  assert.equal(changes().length, 1, "it asks first");
  marked(view, "data-staff-remove-confirm").props.onClick();
  await settle(view);
  assert.equal(changes()[1][0], "POST /v1/viewers/v-1/remove");
  assert.deepEqual(went, [["StaffAndDevices", { staffNotice: "Kwame Mensah was removed.", staffAdded: false }]]);
  assert.equal(logged.join("\n").includes(PIN), false);

  setOnline(false);
  const { view: offline } = await open(app.ViewerMember, { viewer: KWAME });
  assert.match(textOf(offline.tree), /024 555 6666/);
  assert.equal(toggle(offline).props.disabled, true);
  assert.equal(marked(offline, "data-staff-remove").props.disabled, true);
  assert.match(textOf(offline.tree), /Connect to the internet to remove Kwame\./);
});
