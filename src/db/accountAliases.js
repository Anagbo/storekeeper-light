// A salesperson re-added after a server reset (owner decision, 12 Dec 2026): the server gave them a new
// user id, and this phone keeps the ids they had before, per shop, so their earlier records still count
// as theirs ("Mine", their name on a shared phone). Stored on the device (appDb.meta "accountAliases",
// keyed by shop id) as { userId, previous: [ids] }: the account now and the ids it had before. Not
// secret, never synced. Only the account named in the entry has the aliases.
import { appDb } from "./appDb.js";

const ALIASES_KEY = "accountAliases";

async function readEntries() {
  return (await appDb.meta.get(ALIASES_KEY))?.shops ?? {};
}

// The ids this account had before in this shop (oldest first); [] when none.
export async function aliasesOf(shopId, userId) {
  if (!shopId || !userId) return [];
  const entry = (await readEntries())[shopId];
  return entry?.userId === userId && Array.isArray(entry.previous) ? entry.previous : [];
}

// oldUserId is now newUserId in this shop. Idempotent: running it again changes nothing, and a chain of
// resets keeps every earlier id.
export async function addAlias(shopId, oldUserId, newUserId) {
  await appDb.transaction("rw", appDb.meta, async () => {
    const shops = await readEntries();
    const entry = shops[shopId];
    const kept = entry && (entry.userId === oldUserId || entry.userId === newUserId) && Array.isArray(entry.previous) ? entry.previous : [];
    const previous = [...new Set([...kept, oldUserId])].filter((id) => id !== newUserId);
    await appDb.meta.put({ key: ALIASES_KEY, shops: { ...shops, [shopId]: { userId: newUserId, previous } } });
  });
}
