import { currentShopDatabase } from "../db/db.js";
import { listShops, withShopDatabase } from "../db/shops.js";
import { getAuthState } from "../sync/auth.js";
import { can, planFor } from "../sync/role.js";

// What the undo of an upload needs: the items' price, cost, warning and counting before it, and the ids of what it
// made. Only on this phone: one record in the shop's own `settings`, which is never synced and in no backup file
// (src/utils/backup.js takes no key of it), and which goes with the shop's database when the shop leaves the phone.
export const OLD_VALUES_KEY = "uploadOldValues";
export const KEPT_UPLOADS = 5;

// Inside the upload's own transaction (settings): kept together with what was saved, or not at all.
export async function keepOldValues(database, upload) {
  const kept = (await database.settings.get(OLD_VALUES_KEY))?.value ?? [];
  await database.settings.put({ key: OLD_VALUES_KEY, value: [...kept, upload].slice(-KEPT_UPLOADS) });
}

// The last uploads of the shop, the newest last. They hold costs, so there are none without set_costs.
export async function loadOldValues(database = currentShopDatabase()) {
  if (!can("set_costs")) return [];
  return (await database.settings.get(OLD_VALUES_KEY))?.value ?? [];
}

// After a sign-in: when that person may not set costs, the old values of every shop on this phone go. The session's
// own rights count, also while the open shop is another one (a local-only shop allows everything).
export async function forgetOldValuesAfterSignIn() {
  if (planFor({ auth: getAuthState(), parked: true }).capabilities.includes("set_costs")) return;
  for (const { id } of await listShops()) {
    try {
      await withShopDatabase(id, (database) => database.settings.delete(OLD_VALUES_KEY));
    } catch (error) {
      console.warn("The old values of the uploads could not be removed from a shop.", error);
    }
  }
}
