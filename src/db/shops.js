import Dexie from "dexie";
import { DEFAULT_COUNTRY, shopCountryFields, withShopCountryDefaults } from "../lib/countries.js";
import { createId } from "../lib/ids.js";
import { appDb, getDevice } from "./appDb.js";
import { createShopDatabase, currentShopDatabase, OLD_DATABASE_NAME, setCurrentShopDatabase } from "./db.js";
import { getMeta } from "./meta.js";
import { getShopState, shopGeneration, subscribeShop, updateShopState } from "./shopState.js";

export { shopGeneration, subscribeShop };

// Data model 1G-1 (backend-and-sync-design.md section 17): the shops on this device, each in its own
// database, and which one is open. `db` (src/db/db.js) always points at the open shop. Switching
// closes the current database, opens the other and bumps `generation`; App.jsx uses it as the key
// of the app tree, so the whole tree remounts and nothing from the old shop stays on screen.
// No shop switcher screen yet: these functions are for code and tests.

// Device setting (appDb.settings): the shop opened last, opened again at the next start.
export const CURRENT_SHOP_KEY = "currentShopId";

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
function newShopRecord(id, name, now, country = DEFAULT_COUNTRY) {
  return { id, name, ...shopCountryFields(country), createdAt: now, updatedAt: now, v: 1 };
}

// The money and phone side of the open shop (formatGhs, the phone rule) follows its record.
function countryState(record) {
  const { country, currency, currencyExponent } = withShopCountryDefaults(record ?? {});
  return { country, currency, currencyExponent };
}

function withDevice(database, device) {
  database.deviceId = device.deviceId;
  database.installId = device.installId;
  return database;
}

// A new shop on this device: its row in the list and its database with the shop record. Does not
// open it. `name` may be empty (the app then shows My shop, as before a name is saved).
export async function createShop(name = "", { now = Date.now(), id = createId(), country = DEFAULT_COUNTRY } = {}) {
  const cleanName = String(name ?? "").trim();
  const record = newShopRecord(id, cleanName, now, country);
  const database = withDevice(createShopDatabase(id), await getDevice());
  try {
    await database.open();
    await database.shop.put(record);
  } finally {
    database.close();
  }
  const row = { id, name: cleanName, country: record.country, createdAt: now };
  await appDb.shops.add(row);
  return row;
}

// Opens a shop on this device and makes it the current one; the one open before is closed.
export async function openShop(shopId) {
  const row = typeof shopId === "string" ? await appDb.shops.get(shopId) : null;
  if (!row) throw new TypeError("This shop is not on this phone.");
  const database = withDevice(createShopDatabase(shopId), await getDevice());
  await database.open();
  let record = await database.shop.get(shopId);
  if (!record) {
    record = newShopRecord(shopId, row.name ?? "", Date.now());
    await database.shop.put(record);
  }
  const previous = openedDatabase;
  openedDatabase = database;
  setCurrentShopDatabase(database);
  if (previous && previous !== database) previous.close();
  await appDb.settings.put({ key: CURRENT_SHOP_KEY, value: shopId });
  emit({ shopId, name: record.name ?? "", ...countryState(record), generation: getShopState().generation + 1 });
  return row;
}

// Closes the open shop; `db` has no shop until the next openShop.
export async function closeShop() {
  const previous = openedDatabase;
  openedDatabase = null;
  setCurrentShopDatabase(null);
  previous?.close();
  emit({ shopId: null, name: "", ...countryState(null), generation: getShopState().generation + 1 });
}

// The app's first step (App.jsx). On the first start of 1G-1 there is no shop yet: the old single
// database is deleted (test data only, no migration) and one default shop is made. Then the shop
// opened last (or the first one) is opened.
export async function startShops() {
  let shops = await listShops();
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
  const name = (await getShopRecord())?.name ?? "";
  if (name !== getShopState().name) emit({ name });
  return name;
}

// Settings 34: the shop name is written to the shop record (and the device's list of shops).
export async function saveShopName(name, { now = Date.now() } = {}) {
  const cleanName = String(name ?? "").trim();
  const database = currentShopDatabase();
  const { shopId } = await getMeta(database);
  await database.transaction("rw", database.shop, async () => {
    const stored = withShopCountryDefaults(await database.shop.get(shopId));
    await database.shop.put(stored
      ? { ...stored, name: cleanName, updatedAt: now, v: (Number.isSafeInteger(stored.v) ? stored.v : 0) + 1 }
      : newShopRecord(shopId, cleanName, now));
  });
  await appDb.shops.update(shopId, { name: cleanName });
  emit({ name: cleanName });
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
  const record = withShopCountryDefaults(await database.shop.get(database.shopId)) ?? newShopRecord(database.shopId, "", Date.now());
  const old = openedDatabase;
  const oldId = getShopState().shopId;
  await appDb.transaction("rw", appDb.shops, appDb.settings, async () => {
    await appDb.shops.add({ id: database.shopId, name: record.name ?? "", country: record.country, createdAt: record.createdAt ?? Date.now() });
    if (oldId && oldId !== database.shopId) await appDb.shops.delete(oldId);
    await appDb.settings.put({ key: CURRENT_SHOP_KEY, value: database.shopId });
  });
  openedDatabase = database;
  setCurrentShopDatabase(database);
  if (old && old !== database) {
    old.close();
    await Dexie.delete(old.name);
  }
  emit({ shopId: database.shopId, name: record.name ?? "", ...countryState(record) });
}

export async function abandonShopReplacement(database) {
  database.close();
  await Dexie.delete(database.name);
}
