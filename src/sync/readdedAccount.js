// A salesperson re-added after a server reset (owner decision, 12 Dec 2026). The server gave them a new
// user id (staff-create has no userId, decision D4); this phone still holds the old one: the shop's
// account, and the actorId and soldBy of the sales it never sent. Without this the phone's guard
// (src/db/shopOpener.js) would take them for another person and their unsent sales could never be sent.
// Same person = the shop's account on this phone is a salesperson's, it kept the phone number it signed
// in with, and that is the number signing in now as a salesperson. An account kept before numbers were
// kept has none, and the sign-in is refused as before. Nothing is guessed from anywhere else.
import { addAlias, aliasesOf } from "../db/accountAliases.js";
import { adoptUnsentEvents } from "../db/envelope.js";
import { shopAccount } from "../db/shopAccounts.js";
import { withShopDatabase } from "../db/shops.js";
import { isSalespersonAccount } from "./role.js";

export function isReaddedSalesperson(shopId, reply, phone) {
  const account = shopAccount(shopId);
  return isSalespersonAccount(reply) && isSalespersonAccount(account) &&
    typeof account.phone === "string" && account.phone !== "" && account.phone === phone &&
    typeof account.userId === "string" && account.userId !== "" && account.userId !== reply.userId;
}

// Before the session is kept (the account switch comes last, in saveSession): (1) the old id becomes an
// alias of the new one, (2) the unsent events are rewritten to the new id. Each step can run again, so a
// stop in between is finished by the next sign-in, which still finds the old account and comes here.
export async function adoptReaddedAccount(shopId, newUserId) {
  const oldUserId = shopAccount(shopId).userId;
  await addAlias(shopId, oldUserId, newUserId);
  const oldIds = [oldUserId, ...(await aliasesOf(shopId, newUserId))];
  await withShopDatabase(shopId, (database) => adoptUnsentEvents(database, oldIds, newUserId));
}
