import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { currentShopDatabase } from "../src/db/db.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { rememberShopAccounts, shopAccount } from "../src/db/shopAccounts.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { readSetupFacts } from "../src/pos/setupChecklist.js";
import { isSalespersonOf } from "../src/pos/staff.js";
import { keepStaffNames, rememberedStaffNames } from "../src/pos/staffNames.js";
import { notYetListed } from "../src/pos/staffPhone.js";
import { ApiError, changePin, KNOWN_ROLES, login, logout, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { capabilitiesHeld, SALESPERSON_CAPABILITIES, VIEWER_CAPABILITIES } from "../src/sync/capabilities.js";
import { can, currentRole, isOwner, isViewer, ownerChoosesPin, pinChangeRoleParams, roleFor } from "../src/sync/role.js";
import { isSharedPhone, refreshSellerList, writeStoredSellers } from "../src/sync/sellerList.js";

// The owner who may only look: role viewer (rules_global.view_only_owner, 30 Dec 2026).
const contract = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const ALL = contract.capabilities;
const NEW_RIGHTS = ["view_all_shops", "view_changes", "manage_viewers", "upload_stock"];
const OLD_SERVER_OWNER = ALL.filter((name) => !NEW_RIGHTS.includes(name));
const held = () => ALL.filter((name) => can(name));

let shopId;
let sent;

function replyWith(role, extra = {}) {
  sent = [];
  setAuthFetch(async (url, init) => {
    sent.push({ path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : null });
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds: [shopId], ...extra })
    };
  });
}

async function signInAs(role, extra) {
  replyWith(role, extra);
  await login({ phone: "0244123456", pin: "482913" });
}

async function restart() {
  await closeShop();
  resetAuthMemory();
  await startShops();
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
});
afterEach(() => resetAuthMemory());

test("viewer: he signs in, and is neither the owner nor a salesperson", async () => {
  await signInAs("viewer", { capabilities: contract.roles.viewer, limits: {}, planId: "pilot" });
  assert.equal(currentRole(), "viewer");
  assert.equal(isViewer(), true);
  assert.equal(isOwner(), false);
  assert.deepEqual(held(), ALL.filter((name) => contract.roles.viewer.includes(name)));
});

test("viewer: any other unknown role is refused as before, and nothing of it is kept", async () => {
  for (const role of ["admin", "Viewer", "", null, undefined]) {
    await assert.rejects(signInAs(role), (error) => error instanceof ApiError && error.code === "no_tokens", String(role));
    assert.equal(await appDb.meta.get("auth"), undefined, String(role));
  }
});

test("viewer: sign-in and change of PIN tell the server the roles this app knows", async () => {
  await signInAs("viewer");
  assert.equal(sent[0].path, "/v1/auth/login");
  assert.deepEqual(sent[0].body.knownRoles, ["owner", "salesperson", "viewer"]);
  await changePin({ phone: "0244123456", pin: "482913", newPin: "719305" });
  assert.equal(sent.at(-1).path, "/v1/auth/change-pin");
  assert.deepEqual(sent.at(-1).body.knownRoles, [...KNOWN_ROLES]);
});

test("viewer: without a list he only looks, never sells; also signed out and after a restart", async () => {
  await signInAs("viewer");
  const looks = ALL.filter((name) => VIEWER_CAPABILITIES.includes(name));
  assert.equal(looks.length, 9);
  assert.deepEqual(held(), looks, "signed in");
  assert.equal(can("sell"), false);
  await restart();
  assert.deepEqual(held(), looks, "after a restart");
  await logout();
  assert.equal(currentRole(), "viewer", "signed out he is still not a salesperson");
  assert.deepEqual(held(), looks, "signed out");
  await restart();
  assert.deepEqual(held(), looks, "signed out, after a restart");
  // Locked, only what a salesperson has AND he has is left: nothing to sell or save with.
  assert.deepEqual(looks.filter((name) => SALESPERSON_CAPABILITIES.includes(name)), ["view_today", "view_owed", "view_items"]);
});

test("viewer: a wrong list gives him nothing that changes data", async () => {
  await signInAs("viewer", { capabilities: [...contract.roles.viewer, "sell", "edit_items", "take_debt_payment"], limits: {}, planId: "pilot" });
  assert.deepEqual(held(), ALL.filter((name) => contract.roles.viewer.includes(name)));
  // A plan without profit still takes it away.
  await signInAs("viewer", { capabilities: contract.roles.viewer.filter((name) => name !== "view_profit"), limits: {}, planId: "free" });
  assert.equal(can("view_profit"), false);
  assert.equal(can("view_reports"), true);
});

test("viewer: a salesperson's or owner's account made view only has no old right left after signing out", async () => {
  await signInAs("salesperson", { capabilities: contract.roles.salesperson, limits: {}, planId: "pilot" });
  assert.equal(can("sell"), true);
  replyWith("viewer");
  await refresh();
  assert.equal(can("sell"), false);
  await logout();
  assert.equal(shopAccount(shopId).role, "viewer");
  assert.equal(can("sell"), false);
  // An owner and a salesperson keep what they had: a refresh does not touch the kept role between those two.
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "salesperson" });
  assert.equal(shopAccount(shopId).role, "owner");
});

