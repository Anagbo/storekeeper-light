// rules_global.combined_money part 7: a read-only reader of one shop's money for My money (33, All
// shops). Not withShopDatabase (it writes unsentSales on close and opens any id, making an empty
// database): a shop that is not open is read only when its row is in this phone's list and its
// database exists; it is opened for this read alone, read in one read-only transaction and closed.
// It reads the transactions of the period range and every reversal (the getFinancialTransactions
// rule), the items (for item-cost profit), the shop record and the sync state. It never calls getMeta
// (which makes a meta record when one is missing) and it writes NOTHING.
import Dexie from "dexie";
import { COUNTRIES, withShopCountryDefaults } from "../lib/countries.js";
import { getFinancialTransactions } from "../lib/money.js";
import { appDb } from "./appDb.js";
import { createShopDatabase, shopDatabaseName } from "./db.js";

// The key of the sync state record (src/sync/push.js SYNC_STATE_KEY), kept here so a db module does
// not import the sync engine.
const SYNC_KEY = "sync";

// The name ("" when it has none) and the currency of a shop record.
export function shopNameAndCurrency(record) {
  const shop = withShopCountryDefaults(record ?? {});
  return { name: typeof record?.name === "string" ? record.name : "", currency: shop.currency ?? COUNTRIES[shop.country]?.currency ?? null };
}

async function readOpenDatabase(database, shopId, range, more) {
  const tables = ["transactions", "products", "shop", "syncState", ...(more?.tables ?? [])];
  return database.transaction("r", tables.map((name) => database.table(name)), async () => {
    const [transactions, products, record, sync] = await Promise.all([
      getFinancialTransactions(range, database),
      database.products.toArray(),
      database.shop.get(shopId),
      database.syncState.get(SYNC_KEY)
    ]);
    const extra = await more?.read(database, { transactions, products });
    return {
      ...extra,
      found: true,
      shopId,
      ...shopNameAndCurrency(record),
      record: record ?? null,
      transactions,
      products,
      sync: { lastPullAt: Number.isFinite(sync?.lastPullAt) ? sync.lastPullAt : null, pullPending: sync?.pullPending === true }
    };
  });
}

// { found: false } when this phone has no data of the shop (no row in the list, or no database).
// `database`: the open shop's database, read as it is and left open. Without it the shop's own
// database is opened for this read and closed after it.
// `more`: { tables: [names], read(database, { transactions, products }) }, what else the caller needs of the shop, read
// after them in the same transaction (reads only); what it gives is added to the answer.
export async function readShopMoney(shopId, range, { database = null, create = createShopDatabase, exists = (name) => Dexie.exists(name), more = null } = {}) {
  if (typeof shopId !== "string" || !shopId) return { found: false, shopId };
  if (database) return readOpenDatabase(database, shopId, range, more);
  if (!(await appDb.shops.get(shopId))) return { found: false, shopId };
  if (!(await exists(shopDatabaseName(shopId)))) return { found: false, shopId };
  const shopDatabase = create(shopId);
  await shopDatabase.open();
  try {
    return await readOpenDatabase(shopDatabase, shopId, range, more);
  } finally {
    shopDatabase.close();
  }
}
