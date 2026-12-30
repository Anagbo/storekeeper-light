import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// PIN and staff validation hints (4 Dec 2026): a disabled button says why (78, 84, 83), 78 has a way
// out, phones are named after their person (82, 83), a salesperson's Settings read "Account", and the
// added line has a tick and fades.
const SAME = "Choose a PIN that is different from your temporary PIN.";
const MISMATCH = "The two new PINs do not match.";
let app;
let routes;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/staffHintsEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== app.appDb.name) await Dexie.delete(name);
  for (const table of app.appDb.tables) await table.clear();
  app.resetAuthMemory();
  routes = {};
  app.setAuthFetch(async (url, init) => {
    const path = new globalThis.URL(url).pathname;
    const [status, reply] = routes[`${init.method} ${path}`]?.() ?? [404, { error: "not_found" }];
    return { ok: status < 300, status, text: async () => JSON.stringify(reply) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
});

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
const pins = (view) => nodes(view).filter((node) => node.type === "input" && node.props.inputMode === "numeric");
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
const reasons = (view) => nodes(view).filter((node) => node.type === "p" && node.props["data-field-reason"] !== undefined).map(textOf);
const button = (view, label) => nodes(view).find((node) => node.type === "button" && textOf(node) === label);

async function signedIn(role, extra = {}) {
  const shopId = app.currentShopId();
  await app.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId], phone: "+233244123456", ...extra });
  await app.rememberShopAccounts([shopId], { userId: "me", role }, { replace: true });
  await app.loadAuth();
  routes["POST /v1/auth/refresh"] = () => [200, { accessToken: "a", refreshToken: "r", accessExpiresAt: Date.now() + 900_000, refreshExpiresAt: Date.now() + 86_400_000, userId: "me", role, shopIds: [shopId] }];
  return shopId;
}

test("78: the temporary PIN again as the new PIN says why Save my PIN is off", async () => {
  app.holdTemporaryPin("305718");
  const view = render({ type: app.ChoosePin, props: { params: { phone: "0244123456" }, onBack() {}, onSignedIn() {} } });
  type(view, pins(view)[0], "30571");
  assert.deepEqual(reasons(view), [], "nothing while the new PIN is still being typed");
  type(view, pins(view)[0], "305718");
  type(view, pins(view)[1], "305718");
  assert.deepEqual(reasons(view), [SAME]);
  assert.equal(button(view, "Save my PIN").props.disabled, true);
  type(view, pins(view)[0], "860241");
  assert.deepEqual(reasons(view), [MISMATCH]);
  type(view, pins(view)[1], "86024");
  assert.deepEqual(reasons(view), [], "the confirm box is not full yet");
  type(view, pins(view)[1], "860241");
  assert.deepEqual(reasons(view), []);
  assert.equal(button(view, "Save my PIN").props.disabled, false);
});

test("78: one reason at a time: the PINs differ first, then the temporary PIN", () => {
  app.holdTemporaryPin("305718");
  const view = render({ type: app.ChoosePin, props: { params: {}, onBack() {}, onSignedIn() {} } });
  type(view, pins(view)[0], "305718");
  type(view, pins(view)[1], "860241");
  assert.deepEqual(reasons(view), [MISMATCH], "both apply: only the mismatch");
  type(view, pins(view)[1], "305718");
  assert.deepEqual(reasons(view), [SAME]);
});

test("78: Back when there is a screen behind; Sign out when there is none", () => {
  let back = 0;
  const view = render({ type: app.ChoosePin, props: { params: {}, onBack: () => { back += 1; }, onSignedIn() {} } });
  assert.equal(button(view, "Sign out"), undefined);
  const backButton = nodes(view).find((node) => typeof node.type === "function" && node.type.name === "PosBackButton");
  backButton.props.onClick();
  assert.equal(back, 1);
  const root = render({ type: app.ChoosePin, props: { params: {}, onSignedIn() {} } });
  assert.ok(button(root, "Sign out"));
  assert.equal(nodes(root).some((node) => typeof node.type === "function" && node.type.name === "PosBackButton"), false);
});

