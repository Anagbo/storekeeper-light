import "fake-indexeddb/auto";
import Dexie, { liveQuery } from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { SHOP_SETTING_KEYS } from "../src/db/preferences.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { getShopLooks, NO_LOOKS, setShopLook } from "../src/db/shopLooks.js";
import { closeShop, getShopRecord, saveShopName, startShops } from "../src/db/shops.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { resetOwnerLockMemory, setLockPin, unlock } from "../src/sync/ownerLock.js";
import { planRefusalOf } from "../src/sync/planRefusal.js";
import { applyPullPage } from "../src/sync/pull.js";
import { thingToWire } from "../src/sync/wire.js";
import { PALETTES } from "../src/theme/palettes.js";
import { resolvePaletteKey } from "../src/theme/resolvePalette.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { loadJsx, setLiveQuery } from "./helpers/renderJsx.js";
import { waitFor } from "./helpers/waitFor.js";

// rules_global.looks_setting: the shop's two looks, appPalette and exportLook, on the shop record. No screen yet.
const contract = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const ALL = contract.capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));
const file = (backup) => ({ text: async () => JSON.stringify(backup) });

let shopId;

const accountIs = (role, capabilities = ALL) =>
  rememberShopAccounts([shopId], { userId: "u-1", role, capabilities, limits: {}, planCapabilities: ALL, planId: "any" }, { replace: true });

async function freshPhone() {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetOwnerLockMemory();
  shopId = (await startShops()).id;
}

// Refused, with nothing written and nothing waiting to be sent.
async function refused([kind, key], error) {
  const read = async () => [await getShopRecord(), await db.outbox.toArray()];
  const before = await read();
  await assert.rejects(setShopLook(kind, key), error);
  assert.deepEqual(await read(), before, "nothing written");
}

beforeEach(freshPhone);
afterEach(() => resetAuthMemory());

test("looks: written on the shop record, each on its own, and read back; null and an empty text clear as null", async () => {
  await accountIs("owner");
  assert.deepEqual(await getShopLooks(), { appPalette: null, exportLook: null });
  await setShopLook("palette", "mint");
  assert.deepEqual(await getShopLooks(), { appPalette: "mint", exportLook: null });
  await setShopLook("export", "ocean");
  assert.deepEqual(await getShopLooks(), { appPalette: "mint", exportLook: "ocean" });
  assert.equal(await db.settings.count(), 0);
  for (const field of ["appPalette", "exportLook"]) assert.equal(SHOP_SETTING_KEYS.includes(field), false, `${field}: not a preference`);

  await setShopLook("palette", null);
  await setShopLook("export", "");
  const record = await getShopRecord();
  assert.deepEqual([record.appPalette, record.exportLook], [null, null], "null, never an empty text");
  await setShopLook("palette", "mint");
  await closeShop();
  assert.deepEqual(await getShopLooks(), NO_LOOKS, "no shop open: nothing chosen");
});

test("looks: a key of 32 characters is saved; 33, a control character and anything but text are refused before saving", async () => {
  await accountIs("owner");
  await setShopLook("palette", "a".repeat(32));
  assert.equal((await getShopLooks()).appPalette, "a".repeat(32));
  for (const key of ["a".repeat(33), "mi\nnt", 7, undefined, {}]) await refused(["palette", key], TypeError);
  await refused(["receipt", "mint"], TypeError);
});

test("looks: a salesperson cannot write one, not even with every capability in the list", async () => {
  await accountIs("salesperson", contract.roles.salesperson);
  await refused(["palette", "mint"], { name: "OwnerOnlyError" });
  await accountIs("salesperson");
  await refused(["palette", "mint"], { name: "OwnerOnlyError" });
  await refused(["export", null], { name: "OwnerOnlyError" });
});

test("looks: a plan without the capability cannot write that look, with the plan's own reason", async () => {
  const notInPlan = (error) => error.code === "not_in_plan" && planRefusalOf(error) === "notInPlan";
  await accountIs("owner", allBut("choose_palette"));
  await refused(["palette", "mint"], notInPlan);
  await setShopLook("export", "ocean");
  await accountIs("owner", allBut("choose_export_look"));
  await refused(["export", "plain"], notInPlan);
  await setShopLook("palette", "mint");
  assert.deepEqual(await getShopLooks(), { appPalette: "mint", exportLook: "ocean" }, "a plan change deletes no choice");
});

test("looks: a locked owner phone cannot write one", async () => {
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  await setApiUrl("http://sync.test");
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role: "owner", shopIds: [shopId], capabilities: ALL, limits: {}, planCapabilities: ALL, planId: "any" })
  }));
  await login({ phone: "0244123456", pin: "482913" });
  await setLockPin("4821");
  await refused(["palette", "mint"], { name: "OwnerOnlyError" });
  await unlock("4821");
  await setShopLook("palette", "mint");
  assert.equal((await getShopLooks()).appPalette, "mint");
});

test("looks: read live, so a change pulled from another phone shows at once; an older one does not", async () => {
  await accountIs("owner");
  const seen = [];
  let failure = null;
  const watching = liveQuery(getShopLooks).subscribe((looks) => seen.push(looks.appPalette), (error) => { failure = error; });
  const last = () => seen.at(-1);
  try {
    await waitFor(() => seen.length > 0 || failure, "the first read");
    assert.equal(failure, null, "also as the first read after the shop opened");
    assert.equal(last(), null);
    await setShopLook("palette", "mint");
    await waitFor(() => last() === "mint", "the choice made here");
    const { t } = (await getShopRecord()).fieldClock.appPalette;
    const pulled = (cursor, at, appPalette) => applyPullPage(db, { events: [], cursor, things: [{
      id: shopId, shopId, kind: "shop", updatedAt: at, data: { appPalette }, fieldClock: { appPalette: { t: at, d: "other-phone" } }
    }] });
    await pulled(1, t - 1, "earth");
    assert.equal((await getShopLooks()).appPalette, "mint", "the newer choice stays");
    await pulled(2, t + 1, "teal");
    await waitFor(() => last() === "teal", "the pulled choice");
  } finally {
    watching.unsubscribe();
  }
});

