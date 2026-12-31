import Dexie from "dexie";
import { DEFAULT_COUNTRY, shopCountryFields, withShopCountryDefaults } from "../lib/countries.js";
import { createId } from "../lib/ids.js";
import { appDb, getDevice } from "./appDb.js";
import { createShopDatabase, currentShopDatabase, OLD_DATABASE_NAME, setCurrentShopDatabase, whenNoShopWrite } from "./db.js";
import { getMeta } from "./meta.js";
import { forgetOwner } from "./rememberedOwner.js";
import { putThing, updateThing } from "./envelope.js";
import { loadOwnerLock } from "../sync/ownerLock.js";
import { isOwnerSession, roleInShop } from "../sync/role.js";
import { assertCan } from "./ownerOnly.js";
import { loadShopAccounts } from "./shopAccounts.js";
import { recountOnHandOnce } from "./onHand.js";
import { recountReturnsOnce } from "./refusedReturns.js";
import { getShopState, shopGeneration, subscribeShop, updateShopState } from "./shopState.js";

export { shopGeneration, subscribeShop };

// Data model 1G-1 (backend-and-sync-design.md section 17): the shops on this device, each in its own
// database, and which one is open. `db` (src/db/db.js) always points at the open shop. Switching
// closes the current database, opens the other and bumps `generation`; App.jsx uses it as the key
// of the app tree, so the whole tree remounts and nothing from the old shop stays on screen.
// The shop switcher (wiring 85) and Add a shop (86) use them through src/sync/shopSwitch.js.

// Device setting (appDb.settings): the shop opened last, opened again at the next start.
export const CURRENT_SHOP_KEY = "currentShopId";
// Device setting: the shops opened on this phone, the most recent first (sign-in opens the last used).
export const RECENT_SHOPS_KEY = "recentShopIds";

let openedDatabase = null;
const emit = updateShopState;

export function currentShopId() {
  return getShopState().shopId;
}

// The open shop's name as last read or saved ("" when none was ever saved). Read before the first
// render (openShop loads it), so the header shows it straight away.
export function currentShopName() {
  return getShopState().name;
}

export async function listShops() {
  return appDb.shops.orderBy("createdAt").toArray();
}

// 1G-2: every shop record has country, currency and currencyExponent (src/lib/countries.js); an
// unknown country is refused. No screen changes them yet.
// 1H-1: the shop record carries the envelope of a thing (target-data-model.md section 2): shopId (its
// own id), deviceId (the device that made it), v (record schema version, 1) and deletedAt (null).
function newShopRecord(id, name, now, deviceId, country = DEFAULT_COUNTRY) {
  return { id, shopId: id, deviceId, name, ...shopCountryFields(country), createdAt: now, updatedAt: now, v: 1, deletedAt: null };
}

// Fills the envelope fields a shop record is missing (a value already there is kept), as stampThing
// does for other things.
export function withShopEnvelope(record, deviceId) {
  if (!record) return record;
  return {
    ...record,
    shopId: record.shopId ?? record.id,
    deviceId: record.deviceId ?? deviceId,
    v: Number.isSafeInteger(record.v) ? record.v : 1,
    deletedAt: record.deletedAt ?? null
  };
}

// The money and phone side of the open shop (formatGhs, the phone rule) follows its record.
// rules_global.receipt_identity: the open shop's address and phone (text receipts) follow it too.
function countryState(record) {
  const { country, currency, currencyExponent } = withShopCountryDefaults(record ?? {});
  return { country, currency, currencyExponent, ...shopDetailsState(record) };
}

function shopDetailsState(record) {
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  return { address: text(record?.address), phone: text(record?.phone) };
}

function withDevice(database, device) {
  database.deviceId = device.deviceId;
  database.installId = device.installId;
  return database;
}

// Wiring 85: the sales of `database` not sent yet (sale records waiting in its outbox; one record
// edited twice counts once).
export async function countUnsentSales(database) {
  const rows = await database.outbox.where("table").equals("transactions").toArray();
  if (!rows.length) return 0;
  const records = await database.transactions.bulkGet([...new Set(rows.map((row) => row.recordId))]);
  return records.filter((record) => record?.type === "sale").length;
}

// Wiring 90, 91, 74 (parked shop rules): a local-only shop kept on the phone after a sign-in to another
// shop has `parked: true` on its row in this list. Start-up never opens it, openShop refuses it except
// from Your shops by a signed-in owner, and it never syncs.
export function isParked(row) {
  return row?.parked === true;
}