test("viewer: in a parked shop and in a shop never signed in to, the role is the one of that shop", () => {
  const auth = { state: "signedIn", role: "viewer", shopIds: ["s"] };
  assert.equal(roleFor({ auth, shopId: "s", account: null }), "viewer");
  assert.equal(roleFor({ auth, shopId: "local", account: null }), "owner", "a shop only on this phone is nobody's account");
  assert.equal(roleFor({ auth, shopId: "local", account: null, parked: true }), "viewer");
  assert.equal(roleFor({ auth: { state: "signedOut" }, shopId: "s", account: { userId: "u", role: null } }), "salesperson", "a role never learned, as before");
});

test("viewer: 78 takes his role from the reply, and he is not told he is the owner who sets the shop up", () => {
  assert.deepEqual(pinChangeRoleParams({ body: { role: "viewer" } }), { role: "viewer" });
  assert.deepEqual(pinChangeRoleParams({ body: { role: "admin" } }), {});
  assert.equal(ownerChoosesPin({ role: "viewer" }, "0244123456"), false);
});

test("viewer: a list from an old server: an owner keeps Upload stock and All shops", async () => {
  await signInAs("owner", { capabilities: OLD_SERVER_OWNER, limits: {}, planId: "pilot" });
  assert.equal(can("upload_stock"), true);
  assert.equal(can("view_all_shops"), true);
  assert.equal(can("view_changes"), false);
  assert.equal(can("manage_viewers"), false);
  await logout();
  assert.equal(can("upload_stock"), true, "signed out, from the kept list");
  // Each follows its own old right.
  await signInAs("owner", { capabilities: OLD_SERVER_OWNER.filter((name) => name !== "edit_items"), limits: {}, planId: "x" });
  assert.deepEqual([can("upload_stock"), can("view_all_shops")], [false, true]);
  await signInAs("owner", { capabilities: OLD_SERVER_OWNER.filter((name) => name !== "manage_shops"), limits: {}, planId: "x" });
  assert.deepEqual([can("upload_stock"), can("view_all_shops")], [true, false]);
});

test("viewer: a list from the new server is taken as it is, and only an owner's old list is filled in", async () => {
  await signInAs("owner", { capabilities: [...OLD_SERVER_OWNER, "view_all_shops"], limits: {}, planId: "later" });
  assert.equal(can("upload_stock"), false, "the new server left it out on purpose");
  const seller = Object.freeze([...contract.roles.salesperson]);
  assert.equal(capabilitiesHeld("salesperson", seller), seller);
  assert.equal(capabilitiesHeld(null, seller), seller);
  await signInAs("salesperson", { capabilities: [...contract.roles.salesperson, "edit_items", "manage_shops"], limits: {}, planId: "x" });
  assert.deepEqual([can("upload_stock"), can("view_all_shops")], [false, false]);
  // The same array for the same list on every call: a screen that listens to it is not redrawn for nothing.
  const old = [...OLD_SERVER_OWNER];
  assert.equal(capabilitiesHeld("owner", old), capabilitiesHeld("owner", old));
  assert.equal(capabilitiesHeld("viewer", old), capabilitiesHeld("viewer", old));
});

test("viewer: on the owner's phone he is not counted, listed or offered as a salesperson", async () => {
  const staff = [
    { userId: "u-1", name: "Ama", role: "owner" }, { userId: "v-1", name: "Kojo", role: "viewer" }, { userId: "s-1", name: "Esi", role: "salesperson" }
  ];
  assert.deepEqual(staff.filter((person) => isSalespersonOf(person, "u-1")).map(({ userId }) => userId), ["s-1"]);
  assert.deepEqual(notYetListed(staff, [], "u-1").map(({ userId }) => userId), ["s-1"], "nobody to add to a shared phone");
  await signInAs("owner");
  await keepStaffNames(staff.slice(0, 2));
  assert.equal((await readSetupFacts(shopId)).salespersonCount, 0, "the setup card: no salesperson yet");
  assert.deepEqual([...(await rememberedStaffNames()).keys()], ["u-1"], "one seller, so no Sold by tags");
  await keepStaffNames(staff);
  assert.equal((await readSetupFacts(shopId)).salespersonCount, 1);
});

test("viewer: nobody is asked who is selling on his phone, and the server is not asked for a seller list", async () => {
  await signInAs("salesperson");
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [{ userId: "s-1", name: "Esi", pinSet: false }] });
  assert.equal(isSharedPhone(shopId), true);
  await signInAs("viewer");
  assert.equal(isSharedPhone(shopId), false);
  let asked = 0;
  assert.deepEqual(await refreshSellerList(shopId, { fetchSellers: async () => { asked += 1; return { shared: false }; } }), { skipped: true });
  assert.equal(asked, 0);
  await logout();
  assert.equal(isSharedPhone(shopId), false, "signed out");
});