test("useShopLooks: a live query of the shop record, not chosen until it is read", async () => {
  const { useShopLooks } = await loadJsx("src/pos/useShopLooks.js");
  let asked;
  let answer;
  setLiveQuery((deps, query) => { asked = { deps, query }; return answer; });
  try {
    assert.deepEqual(useShopLooks(), NO_LOOKS);
    assert.deepEqual([asked.deps, asked.query.name], [[], "getShopLooks"]);
    answer = { appPalette: "mint", exportLook: null };
    assert.equal(useShopLooks(), answer);
  } finally {
    setLiveQuery(null);
  }
});

test("resolvePaletteKey: the choice, the build's palette or the default", () => {
  const knownKeys = Object.keys(PALETTES);
  assert.ok(knownKeys.includes("mint") && knownKeys.includes("teal"));
  for (const [chosen, planAllows, expected, why] of [
    [null, true, "mint", "not chosen"],
    [undefined, true, "mint", "never saved"],
    [null, false, "mint", "not chosen, not in the plan"],
    ["teal", true, "teal", "chosen"],
    ["default", true, "default", "Green is a choice"],
    ["teal", false, "mint", "not in the plan"],
    ["sunrise", true, "default", "a key this app does not know"],
    ["sunrise", false, "mint", "not known and not in the plan"],
    ["toString", true, "default", "not a palette"]
  ]) assert.equal(resolvePaletteKey({ chosen, planAllows, buildKey: "mint", knownKeys }), expected, why);
});

test("sync: a look travels alone in the shop's change, and both are in the changed fields; nothing else changes", async () => {
  await accountIs("owner");
  const sent = async () => {
    const rows = await db.outbox.toArray();
    await db.outbox.clear();
    const record = await db.shop.get(shopId);
    return rows.map((row) => {
      assert.deepEqual([row.table, row.kind, row.recordId], ["shop", "thing", shopId]);
      return { fields: row.fields, changes: thingToWire("shop", record, row.fields).map(({ changes }) => changes) };
    });
  };
  await db.outbox.clear();
  const before = await getShopRecord();
  await setShopLook("palette", "mint");
  assert.deepEqual(await sent(), [{ fields: ["appPalette"], changes: [{ appPalette: "mint" }] }]);
  await setShopLook("export", "ocean");
  assert.deepEqual(await sent(), [{ fields: ["exportLook"], changes: [{ exportLook: "ocean" }] }]);
  await setShopLook("palette", "mint");
  assert.deepEqual(await sent(), [], "the same choice again sends nothing");
  await setShopLook("palette", null);
  assert.deepEqual(await sent(), [{ fields: ["appPalette"], changes: [{ appPalette: null }] }], "cleared: null is sent");
  const { appPalette, exportLook, updatedAt, fieldClock, ...rest } = await getShopRecord();
  const { updatedAt: oldTime, fieldClock: oldClock, ...old } = before;
  assert.deepEqual([appPalette, exportLook], [null, "ocean"]);
  assert.deepEqual(rest, old);
  assert.ok(updatedAt >= oldTime);
  assert.deepEqual(Object.keys(fieldClock).sort(), [...Object.keys(oldClock), "appPalette", "exportLook"].sort());
});

test("backup: the two looks come back on a new phone, null too, with format 8", async () => {
  await accountIs("owner");
  await saveShopName("Ama Stores");
  await setShopLook("palette", "mint");
  await setShopLook("export", "ocean");
  await setShopLook("export", null);
  const backup = await buildBackup();
  assert.equal(backup.formatVersion, 8);
  await freshPhone();
  const result = await importDatabaseFromJson(file(backup));
  const record = await getShopRecord();
  assert.deepEqual([record.name, record.appPalette, record.exportLook, result.looksLeftOut], ["Ama Stores", "mint", null, 0]);
});

test("backup: a bad look is left out and counted, and the rest is restored", async () => {
  await accountIs("owner");
  await saveShopName("Ama Stores");
  await setShopLook("palette", "mint");
  await setShopLook("export", "ocean");
  const backup = await buildBackup();
  const withLooks = (looks) => file({ ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, ...looks } } });
  let leftOut = 0;
  for (const bad of ["", "a".repeat(33), 7, true, {}, ["mint"], "mi\nnt"]) {
    await freshPhone();
    const result = await importDatabaseFromJson(withLooks({ appPalette: bad }));
    leftOut += result.looksLeftOut;
    const record = await getShopRecord();
    assert.deepEqual([record.name, "appPalette" in record, record.exportLook, result.looksLeftOut], ["Ama Stores", false, "ocean", 1], JSON.stringify(bad));
    assert.equal("appPalette" in record.fieldClock, false);
    for (const row of await db.outbox.toArray()) assert.equal(row.fields?.includes("appPalette") ?? false, false, "nothing of it is sent");
  }
  assert.equal(leftOut, 7);
  await freshPhone();
  assert.equal((await importDatabaseFromJson(withLooks({ appPalette: 7, exportLook: "" }))).looksLeftOut, 2);
  assert.deepEqual(await getShopLooks(), { appPalette: null, exportLook: null });
});
