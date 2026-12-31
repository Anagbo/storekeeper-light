import { isReturnRecord, jsonLines, RETURN } from "../utils/returnsCounted.js";
import { recomputeDebtCache } from "./debtCache.js";
import { writeCache } from "./envelope.js";
import { productIdsOfLines, recomputeOnHand } from "./onHand.js";

// What a transaction that changes a return needs besides its own tables.
export const RETURN_FIGURE_TABLES = Object.freeze(["transactions", "products", "stockEvents", "customers", "debts", "payments"]);

// What is on hand and what the person owes, worked out again after a return or its undo came, or began or stopped
// counting. In the caller's transaction (RETURN_FIGURE_TABLES).
export async function recountReturn(record, database) {
  const returned = record.type === RETURN ? record : await database.transactions.get(record.returnId);
  if (!returned) return;
  const sale = await database.transactions.get(returned.saleId);
  await recomputeOnHand(productIdsOfLines(jsonLines(sale?.items_json)), database);
  if (!returned.customerId || !(await database.customers.get(returned.customerId))) return;
  try {
    await recomputeDebtCache(returned.customerId, database);
  } catch (error) {
    console.warn(`The balance of customer ${returned.customerId} could not be worked out.`, error);
  }
}

// An app before 2.5.0 kept the returns it pulled and counted them wrong, and a record that is already here changes
// nothing when it is pulled again (src/db/db.js version 6). So their figures are worked out once when the shop opens.
export const RETURNS_RECOUNT_KEY = "returnsRecounted";
export async function recountReturnsOnce(database) {
  if (await database.meta.get(RETURNS_RECOUNT_KEY)) return false;
  await database.transaction("rw", ["meta", ...RETURN_FIGURE_TABLES], async () => {
    for (const record of await database.transactions.where("type").equals(RETURN).toArray()) await recountReturn(record, database);
    await database.meta.put({ key: RETURNS_RECOUNT_KEY, done: true });
  });
  return true;
}

// A return the server refused stays on this phone (Not sent, 79), but it counts for nothing: the mark goes on with
// its refusal and comes off when the server takes it (src/sync/push.js). Local only, never sent. Any other record
// is left alone.
export async function markReturnRefused(database, id, refused) {
  const record = await database.transactions.get(id);
  if (!isReturnRecord(record) || Boolean(record.refused) === refused) return;
  await writeCache(database.transactions, id, { refused: refused || undefined });
  await recountReturn(record, database);
}
