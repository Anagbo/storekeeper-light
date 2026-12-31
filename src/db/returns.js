import { createId } from "../lib/ids.js";
import { returnRecord, returnUndoRecord } from "../pos/returns/returnRecord.js";
import { planReturn, returnsSettingsOf, undoReturnRefusal } from "../pos/returns/returnRules.js";
import { can } from "../sync/role.js";
import { jsonLines, RETURN, RETURN_UNDO } from "../utils/returnsCounted.js";
import { db } from "./db.js";
import { personTransactions } from "./debtCache.js";
import { addEvent, isOtherSellerChosen } from "./envelope.js";
import { productIdsOfLines } from "./onHand.js";
import { assertCan, OwnerOnlyError } from "./ownerOnly.js";
import { recountReturn, RETURN_FIGURE_TABLES } from "./refusedReturns.js";
import { runIdempotentSave } from "./saveAttempts.js";
import { getShopRecord } from "./shops.js";

// Returns (2.5.0): the two saves. Not in the first load: only the screens of src/pos/returns/ ask for it. Each adds
// one event and works out stock and debt again, in one transaction; the sale is never changed.

// Why nothing was saved: code is one of RETURN_REFUSAL (returnRules.js), lineIndex the line it is about, if any.
export class ReturnError extends Error {
  constructor({ reason, lineIndex }) {
    super(`The return was not saved: ${reason}.`);
    this.name = "ReturnError";
    this.code = reason;
    this.lineIndex = lineIndex;
  }
}

const saveTables = () => [...RETURN_FIGURE_TABLES.map((name) => db.table(name)), db.shop, db.meta];

// What the rules read about a sale: everything of its person, or (a cash sale has none) of the sale alone.
export async function recordsOfSale(sale) {
  if (sale.customerId) {
    const [transactions, payments] = await Promise.all([
      personTransactions(sale.customerId), db.payments.where("customerId").equals(sale.customerId).toArray()
    ]);
    return { transactions, payments };
  }
  const later = await db.transactions.where("type").anyOf("income_reversal", RETURN, RETURN_UNDO)
    .filter((record) => record.saleId === sale.id || record.reversalOfTransactionId === sale.id).toArray();
  return { transactions: [sale, ...later], payments: [] };
}

// Who is asking now. On a shared phone with another person chosen it is never the owner.
export async function returnAsker() {
  const owner = can("undo_returns") && !(await isOtherSellerChosen(db));
  return { owner, mayUndo: owner, mayReturn: can("record_returns") };
}

// lines, method: as planReturn takes them. The plan is made again here, from what is on the phone at the save.
export async function recordReturn({ saleId, lines, method = null, attemptId, now = Date.now() }) {
  assertCan("record_returns");
  return runIdempotentSave({ db, tables: saveTables(), attemptId, content: { saleId, lines, method }, now }, async () => {
    const sale = await db.transactions.get(saleId);
    if (!sale) throw new ReturnError({ reason: "notASale" });
    const planned = planReturn({
      sale, lines, method, now, who: await returnAsker(), settings: returnsSettingsOf(await getShopRecord(db)),
      records: await recordsOfSale(sale),
      products: (await db.products.bulkGet(productIdsOfLines(jsonLines(sale.items_json)))).filter(Boolean)
    });
    if (!planned.ok) throw new ReturnError(planned);
    const record = { id: createId(), ...returnRecord({ sale, ...planned, now }) };
    await addEvent(db.transactions, record);
    await recountReturn(record, db);
    return record;
  });
}

export async function undoReturn(returnId, { now = Date.now() } = {}) {
  assertCan("undo_returns");
  if (await isOtherSellerChosen(db)) throw new OwnerOnlyError();
  return runIdempotentSave({ db, tables: saveTables(), now }, async () => {
    const returned = await db.transactions.get(returnId);
    const sale = returned?.type === RETURN ? await db.transactions.get(returned.saleId) : null;
    if (!sale) throw new ReturnError({ reason: "notASale" });
    const reason = undoReturnRefusal({ returned, who: await returnAsker(), records: await recordsOfSale(sale) });
    if (reason) throw new ReturnError({ reason });
    const record = { id: createId(), ...returnUndoRecord({ returned, now }) };
    await addEvent(db.transactions, record);
    await recountReturn(record, db);
    return record;
  });
}
