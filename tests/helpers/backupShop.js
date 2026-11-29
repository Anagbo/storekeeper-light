import { db } from "../../src/db/db.js";
import { setShopIdentity } from "../../src/db/meta.js";

// The shop header a test backup file (format v2) carries.
export const TEST_SHOP = Object.freeze({
  shopId: "01900000-0000-7000-8000-0000000000a1",
  localOwnerActorId: "01900000-0000-7000-8000-0000000000b1"
});

// Makes this test device belong to TEST_SHOP, so a test backup restores into the data already here
// (a backup of another shop is refused when the phone holds data).
export async function useTestShop(database = db) {
  await database.transaction("rw", database.meta, () => setShopIdentity(TEST_SHOP, database));
}
