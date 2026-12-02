import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { login, logout, refresh, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { currentRole, isOwner, roleFor } from "../src/sync/role.js";

// The one role check (src/sync/role.js).

let shopId;

function replyWith(role, extra = {}) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role, shopIds: [shopId], ...extra })
  }));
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
  // The one person this phone belongs to (src/db/shopOpener.js).
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
});
afterEach(() => resetAuthMemory());

test("role: the four cases", () => {
  const signedIn = (role) => ({ state: "signedIn", role, shopIds: ["s"] });
  const signedOut = { state: "signedOut", role: null, shopIds: [] };
  assert.equal(roleFor({ auth: signedOut, shopId: "s", account: null }), "owner", "never signed in");
  for (const role of ["owner", "salesperson"]) {
    assert.equal(roleFor({ auth: signedIn(role), shopId: "s", account: null }), role, "signed in, known role");
    assert.equal(roleFor({ auth: signedOut, shopId: "s", account: { role } }), role, "signed out, the last role");
  }
  for (const role of [null, undefined, "admin"]) {
    assert.equal(roleFor({ auth: signedIn(role), shopId: "s", account: null }), "salesperson", "signed in, unknown role");
    assert.equal(roleFor({ auth: signedOut, shopId: "s", account: { role } }), "salesperson", "signed out, unknown role");
  }
});

test("role: a local-only shop stays the owner's when someone signs in to another shop on this phone", async () => {
  await signInAs("salesperson", { shopIds: ["another-shop"] });
  assert.equal(isOwner(), true);
});

test("role: never signed in is the owner; a salesperson stays one through sign-out and restart", async () => {
  assert.equal(isOwner(), true);
  await signInAs("salesperson");
  assert.equal(isOwner(), false);
  await restart();
  assert.equal(isOwner(), false, "restarted while signed in, before the session is read");
  await logout();
  assert.equal(isOwner(), false, "signed out");
  await restart();
  assert.equal(isOwner(), false, "restarted while signed out");
});

test("role: only the next sign-in replaces the kept role; a refresh does not", async () => {
  await signInAs("owner");
  replyWith("salesperson");
  await refresh();
  await logout();
  assert.equal(currentRole(), "owner");
  await signInAs("salesperson");
  await logout();
  assert.equal(currentRole(), "salesperson");
  await signInAs("owner");
  await logout();
  assert.equal(currentRole(), "owner");
});

test("role: a phone signed in before roles were kept reads its session; signed out before, the role is unknown", async () => {
  await appDb.meta.put({ key: "auth", refreshToken: "r", userId: "u", role: "salesperson", shopIds: [shopId] });
  await restart();
  assert.equal(currentRole(), "salesperson");
  await appDb.meta.put({ key: "auth", phone: "", name: "" });
  await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
  await restart();
  assert.equal(currentRole(), "salesperson");
});

test("role: no screen reads a role by itself", () => {
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : /\.jsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
  const allowed = new Set(["src/sync/auth.js", "src/sync/role.js", "src/db/shopAccounts.js"]);
  const found = files("src").map((file) => relative(".", file).replaceAll("\\", "/"))
    .filter((file) => !allowed.has(file) && /\.role\b|["']salesperson["']/.test(readFileSync(file, "utf8")));
  assert.deepEqual(found, []);
});