test("77: two different new PINs say why Set new PIN is off, once the second box is full", () => {
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  type(view, pins(view)[0], "860241");
  type(view, pins(view)[1], "86024");
  assert.deepEqual(reasons(view), [], "the second box is not full yet");
  type(view, pins(view)[1], "860242");
  assert.deepEqual(reasons(view), [MISMATCH]);
  assert.equal(button(view, "Set new PIN").props.disabled, true);
  type(view, pins(view)[1], "860241");
  assert.deepEqual(reasons(view), []);
});

test("77: a short recovery code says why Set new PIN is off, once both PINs match", () => {
  const SHORT = "The recovery code must be 12 letters and digits.";
  const view = render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {} } });
  const code = () => nodes(view).find((node) => node.type === "input" && node.props.autoCapitalize === "characters");
  const typeCode = (value) => { const field = nodes(view).find((node) => typeof node.type === "function" && node.type.name === "RecoveryCodeField"); field.props.onChange(value); view.rerender(); };
  typeCode("EM8S-WXS5-5GE");
  assert.deepEqual(reasons(view), [], "nothing before the PINs");
  type(view, pins(view)[0], "860241");
  type(view, pins(view)[1], "860242");
  assert.deepEqual(reasons(view), [MISMATCH], "one reason at a time");
  type(view, pins(view)[1], "860241");
  assert.deepEqual(reasons(view), [SHORT]);
  assert.equal(button(view, "Set new PIN").props.disabled, true);
  typeCode("EM8S-WXS5-5GEY");
  assert.equal(code().props.value, "EM8S-WXS5-5GEY");
  assert.deepEqual(reasons(view), []);
  typeCode("");
  assert.deepEqual(reasons(view), [], "an empty code box shows itself");
});

test("84: a missing name or phone and a short temporary PIN each have a reason", () => {
  const view = render({ type: app.AddSalesperson, props: { onBack() {}, onReturnTo() {} } });
  const input = (match) => nodes(view).find((node) => node.type === "input" && match(node.props));
  const name = () => input((props) => props.type !== "tel" && props.inputMode !== "numeric");
  const phone = () => input((props) => props.type === "tel");
  assert.deepEqual(reasons(view), [], "an empty form says nothing");
  type(view, pins(view)[0], "305718");
  assert.deepEqual(reasons(view), ["Enter their name."]);
  type(view, name(), "   ");
  assert.deepEqual(reasons(view), ["Enter their name."], "spaces are not a name");
  type(view, name(), "Kofi");
  assert.deepEqual(reasons(view), ["Enter their phone number."]);
  type(view, phone(), "0208765432");
  assert.deepEqual(reasons(view), []);
  type(view, pins(view)[0], "3057");
  assert.deepEqual(reasons(view), ["The temporary PIN must be 6 digits."]);
});

test("82 and 83: phones are named after their person; the owner's others are Your other phone", async () => {
  const shopId = await signedIn("owner", { name: "Ama" });
  const { deviceId } = await app.getDevice();
  const kofi = { userId: "u-2", name: "kofi", phone: "+233208765432", role: "salesperson", devices: [{ id: "d-2", name: "StoreKeeper phone", lastSeenAt: 2, revokedAt: null }] };
  const mine = [{ userId: "me", userName: "Ama", role: "owner" }];
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, [kofi]];
  routes["GET /v1/devices"] = () => [200, [
    { id: deviceId, name: "StoreKeeper phone", lastSeenAt: 3, revokedAt: null, users: mine },
    { id: "d-2", name: "StoreKeeper phone", lastSeenAt: 2, revokedAt: null, users: [{ userId: "u-2", userName: "kofi", role: "salesperson" }] },
    { id: "d-3", name: "StoreKeeper phone", lastSeenAt: 1, revokedAt: null, users: mine }
  ]];
  const view = render({ type: app.StaffAndDevices, props: { onBack() {}, onNavigate() {} } });
  await until(view, () => /This phone/.test(textOf(view.tree)), "82 loaded");
  const text = textOf(view.tree);
  for (const seen of [/Kofi’s phone/, /Your other phone/, /This one/]) assert.match(text, seen);
  assert.doesNotMatch(text, /StoreKeeper phone/);
  const member = render({ type: app.StaffMember, props: { params: { staffMember: kofi }, onBack() {}, onReturnTo() {} } });
  assert.match(textOf(member.tree), /Kofi’s phone · Last seen/);
});