// `counts` (countLocalRecords' answer) is given when a salesperson's sign-in parks the shop: its items
// and sales are kept on the row as `beforeNote` for the note on Home (wiring 91).
export async function parkShop(shopId, counts = null) {
  if (typeof shopId !== "string" || !shopId) throw new TypeError("Choose a shop to park.");
  const items = counts?.items ?? 0;
  const sales = counts?.sales ?? 0;
  await appDb.shops.update(shopId, { parked: true, ...(items + sales > 0 && { beforeNote: { items, sales } }) });
}

// Wiring 91: the note still to be shown ({ items, sales }), from a shop that is still parked, else null.
export async function loadBeforeNote() {
  const rows = await listShops();
  return rows.find((row) => isParked(row) && row.beforeNote)?.beforeNote ?? null;
}

// Got it: the note is gone from this phone for good.
export async function dismissBeforeNotes() {
  await appDb.shops.toCollection().modify((row) => { delete row.beforeNote; });
}

export async function isParkedShop(shopId) {
  return typeof shopId === "string" && isParked(await appDb.shops.get(shopId));
}

export async function unparkShop(shopId) {
  await appDb.shops.update(shopId, { parked: undefined });
}

// Wiring 90 reload rule: while the records question about a local shop is unanswered, its row in this
// list has `pendingChoice: true` (nothing else is kept), so the next start asks again.
export function isPendingChoice(row) {
  return row?.pendingChoice === true;
}

export async function markPendingChoice(shopId) {
  await appDb.shops.update(shopId, { pendingChoice: true });
}

export async function clearPendingChoice(shopId) {
  await appDb.shops.update(shopId, { pendingChoice: undefined });
}

// Runs `use` with the database of a shop on this phone, without making it the current shop: the open
// one as it is, any other opened for this call only and closed after it.
export async function withShopDatabase(shopId, use) {
  if (openedDatabase && getShopState().shopId === shopId) return use(currentShopDatabase());
  const database = withDevice(createShopDatabase(shopId), await getDevice());
  await database.open();
  try {
    return await use(database);
  } finally {
    await closeWithUnsentCount(database);
  }
}

// The shop opened last on this phone among `shopIds` (a sign-in's shops), else the first of them.
// A parked shop is never chosen.
export async function lastUsedShop(shopIds) {
  if (!Array.isArray(shopIds) || !shopIds.length) return null;
  const parked = new Set((await appDb.shops.toArray()).filter(isParked).map((row) => row.id));
  const open = shopIds.filter((id) => !parked.has(id));
  if (!open.length) return null;
  const recent = (await appDb.settings.get(RECENT_SHOPS_KEY))?.value;
  return (Array.isArray(recent) ? recent : []).find((id) => open.includes(id)) ?? open[0];
}

// A new shop on this device: its row in the list and its database with the shop record. Does not
// open it. `name` may be empty (the app then shows My shop, as before a name is saved).
export async function createShop(name = "", { now = Date.now(), id = createId(), country = DEFAULT_COUNTRY } = {}) {
  const cleanName = String(name ?? "").trim();
  const device = await getDevice();
  const record = newShopRecord(id, cleanName, now, device.deviceId, country);
  const database = withDevice(createShopDatabase(id), device);
  try {
    await database.open();
    await putThing(database.shop, record);
  } finally {
    database.close();
  }
  const row = { id, name: cleanName, country: record.country, createdAt: now };
  await appDb.shops.add(row);
  return row;
}

// Opens a shop on this device and makes it the current one; the one open before is closed.
// Wiring 85: `db` moves to it only when no save is running (a save in progress ends in its own shop).
// The shop closed keeps on its list row the sales it has not sent: only the open shop syncs or writes,
// so that number stays true until it is opened again (the switcher shows it without opening it).
// A parked shop opens only with `ownerChoice` (Your shops 85, src/sync/shopSwitch.js) and only in a
// signed-in owner session; a salesperson session can never open it.
export class ParkedShopError extends Error {
  constructor() {
    super("Only the owner can open this shop, from Your shops.");
    this.name = "ParkedShopError";
  }
}

