import Dexie from "dexie";
import { SYNC_STATE_KEY } from "../sync/push.js";
import { SYNCED_TABLE_NAMES } from "../sync/syncedTables.js";
import { appDb, getDevice } from "./appDb.js";
import { createShopDatabase, currentShopDatabase, shopDatabaseName } from "./db.js";
import { currentShopId } from "./shops.js";

// rules_global.view_only_owner, the phone of the owner who may only look: what this phone knows of each stored copy of
// a shop. Loaded only for him (src/sync/viewerShops.js). One device setting: { [shopId]: { profit, profitSwitchAt, done } }.
// - profitSwitchAt: when the owner had last moved the profit switch, as the session said then; not there when it did not.
// - profit: was the copy loaded with the right view_profit (then the server sent the costs) or without it; null while
//   it is being emptied. A copy with no mark (loaded in another role, or by an earlier version) fits no right.
// - done: everything the server had is in it.
const COPIES_KEY = "viewerCopies";

// In the syncState table of a copy (viewerChanges.js): { next }, and one record for each page that came.
export const CHANGES_CURSOR_KEY = "viewerChanges";
export const CHANGES_PAGE_KEY = "viewerChanges:";

export async function loadCopies() {
  return (await appDb.settings.get(COPIES_KEY))?.value ?? {};
}

function changeCopies(change) {
  return appDb.transaction("rw", appDb.settings, async () => {
    const copies = { ...(await loadCopies()) };
    change(copies);
    await appDb.settings.put({ key: COPIES_KEY, value: copies });
  });
}

export const markCopy = (shopId, fields) => changeCopies((copies) => { copies[shopId] = { ...copies[shopId], ...fields }; });
export const forgetCopy = (shopId) => changeCopies((copies) => { delete copies[shopId]; });

export const copyExists = (shopId) => Dexie.exists(shopDatabaseName(shopId));

// Runs `use` with the database of a shop: the open one as it is, another one opened for this alone.
export async function withCopy(shopId, use) {
  if (currentShopId() === shopId) return use(currentShopDatabase());
  // Opening a database that is gone would make an empty one.
  if (!(await copyExists(shopId))) throw new Error("This phone has no copy of the shop.");
  const { deviceId, installId } = await getDevice();
  const database = Object.assign(createShopDatabase(shopId), { deviceId, installId });
  await database.open();
  try {
    return await use(database);
  } finally {
    database.close();
  }
}

// Something made on this phone that the server never took: waiting to be sent, or refused. He makes nothing himself; it
// is left from an earlier role. (A conflict is only a note about a record the server has.)
export async function holdsUnsent(database) {
  return (await database.outbox.count()) > 0 || (await database.syncRejected.filter(({ reason }) => reason !== "conflict").count()) > 0;
}

// Empties a copy: every record of the shop and the pull cursor, in one step, so the next pull brings all of it again.
// false, and nothing is touched, when it holds something unsent. What only this phone has (its meta) stays.
export function emptyCopy(database) {
  const names = [...SYNCED_TABLE_NAMES, "syncRejected", "outbox"];
  return database.transaction("rw", [...names, "syncState"], async () => {
    if (await holdsUnsent(database)) return false;
    for (const name of names) await database.table(name).clear();
    // The pull's own record and what was changed (viewerChanges.js), which has costs in it with the right and none
    // without: the names this phone keeps are beside them and stay.
    await database.syncState.delete(SYNC_STATE_KEY);
    await database.syncState.where("key").startsWith(CHANGES_CURSOR_KEY).delete();
    return true;
  });
}