test("82: the owner who may only look is no salesperson; his phone is listed under his name with his role word", async () => {
  const shopId = await signedIn("owner", { name: "Ama" });
  const { deviceId } = await app.getDevice();
  const kojo = { userId: "v-1", name: "kojo", phone: "+233208765432", role: "viewer", devices: [] };
  const kofi = { userId: "u-2", name: "kofi", phone: "+233208765433", role: "salesperson", devices: [] };
  const user = ({ userId, name, role }) => ({ userId, userName: name, role });
  const phonesOf = (...others) => [
    { id: deviceId, name: "StoreKeeper phone", lastSeenAt: 3, revokedAt: null, users: [{ userId: "me", userName: "Ama", role: "owner" }] },
    ...others.map((person, index) => ({ id: `d-${index}`, name: "StoreKeeper phone", lastSeenAt: 2 - index, revokedAt: null, users: [user(person)] }))
  ];
  async function page(staff, phones) {
    routes[`GET /v1/shops/${shopId}/staff`] = () => [200, staff];
    routes["GET /v1/devices"] = () => [200, phones];
    const view = render({ type: app.StaffAndDevices, props: { onBack() {}, onNavigate() {} } });
    await until(view, () => /This phone/.test(textOf(view.tree)), "82 loaded");
    return nodes(view).filter((node) => node.props?.["data-staff-row"] !== undefined).map(textOf);
  }
  // On the staff list or only on the list of phones: the same.
  for (const staff of [[kojo, kofi], [kofi]]) {
    const rows = await page(staff, phonesOf(kojo, kofi));
    assert.equal(rows.filter((row) => /Salesperson/.test(row)).length, 1, rows.join(" | "));
    assert.equal(rows.some((row) => /^Kojo.*Salesperson/.test(row)), false);
    const his = rows.filter((row) => /Kojo’s phone/.test(row));
    assert.equal(his.length, 1, rows.join(" | "));
    assert.match(his[0], /Owner \(view only\)$/);
    assert.equal(rows.filter((row) => /Owner \(view only\)/.test(row)).length, 1);
    assert.equal(rows.some((row) => /Your other phone/.test(row)), false);
  }
  // The words for an empty staff list stay when he is the only other person.
  const alone = render({ type: app.StaffAndDevices, props: { onBack() {}, onNavigate() {} } });
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, [kojo]];
  routes["GET /v1/devices"] = () => [200, phonesOf(kojo)];
  await until(alone, () => /This phone/.test(textOf(alone.tree)), "82 loaded");
  assert.ok(nodes(alone).some((node) => node.props?.["data-empty-hint"] !== undefined), "nobody to sell yet");
});

test("82: the added line has a tick and, once faded, is for screen readers only", async () => {
  const shopId = await signedIn("owner");
  routes[`GET /v1/shops/${shopId}/staff`] = () => [200, []];
  routes["GET /v1/devices"] = () => [200, []];
  const view = render({ type: app.StaffAndDevices, props: { params: { staffNotice: "Esi was added.", staffAdded: true }, onBack() {}, onNavigate() {} } });
  const notice = () => nodes(view).find((node) => node.type === "p" && node.props["data-staff-notice"] !== undefined);
  await until(view, notice, "the notice");
  assert.equal(notice().props.role, "status");
  assert.match(notice().props.className, /pos-notice-fade/);
  assert.ok(nodes(view).some((node) => node.props?.["data-staff-tick"] !== undefined), "the tick");
  notice().props.onAnimationEnd();
  view.rerender();
  assert.equal(notice().props.className, "sr-only");
  assert.equal(textOf(notice()), "Esi was added.");
});

for (const [name, line] of [["kofi boateng", "Signed in as Kofi boateng · Salesperson"], ["", "Signed in · Salesperson"]]) {
  test(`47 salesperson${name ? "" : " without a kept name"}: the Account card, name and role, no phone number`, async () => {
    await signedIn("salesperson", { name });
    const view = render({ type: app.SettingsProfitTools, props: { shopName: "My shop", onBack() {}, onNavigate() {} } });
    await until(view, () => /Sign out/.test(textOf(view.tree)), "the account rows");
    const titles = nodes(view).filter((node) => node.type?.name === "SettingsGroup").map((node) => node.props.title);
    assert.deepEqual(titles, ["Account"]);
    const text = textOf(view.tree);
    assert.ok(text.toLowerCase().includes(line.toLowerCase()), text);
    assert.doesNotMatch(text, /024 412 3456/);
  });
}