export async function openShop(shopId, { ownerChoice = false } = {}) {
  const row = typeof shopId === "string" ? await appDb.shops.get(shopId) : null;
  if (!row) throw new TypeError("This shop is not on this phone.");
  if (isParked(row) && !(ownerChoice && isOwnerSession())) throw new ParkedShopError();
  const database = withDevice(createShopDatabase(shopId), await getDevice());
  await database.open();
  await loadShopAccounts();
  // rules_global.owner_lock point 2: read before the first render, as the accounts are (it never throws).
  await loadOwnerLock();
  let record = await database.shop.get(shopId);
  if (!record) {
    record = newShopRecord(shopId, row.name ?? "", Date.now(), database.deviceId);
    // Not on the phone of the owner who may only look (rules_global.view_only_owner point 2): the shop opens with the
    // name of this phone's list and the default country, and nothing is kept; the record comes with a later pull.
    if (roleInShop(shopId) !== "viewer") await putThing(database.shop, record);
  }
  // V2-6: once per shop on this phone. It never stops the shop opening; a failed one is tried again next time.
  try {
    await recountOnHandOnce(database);
  } catch (error) {
    console.warn("The stock could not be counted again.", error);
  }
  // 2.5.0, the same way: what an older app kept of returns and counted wrong.
  try {
    await recountReturnsOnce(database);
  } catch (error) {
    console.warn("The returns could not be counted again.", error);
  }
  const previous = await whenNoShopWrite(() => {
    const before = openedDatabase;
    openedDatabase = database;
    setCurrentShopDatabase(database);
    return before;
  });
  if (previous && previous !== database) await closeWithUnsentCount(previous);
  const recent = (await appDb.settings.get(RECENT_SHOPS_KEY))?.value;
  await appDb.settings.bulkPut([
    { key: CURRENT_SHOP_KEY, value: shopId },
    { key: RECENT_SHOPS_KEY, value: [shopId, ...(Array.isArray(recent) ? recent : []).filter((id) => id !== shopId)] }
  ]);
  emit({ shopId, name: record.name ?? "", parked: isParked(row), ...countryState(record), generation: getShopState().generation + 1 });
  return row;
}

async function closeWithUnsentCount(database) {
  try {
    const unsentSales = await countUnsentSales(database);
    if (database.shopId) await appDb.shops.update(database.shopId, { unsentSales });
  } catch (error) {
    console.warn("The sales not sent could not be counted.", error);
  } finally {
    database.close();
  }
}

// Sign-in (wiring 21): removes a shop that is not open, its row and its database. Used only for an
// empty local shop (no records of any kind, src/db/localRecords.js) once the server shop is open.
export async function deleteShop(shopId) {
  if (typeof shopId !== "string" || !shopId) throw new TypeError("Choose a shop to remove.");
  if (getShopState().shopId === shopId) throw new Error("The open shop cannot be removed.");
  // Wiring 92: a shop whose unsent records are held (src/sync/accessLost.js) is never removed.
  if ((await appDb.shops.get(shopId))?.held) throw new Error("A shop with held records cannot be removed.");
  await appDb.transaction("rw", appDb.shops, appDb.meta, async () => {
    await appDb.shops.delete(shopId);
    await forgetOwner(shopId);
  });
  await Dexie.delete(createShopDatabase(shopId).name);
}

// Closes the open shop; `db` has no shop until the next openShop.
export async function closeShop() {
  const previous = openedDatabase;
  openedDatabase = null;
  setCurrentShopDatabase(null);
  previous?.close();
  emit({ shopId: null, name: "", parked: false, ...countryState(null), generation: getShopState().generation + 1 });
}

// The app's first step (App.jsx). On the first start of 1G-1 there is no shop yet: the old single
// database is deleted (test data only, no migration) and one default shop is made. Then the shop
// opened last (or the first one) is opened. A parked shop is never opened here, not even when it is the
// remembered one: with only parked shops the phone starts as a fresh phone (a new default shop).
export async function startShops() {
  let shops = (await listShops()).filter((row) => !isParked(row));
  if (!shops.length) {
    await Dexie.delete(OLD_DATABASE_NAME);
    shops = [await createShop("")];
  }
  const remembered = (await appDb.settings.get(CURRENT_SHOP_KEY))?.value;
  const shop = shops.find((row) => row.id === remembered) ?? shops[0];
  if (getShopState().shopId !== shop.id || !openedDatabase) await openShop(shop.id);
  return shop;
}

