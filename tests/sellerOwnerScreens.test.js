import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { posText as t } from "../src/pos/i18n.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// The shared phone, owner's side, rendered: 82 phone rows, 89 (switch, add, remove, offline, plan
// reason) and 88 owner sets, against a stub answering with the server's contract shapes.
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/auth/${name}.json`, import.meta.url), "utf8"));
const OFFLINE = "Connect to the internet to change this phone.";
const SWITCH = "Several people sell on this phone";
const PHONE = { id: "d-2", title: "Kofi’s phone", lastSeenAt: Date.now() - 60_000 };
const ADD = t("sharedPhone.add");
const REMOVE = t("sharedPhone.removeFromPhone");
const lastIn = (name) => t("staff.sharedPhoneUser", { name, seen: "Last seen " });
let app;
let shopId;
let routes;
let calls;
let server;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/sellerOwnerEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  routes = {};
  calls = [];
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (path !== "/v1/auth/refresh") calls.push({ method: init.method, path, body });
    const [status, reply] = routes[`${init.method} ${path}`]?.(body) ?? [404, { error: "not_found" }];
    return { ok: status < 300, status, text: async () => (reply == null ? "" : JSON.stringify(reply)) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
});
afterEach(() => setOnline(true));

function setOnline(online) {
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => online });
}

async function signedIn(role, extra = {}) {
  shopId = app.currentShopId();
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId], phone: "+233244123456", ...extra });
  await app.rememberShopAccounts([shopId], { userId: "me", role, ...extra }, { replace: true });
  await app.loadAuth();
  routes["POST /v1/auth/refresh"] = () => [200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId], ...extra }];
}

// The server's side of one shared phone, answering as the contract fixtures do.
function servePhone({ shared = false, sellers = [] } = {}) {
  server = { shared, sellers: sellers.map((seller) => ({ ...seller })) };
  const staff = [
    { userId: "u-2", name: "kofi", phone: "+233208765432", role: "salesperson", devices: [] },
    { userId: "u-3", name: "esi", phone: "+233201112222", role: "salesperson", devices: [] }
  ];
  const base = `/v1/shops/${shopId}/devices/d-2`;
  const done = (name) => [fixture(name).status, null];
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, staff];
  routes[`GET ${base}/sellers`] = () => [200, { deviceId: "d-2", shopId, shared: server.shared, sellers: server.sellers }];
  routes[`POST ${base}/shared`] = (body) => { server.shared = body.shared; return done("shared-phone-set"); };
  routes[`POST ${base}/sellers`] = (body) => {
    server.sellers.push({ userId: body.userId, name: staff.find((person) => person.userId === body.userId).name, pinSet: false });
    return done("seller-add");
  };
  for (const person of staff) {
    routes[`POST ${base}/sellers/${person.userId}/remove`] = () => { server.sellers = server.sellers.filter((seller) => seller.userId !== person.userId); return done("seller-remove"); };
    routes[`POST ${base}/sellers/${person.userId}/pin`] = () => { server.sellers.find((seller) => seller.userId === person.userId).pinSet = true; return done("seller-pin-set"); };
  }
  return base;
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
const buttons = (view) => nodes(view).filter((node) => node.type === "button");
const button = (view, label) => buttons(view).find((node) => node.props["aria-label"] === label || textOf(node).replace(/^\+\s*/, "").trim() === label);
const press = (view, label) => { const found = button(view, label); assert.ok(found, `button ${label}: ${textOf(view.tree)}`); assert.ok(!found.props.disabled, `${label} is enabled`); found.props.onClick(); view.rerender(); };
const confirmRemove = (view) => { const found = buttons(view).find((node) => node.props["data-seller-remove-confirm"] !== undefined); assert.equal(textOf(found), "Remove"); found.props.onClick(); view.rerender(); };
const toggle = (view) =>nodes(view).find((node) => node.type === "input" && node.props.role === "switch");
const pins = (view) => nodes(view).filter((node) => node.type === "input" && node.props.inputMode === "numeric");
const type = (view, index, value) => { pins(view)[index].props.onChange({ target: { value } }); view.rerender(); };
const reasons = (view) => nodes(view).filter((node) => node.type === "p" && node.props["data-field-reason"] !== undefined).map(textOf);
const has = (view, text) => textOf(view.tree).includes(text);
const posts = () => calls.filter((call) => call.method === "POST");

async function openPhone(options) {
  const base = servePhone(options);
  const view = render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {} } }, { unmount: true });
  await until(view, () => toggle(view), "89 loaded");
  return { view, base };
}

async function open82(shared, { staff = [], ...second } = {}) {
  const { deviceId } = await app.getDevice();
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, [{ userId: "u-2", name: "kofi", phone: "+233208765432", role: "salesperson", devices: [] }, ...staff]];
  routes["GET /v1/devices"] = () => [200, [
    { id: deviceId, name: "x", lastSeenAt: 3, revokedAt: null, shared: false, sellerCount: 0, users: [{ userId: "me", userName: "Ama", role: "owner" }] },
    { id: "d-2", name: "x", lastSeenAt: 2, revokedAt: null, shared, sellerCount: shared ? 2 : 0, users: [{ userId: "u-2", userName: "kofi", role: "salesperson" }], ...second }
  ]];
  const opened = [];
  const view = render({ type: app.StaffAndDevices, props: { onBack() {}, onNavigate: (route, params) => opened.push([route, params]) } });
  await until(view, () => /Kofi’s phone|Shared phone/.test(textOf(view.tree)), "82 loaded");
  const phoneRows = () => buttons(view).filter((node) => /phone/i.test(node.props["aria-label"] ?? ""));
  return { view, opened, phoneRows };
}

test("82: each phone row opens 89; only a shared phone says several people sell there", async () => {
  await signedIn("owner");
  const { view, opened, phoneRows } = await open82(true);
  assert.equal(phoneRows().length, 2);
  assert.equal(textOf(view.tree).split("Several people sell here").length - 1, 1);
  const kofi = phoneRows().find((node) => node.props["aria-label"].startsWith(t("staff.sharedPhoneName")));
  assert.match(kofi.props["aria-label"], new RegExp(`^Shared phone, ${lastIn("Kofi")}.+, Several people sell here$`));
  assert.equal(has(view, "Kofi’s phone"), false);
  kofi.props.onClick();
  assert.equal(opened[0][0], "StaffPhone");
  assert.equal(opened[0][1].staffPhone.id, "d-2");
  assert.equal(opened[0][1].staffPhone.title, "Kofi’s phone");
  assert.equal(opened[0][1].staffPhone.shared, true);
  // 83 is told that the phone it shows is shared.
  const person = () => buttons(view).find((node) => node.props["aria-label"]?.startsWith("Kofi, Salesperson"));
  person().props.onClick();
  assert.equal(opened[1][0], "StaffMember");
});

test("82 and 83: a phone that is not shared keeps the person’s name; a shared one is the Shared phone", async () => {
  await signedIn("owner");
  const { view, opened, phoneRows } = await open82(false);
  const kofi = phoneRows().find((node) => /Kofi’s phone/.test(node.props["aria-label"]));
  assert.match(kofi.props["aria-label"], /^Kofi’s phone, Kofi · Last seen /);
  assert.equal(has(view, t("staff.sharedPhoneName")), false);
  kofi.props.onClick();
  assert.equal(opened[0][1].staffPhone.shared, false);

  const staffMember = { userId: "u-2", name: "kofi", phone: "+233208765432", devices: [{ id: "d-2", lastSeenAt: Date.now() }] };
  for (const [shared, line] of [[false, /Kofi’s phone · Last seen today, \d\d:\d\d/], [true, /Shared phone · Last seen today, \d\d:\d\d/]]) {
    const member = render({ type: app.StaffMember, props: { params: { staffMember, staffPhoneShared: shared }, onBack() {}, onReturnTo() {} } });
    assert.match(textOf(member.tree), line);
    assert.equal(has(member, t("staff.sharedPhoneName")), shared);
  }
});

// A phone's `users` keeps everyone who signed in on it; the older sign-in comes first here.
const SEVERAL = {
  staff: [{ userId: "u-3", name: "esi", phone: "+233201112222", role: "salesperson", devices: [] }],
  users: [{ userId: "u-3", userName: "esi", role: "salesperson" }, { userId: "u-2", userName: "kofi", role: "salesperson" }, { userId: "me", userName: "Ama", role: "owner" }]
};
const secondRow = (phoneRows) => phoneRows().map((node) => node.props["aria-label"]).find((label) => !label.startsWith(t("staff.thisPhone")));

for (const [what, shared, extra, line] of [
  ["a shared phone names only the account in signedInUserId", true, { signedInUserId: "u-2" }, new RegExp(`^Shared phone, ${lastIn("Kofi")}[^,]+, Several people sell here$`)],
  ["a shared phone signed in as the owner says You", true, { signedInUserId: "me" }, new RegExp(`^Shared phone, ${lastIn("You")}`)],
  ["without signedInUserId (older server) the first of users", true, {}, new RegExp(`^Shared phone, ${lastIn("Esi")}`)],
  ["signedInUserId null names nobody", true, { signedInUserId: null }, /^Shared phone, Last seen /],
  ["a phone that is not shared keeps its line", false, { signedInUserId: "u-2" }, /^Kofi’s phone, Esi, Kofi, You · Last seen /]
]) {
  test(`82, several users: ${what}`, async () => {
    await signedIn("owner");
    const { phoneRows } = await open82(shared, { ...SEVERAL, ...extra });
    assert.match(secondRow(phoneRows), line);
  });
}

test("89: the heading is Shared phone while the switch is on, and the person’s phone while it is off", async () => {
  await signedIn("owner");
  const { view } = await openPhone({ shared: false });
  const heading = () => textOf(nodes(view).find((node) => node.type === "h1"));
  assert.equal(heading(), "Kofi’s phone");
  toggle(view).props.onChange();
  await until(view, () => toggle(view).props.checked && !toggle(view).props.disabled, "on");
  assert.equal(heading(), t("staff.sharedPhoneName"));
  toggle(view).props.onChange();
  await until(view, () => !toggle(view).props.checked && !toggle(view).props.disabled, "off");
  assert.equal(heading(), "Kofi’s phone");
});

test("82 and 89 without manage_staff: no phone row opens, nothing about sharing, no call for it", async () => {
  await signedIn("owner", { capabilities: app.CAPABILITIES.filter((name) => name !== "manage_staff"), limits: {}, planId: "free" });
  const { view, phoneRows } = await open82(true);
  assert.equal(phoneRows().length, 0);
  assert.equal(has(view, "Several people sell here"), false);
  calls = [];
  const phone = render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {} } });
  await settle(phone);
  assert.equal(toggle(phone), undefined);
  assert.equal(has(phone, "Add a person"), false);
  assert.deepEqual(calls, []);
});

test("89: the name, last seen, and the switch on and off", async () => {
  await signedIn("owner");
  const { view, base } = await openPhone();
  for (const line of ["Kofi’s phone", "Last seen today", SWITCH, t("sharedPhone.switchHelp"),"No one is on this phone’s list yet."]) assert.ok(has(view, line), line);
  for (const wanted of [true, false]) {
    calls = [];
    toggle(view).props.onChange();
    await until(view, () => toggle(view).props.checked === wanted && !toggle(view).props.disabled, `switched ${wanted}`);
    assert.deepEqual(posts(), [{ method: "POST", path: `${base}/shared`, body: { shared: wanted } }]);
  }
});

test("89: switch on with nobody listed shows the grey note under the list, with the signed-in name when known", async () => {
  await signedIn("owner");
  const note = (view) => nodes(view).find((node) => node.props["data-shared-empty-note"] !== undefined);
  const named = await openPhone({ shared: true });
  assert.equal(textOf(note(named.view)), "Nobody is on the list, so this phone sells as the signed-in person until you add someone.");
  const view = render({ type: app.StaffPhone, props: { params: { staffPhone: { ...PHONE, signedInName: "kofi" } }, onBack() {}, onNavigate() {} } }, { unmount: true });
  await until(view, () => toggle(view), "89 loaded again");
  assert.equal(textOf(note(view)), "Nobody is on the list, so this phone sells as Kofi until you add someone.");
  assert.match(note(view).props.className, /text-helper.*text-\[#475569\]/, "helper style (13px, wide_v2, 23 Dec 2026)");
  // Switch off, or someone on the list: no note.
  const off = await openPhone({ shared: false });
  assert.equal(note(off.view), undefined, "switch off");
  const people = await openPhone({ shared: true, sellers: [{ userId: "u-2", name: "kofi", pinSet: true }] });
  assert.equal(note(people.view), undefined, "someone is listed");
});

test("89: add a person from the salespersons not yet listed, then remove them after the question", async () => {
  await signedIn("owner");
  const { view, base } = await openPhone({ sellers: [{ userId: "u-2", name: "kofi", pinSet: true }] });
  assert.ok(button(view, "Kofi, Seller PIN set"));
  press(view, ADD);
  assert.ok(button(view, "Esi"));
  assert.equal(button(view, "Kofi"), undefined, "someone already listed is not offered");
  press(view, "Esi");
  await until(view, () => button(view, "Esi, Seller PIN not set") && has(view, "Esi was added to this phone."), "added");
  assert.deepEqual(posts(), [{ method: "POST", path: `${base}/sellers`, body: { userId: "u-3" } }]);
  await until(view, () => !button(view, "Esi, Seller PIN not set").props.disabled, "ready");
  assert.equal(button(view, "Remove Esi"), undefined, "a phone row has no Remove of its own");

  calls = [];
  press(view, "Esi, Seller PIN not set");
  press(view, REMOVE);
  assert.ok(has(view, "Remove Esi from this phone? Their earlier sales stay."));
  press(view, "Cancel");
  assert.deepEqual(posts(), []);
  press(view, "Esi, Seller PIN not set");
  press(view, REMOVE);
  confirmRemove(view);
  await until(view, () => has(view, "Esi was removed from this phone.") && !button(view, "Esi, Seller PIN not set"), "removed");
  assert.deepEqual(posts(), [{ method: "POST", path: `${base}/sellers/u-3/remove`, body: undefined }]);
});

test("88 owner sets: one hint at a time, disabled until both match, sent once and not kept", async () => {
  await signedIn("owner");
  const { view, base } = await openPhone({ shared: true, sellers: [{ userId: "u-2", name: "kofi", pinSet: false }] });
  press(view, "Kofi, Seller PIN not set");
  assert.ok(has(view, "Set a seller PIN for Kofi"));
  const save = () => button(view, "Save PIN");
  assert.equal(save().props.disabled, true);
  assert.deepEqual(reasons(view), ["Type a 4-digit PIN."]);
  type(view, 0, "93179");
  assert.equal(pins(view)[0].props.value, "9317", "four digits at most");
  assert.deepEqual(reasons(view), ["Type the PIN again."]);
  type(view, 1, "9318");
  assert.deepEqual(reasons(view), ["The two PINs do not match."]);
  assert.equal(save().props.disabled, true);
  type(view, 1, "9317");
  assert.deepEqual(reasons(view), []);
  assert.equal(save().props.disabled, false);
  nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await until(view, () => button(view, "Kofi, Seller PIN set") && has(view, "Seller PIN set for Kofi."), "saved");
  assert.deepEqual(posts(), [{ method: "POST", path: `${base}/sellers/u-2/pin`, body: { pin: "9317" } }]);
  assert.equal(pins(view).length, 0, "the sheet is closed");
  const kept = JSON.stringify([await app.appDb.meta.toArray(), await app.appDb.settings.toArray()]);
  assert.equal(kept.includes("9317"), false);
  await until(view, () => !button(view, "Kofi, Seller PIN set").props.disabled, "ready");
  press(view, "Kofi, Seller PIN set");
  assert.deepEqual(pins(view).map((input) => input.props.value), ["", ""], "opened again it is empty");
});

test("89 offline: the line, with every control that changes the phone off", async () => {
  await signedIn("owner");
  setOnline(false);
  servePhone();
  const never = render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {} } });
  await settle(never);
  assert.ok(has(never, OFFLINE));
  assert.equal(toggle(never), undefined);
  assert.deepEqual(calls, []);

  // Gone offline after it loaded: the same line, and the controls are off.
  setOnline(true);
  const listeners = [];
  const added = globalThis.window.addEventListener;
  globalThis.window.addEventListener = (type, listener) => { if (type === "offline") listeners.push(listener); };
  try {
    const { view } = await openPhone({ sellers: [{ userId: "u-2", name: "kofi", pinSet: true }] });
    assert.equal(has(view, OFFLINE), false);
    setOnline(false);
    for (const listener of listeners) listener();
    await until(view, () => has(view, OFFLINE), "offline");
    assert.equal(toggle(view).props.disabled, true);
    for (const label of ["Kofi, Seller PIN set", ADD])assert.equal(button(view, label).props.disabled, true, label);
  } finally {
    globalThis.window.addEventListener = added;
  }
});

test("89: a plan refusal is the amber notice; switching off and removing still work", async () => {
  await signedIn("owner");
  const contract = fixture("errors/not_in_plan");
  const { view, base } = await openPhone({ shared: false, sellers: [{ userId: "u-2", name: "kofi", pinSet: true }] });
  routes[`POST ${base}/sellers`] = () => [contract.status, contract.response];
  press(view, ADD);
  press(view, "Esi");
  const notice = () => nodes(view).find((node) => node.props?.["data-plan-limit-notice"] !== undefined);
  await until(view, notice, "the notice");
  assert.equal(textOf(notice()), "Your plan does not include this.");
  assert.notEqual(notice().props["data-amber-notice"], undefined);
  assert.equal(button(view, ADD).props.disabled, true);
  assert.equal(button(view, ADD).props["aria-describedby"], notice().props.id);
  assert.equal(toggle(view).props.disabled, true, "cannot be switched on");
  // The phone row still opens 88, as Remove is there: Save PIN is off and says why.
  press(view, "Kofi, Seller PIN set");
  type(view, 0, "9317");
  type(view, 1, "9317");
  assert.equal(button(view, "Save PIN").props.disabled, true);
  assert.deepEqual(reasons(view), ["Your plan does not include this."]);
  press(view, REMOVE);
  confirmRemove(view);
  await until(view, () => has(view, "Kofi was removed from this phone."), "removed on any plan");

  server.shared = true;
  const again = await openPhone({ shared: true });
  routes[`POST ${base}/sellers`] = () => [contract.status, contract.response];
  press(again.view, ADD);
  press(again.view, "Esi");
  await until(again.view, () => has(again.view, "Your plan does not include this."), "the notice again");
  assert.equal(toggle(again.view).props.disabled, false, "can be switched off");
  toggle(again.view).props.onChange();
  await until(again.view, () => toggle(again.view).props.checked === false, "switched off");
});

test("89: a phone with no salesperson signed in says so", async () => {
  await signedIn("owner");
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, []];
  const view = render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {} } });
  await until(view, () => has(view, t("sharedPhone.noSalesperson")), "the line");
  assert.equal(toggle(view), undefined);
});

// Remove this phone (89, owner, new 6 Dec 2026): a danger text button at the bottom, a question, then
// POST /devices/{id}/remove and back to 82 with "Phone removed".
const REMOVE_PHONE = "Remove this phone";
const removeOpen = (view) => nodes(view).find((node) => node.type === "button" && node.props["data-phone-remove-open"] !== undefined);
const removeConfirmButton = (view) => nodes(view).find((node) => node.type === "button" && node.props["data-phone-remove-confirm"] !== undefined);
async function openPhoneWith(params, onReturnTo = () => {}) {
  const base = servePhone();
  const view = render({ type: app.StaffPhone, props: { params: { staffPhone: params }, onBack() {}, onNavigate() {}, onReturnTo } }, { unmount: true });
  await until(view, () => toggle(view), "89 loaded");
  return { view, base };
}

test("89 Remove this phone: there for the owner on another phone, not on This phone", async () => {
  await signedIn("owner");
  const { view } = await openPhoneWith(PHONE);
  assert.equal(textOf(removeOpen(view)), REMOVE_PHONE);
  // The same outlined danger button as Remove {name} on 83.
  assert.equal(removeOpen(view).props["data-look"], "danger");
  assert.match(removeOpen(view).props.className, /border-status-red/);
  const own = await openPhoneWith({ ...PHONE, thisOne: true, title: "This phone" });
  assert.equal(removeOpen(own.view), undefined);
});

test("89 Remove this phone: not for someone without manage_staff", async () => {
  await signedIn("owner", { capabilities: app.CAPABILITIES.filter((name) => name !== "manage_staff"), limits: {}, planId: "free" });
  servePhone();
  const seller = render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {} } });
  await settle(seller);
  assert.equal(removeOpen(seller), undefined);
});

test("89 Remove this phone: the question, Cancel keeps it, Remove phone posts once and returns to 82 with the notice", async () => {
  await signedIn("owner");
  const returned = [];
  const { view } = await openPhoneWith(PHONE, (...args) => returned.push(args));
  routes["POST /v1/devices/d-2/remove"] = () => [fixture("device-remove").status, null];
  calls = [];
  removeOpen(view).props.onClick();
  view.rerender();
  assert.ok(has(view, "Remove this phone?"));
  assert.ok(has(view, "It will stop working with"));
  assert.ok(has(view, "Sales it has not sent yet stay on the phone and cannot be sent. Past sales stay in your records."));
  assert.equal(textOf(removeConfirmButton(view)), "Remove phone");
  assert.match(removeConfirmButton(view).props.className, /status-red/);
  press(view, "Cancel");
  assert.deepEqual(posts(), []);
  removeOpen(view).props.onClick();
  view.rerender();
  removeConfirmButton(view).props.onClick();
  await until(view, () => returned.length === 1, "returned");
  assert.deepEqual(posts(), [{ method: "POST", path: "/v1/devices/d-2/remove", body: undefined }]);
  assert.deepEqual(returned[0], ["StaffAndDevices", { staffNotice: "Phone removed", staffAdded: false }]);
});

test("89 Remove this phone: offline it is disabled and points at the reason", async () => {
  await signedIn("owner");
  setOnline(false);
  servePhone();
  const view = render({ type: app.StaffPhone, props: { params: { staffPhone: PHONE }, onBack() {}, onNavigate() {}, onReturnTo() {} } });
  await settle(view);
  assert.equal(removeOpen(view).props.disabled, true);
  assert.ok(has(view, OFFLINE));
  const reason = removeOpen(view).props["aria-describedby"];
  assert.ok(nodes(view).some((node) => node.props?.id === reason && textOf(node).includes(OFFLINE)), "the reason is on the page");
  assert.deepEqual(calls, []);
});

test("89 Remove this phone: 409 device_in_other_shops says so, a plain failure says try again, nothing leaves", async () => {
  await signedIn("owner");
  for (const [status, error, line] of [[409, fixture("errors/device_in_other_shops").response.error, t("sharedPhone.otherShops")], [500, "failed", t("sharedPhone.removePhoneFailed")]]) {
    const returned = [];
    const { view } = await openPhoneWith(PHONE, (...args) => returned.push(args));
    routes["POST /v1/devices/d-2/remove"] = () => [status, { error }];
    removeOpen(view).props.onClick();
    view.rerender();
    removeConfirmButton(view).props.onClick();
    await until(view, () => has(view, line), `${status}: ${line}`);
    assert.equal(has(view, "Remove this phone?"), false, "the question is closed");
    assert.deepEqual(returned, []);
  }
  assert.equal(t("sharedPhone.otherShops"), "Someone from another owner’s shop used this phone, so it cannot be removed here.");
});

test("82 and 89: a blocked phone says Blocked in place of Last seen", async () => {
  await signedIn("owner");
  const { phoneRows } = await open82(false, { revokedAt: 5 });
  const row = phoneRows().find((node) => node.props["aria-label"].startsWith("Kofi"));
  assert.match(row.props["aria-label"], /· Blocked/);
  assert.doesNotMatch(row.props["aria-label"], /Last seen/);
  const { view } = await openPhoneWith({ ...PHONE, blocked: true });
  assert.equal(textOf(nodes(view).find((node) => node.props["data-phone-seen"] !== undefined)), "Blocked");
});
