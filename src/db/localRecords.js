import Dexie from "dexie";
import { createShopDatabase, currentShopDatabase } from "./db.js";
import { getShopState } from "./shopState.js";

// Report of 5 Dec 2026: a local shop is EMPTY only when it holds zero records of any kind, deleted
// ones counted (a record deleted on this phone is still a record). Settings such as the sell mode
// chosen on screen 21 are not records. Cheap Dexie counts on that shop's own database, no reads.
// `other` sums the remaining record tables (suppliers, payments, other money records, reminders,
// signatures, plan payments, drafts), so `hasRecords` really means "any record at all".
const NO_RECORDS = Object.freeze({ items: 0, customers: 0, debts: 0, sales: 0, expenses: 0, stockEvents: 0, unsent: 0, other: 0, hasRecords: false });

async function countIn(database) {
  const [items, customers, debts, sales, expenses, transactions, stockEvents, unsent, ...rest] = await Promise.all([
    database.products.count(),
    database.customers.count(),
    database.debts.count(),
    database.transactions.where("type").equals("sale").count(),
    database.transactions.where("type").equals("expense").count(),
    database.transactions.count(),
    database.stockEvents.count(),
    // Every new shop queues its own shop record (name, country); that is not a record of the shop's
    // business, so it does not count.
    database.outbox.where("table").noneOf(["shop"]).count(),
    database.suppliers.count(),
    database.payments.count(),
    database.planPayments.count(),
    database.reminders.count(),
    database.signatures.count(),
    database.draftSales.count()
  ]);
  const other = transactions - sales - expenses + rest.reduce((sum, count) => sum + count, 0);
  const counts = { items, customers, debts, sales, expenses, stockEvents, unsent, other };
  const hasRecords = Object.values(counts).some((count) => count > 0);
  return { ...counts, hasRecords };
}

export async function countLocalRecords(shopId) {
  if (typeof shopId !== "string" || !shopId) throw new TypeError("Choose a shop to count.");
  if (getShopState().shopId === shopId) return countIn(currentShopDatabase());
  const database = createShopDatabase(shopId);
  // A shop with no database on this phone holds nothing.
  if (!(await Dexie.exists(database.name))) return { ...NO_RECORDS };
  try {
    await database.open();
    return await countIn(database);
  } finally {
    database.close();
  }
}