// The shop record of `database` (the current shop by default); its id is the meta shopId.
// A record from before 1G-2 reads as a Ghana shop.
export async function getShopRecord(database = currentShopDatabase()) {
  const { shopId } = await getMeta(database);
  return withShopCountryDefaults(await database.shop.get(shopId)) ?? null;
}

export async function loadShopName() {
  const record = await getShopRecord();
  const name = record?.name ?? "";
  const details = shopDetailsState(record);
  const state = getShopState();
  if (name !== state.name || details.address !== state.address || details.phone !== state.phone) emit({ name, ...details });
  return name;
}

// Data model 1H-2: a change to fields of the shop record (the shop settings): an edit of a thing, so
// only the changed fields and updatedAt are written and two phones changing different fields both
// keep their change. A missing record (a database no shop was opened in) is made first.
export async function updateShopFields(changes, { now = Date.now(), database = currentShopDatabase() } = {}) {
  assertCan("change_shop_settings");
  // The shop's ids are read inside the save, so it opens at once (an await before it let a later
  // save run first).
  await database.transaction("rw", database.shop, async () => {
    const { shopId, deviceId } = await getMeta(database);
    if (!(await database.shop.get(shopId))) await putThing(database.shop, newShopRecord(shopId, "", now, deviceId));
    await updateThing(database.shop, shopId, { ...changes, updatedAt: now });
  });
}

// rules_global.receipt_identity: the shop's optional address and phone (server limits, in characters).
export const SHOP_ADDRESS_MAX = 80;
export const SHOP_PHONE_MAX = 20;

// Settings 34: the shop name is written to the shop record (and the device's list of shops). `details`
// (Settings 47: { address, phone }, each text or null) go in the same save and the same shop change.
export async function saveShopName(name, { now = Date.now(), database = currentShopDatabase(), details } = {}) {
  assertCan("change_shop_settings");
  const cleanName = String(name ?? "").trim();
  let shopId;
  await database.transaction("rw", database.shop, async () => {
    let deviceId;
    ({ shopId, deviceId } = await getMeta(database));
    const stored = withShopEnvelope(withShopCountryDefaults(await database.shop.get(shopId)), deviceId);
    // An edit moves updatedAt only; v is the record schema version, as on other things.
    await putThing(database.shop, stored
      ? { ...stored, name: cleanName, ...details, updatedAt: now }
      : { ...newShopRecord(shopId, cleanName, now, deviceId), ...details });
  });
  await appDb.shops.update(shopId, { name: cleanName });
  // Another shop's database (Keep as another shop, 90) leaves the open shop's name alone.
  if (database === currentShopDatabase()) emit({ name: cleanName, ...(details && shopDetailsState(details)) });
  return cleanName;
}

// Restore (src/utils/backup.js) of another shop's backup while the open shop is still empty, as on a
// new phone: the backup's shop takes the empty shop's place. begin opens a database for the
// backup's shop (null when no shop is open, as in most tests: the restore then runs in place);
// finish lists it, removes the empty shop and makes it current. The screen stays (the empty shop
// had nothing on screen), so `generation` does not change. abandon deletes it after a failure.
export async function beginShopReplacement(shopId) {
  if (!openedDatabase) return null;
  if (await appDb.shops.get(shopId)) return { listed: true };
  const database = withDevice(createShopDatabase(shopId), await getDevice());
  await database.open();
  return { database };
}

export async function finishShopReplacement(database) {
  const record = withShopCountryDefaults(await database.shop.get(database.shopId)) ?? newShopRecord(database.shopId, "", Date.now(), database.deviceId);
  const old = openedDatabase;
  const oldId = getShopState().shopId;
  await appDb.transaction("rw", appDb.shops, appDb.settings, appDb.meta, async () => {
    await appDb.shops.add({ id: database.shopId, name: record.name ?? "", country: record.country, createdAt: record.createdAt ?? Date.now() });
    if (oldId && oldId !== database.shopId) {
      await appDb.shops.delete(oldId);
      await forgetOwner(oldId);
    }
    await appDb.settings.put({ key: CURRENT_SHOP_KEY, value: database.shopId });
  });
  openedDatabase = database;
  setCurrentShopDatabase(database);
  if (old && old !== database) {
    old.close();
    await Dexie.delete(old.name);
  }
  emit({ shopId: database.shopId, name: record.name ?? "", parked: false, ...countryState(record) });
}

export async function abandonShopReplacement(database) {
  database.close();
  await Dexie.delete(database.name);
}
