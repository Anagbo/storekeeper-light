// Client sync 2, step 5: a device that does not have a shop joins it after sign-in (a new phone, a
// new salesperson). The local shop database is made with the server's shop id (the same UUID the
// shop was made with on its first device) and everything is pulled into it. The shop's row in the
// device's list is added only once the pull is complete, so a join cut off half way is finished by
// calling joinShop again (the pull cursor is kept), and the shop record comes from the server: no
// new local shop record is made (it would be a second "shop" thing under the same id).
import { DEFAULT_COUNTRY } from "../lib/countries.js";
import { appDb, getDevice } from "../db/appDb.js";
import { createShopDatabase } from "../db/db.js";
import { getMeta } from "../db/meta.js";
import { rememberOwner } from "../db/rememberedOwner.js";
import { openShop } from "../db/shops.js";
import { syncTransport } from "./auth.js";
import { pullOnce } from "./pull.js";

// Returns the shop's row ({ id, name, country, createdAt }); opens the shop unless open is false.
export async function joinShop(shopId, { fetchPage = syncTransport.fetchPage, open = true, now = () => Date.now() } = {}) {
  if (typeof shopId !== "string" || !shopId) throw new TypeError("Choose a shop to join.");
  let row = await appDb.shops.get(shopId);
  if (!row) {
    const device = await getDevice();
    const database = createShopDatabase(shopId);
    database.deviceId = device.deviceId;
    database.installId = device.installId;
    await database.open();
    try {
      await getMeta(database);
      const pulled = await pullOnce(shopId, { fetchPage, database, now });
      if (pulled.error) throw pulled.error;
      const record = await database.shop.get(shopId);
      row = { id: shopId, name: record?.name ?? "", country: record?.country ?? DEFAULT_COUNTRY, createdAt: record?.createdAt ?? now() };
      await appDb.transaction("rw", appDb.shops, appDb.meta, async () => {
        await appDb.shops.add(row);
        await rememberOwner(row, await appDb.meta.get("auth"));
      });
    } finally {
      database.close();
    }
  }
  if (open) await openShop(shopId);
  return row;
}
