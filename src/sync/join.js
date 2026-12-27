// Client sync 2, step 5: a device that does not have a shop joins it after sign-in (a new phone, a
// new salesperson). The local shop database is made with the server's shop id (the same UUID the
// shop was made with on its first device) and everything is pulled into it. The shop's row in the
// device's list is added only once the pull is complete, so a join cut off half way is finished by
// calling joinShop again (the pull cursor is kept), and the shop record comes from the server: no
// new local shop record is made (it would be a second "shop" thing under the same id).
import { DEFAULT_COUNTRY } from "../lib/countries.js";
import { LOADING_LIMIT_MS, withStallLimit } from "../lib/loadingLimit.js";
import { appDb, getDevice } from "../db/appDb.js";
import { createShopDatabase } from "../db/db.js";
import { getMeta } from "../db/meta.js";
import { rememberOwner } from "../db/rememberedOwner.js";
import { openShop } from "../db/shops.js";
import { syncTransport } from "./auth.js";
import { pullOnce } from "./pull.js";

// The first pull of a shop that is not on this phone, and its row in the list. Its parts (the database, each page
// asked for, each page applied) are each held to the time limit (`step`, src/lib/loadingLimit.js). One given up on
// stops at its next page and never lists the shop; what it applied stays, with its cursor, for the next try.
async function pullNewShop(shopId, { fetchPage, now, step }) {
  const stopIfOver = () => { if (step.isOver()) throw new Error("This join was given up on."); };
  const device = await getDevice();
  const database = createShopDatabase(shopId);
  database.deviceId = device.deviceId;
  database.installId = device.installId;
  await database.open();
  try {
    await getMeta(database);
    const timedPage = async (query, options) => {
      stopIfOver();
      step.done();
      const page = await fetchPage(query, options);
      step.done();
      return page;
    };
    const pulled = await pullOnce(shopId, { fetchPage: timedPage, database, now });
    if (pulled.error) throw pulled.error;
    const record = await database.shop.get(shopId);
    const row = { id: shopId, name: record?.name ?? "", country: record?.country ?? DEFAULT_COUNTRY, createdAt: record?.createdAt ?? now() };
    stopIfOver();
    await appDb.transaction("rw", appDb.shops, appDb.meta, async () => {
      await appDb.shops.add(row);
      await rememberOwner(row, await appDb.meta.get("auth"));
    });
    return row;
  } finally {
    database.close();
  }
}

// Returns the shop's row ({ id, name, country, createdAt }); opens the shop unless open is false.
export async function joinShop(shopId, { fetchPage = syncTransport.fetchPage, open = true, now = () => Date.now(), limitMs = LOADING_LIMIT_MS } = {}) {
  if (typeof shopId !== "string" || !shopId) throw new TypeError("Choose a shop to join.");
  const row = (await appDb.shops.get(shopId)) ?? (await withStallLimit((step) => pullNewShop(shopId, { fetchPage, now, step }), limitMs));
  if (open) await openShop(shopId);
  return row;
}
