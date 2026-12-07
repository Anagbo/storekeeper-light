import { db } from "../../src/db/db.js";
import { setShopIdentity } from "../../src/db/meta.js";

const TEST_SHOP_ID = "01900000-0000-7000-8000-0000000000a1";

// The shop header a test backup file carries. Since A3 (backlog L108) a backup without its shop record
// is refused as incomplete, so the header carries one: an old, unnamed record (updatedAt 1), so a shop
// record already on the phone is always newer and stays as it is. setShopIdentity reads only the ids.
export const TEST_SHOP = Object.freeze({
  shopId: TEST_SHOP_ID,
  localOwnerActorId: "01900000-0000-7000-8000-0000000000b1",
  record: Object.freeze({
    id: TEST_SHOP_ID,
    shopId: TEST_SHOP_ID,
    deviceId: "01900000-0000-7000-8000-0000000000d1",
    name: "",
    createdAt: 1,
    updatedAt: 1,
    v: 1,
    deletedAt: null
  })
});

// Makes this test device belong to TEST_SHOP, so a test backup restores into the data already here
// (a backup of another shop is refused when the phone holds data).
export async function useTestShop(database = db) {
  await database.transaction("rw", database.meta, () => setShopIdentity(TEST_SHOP, database));
}
