// The rows of Undone and changed (rules_global.view_only_owner point 7), for the owner who may only look: from the records
// on his phone, from the kept answers of `changes` and from his own viewer events (viewerChanges.js). Reads only. His Home
// counts the same rows, so its number is the page's.
import { withCopy } from "../db/viewerCopies.js";
import { displayName } from "../lib/displayName.js";
import { saleLines } from "../lib/itemProfit.js";
import { keptChanges, keptViewerEvents } from "../sync/viewerChanges.js";
import { jsonLines, RETURN, RETURN_UNDO } from "../utils/returnsCounted.js";

const DAY_MS = 86_400_000;

// When a change was made: the phone's own time, or the server's when the two are more than a day apart.
const changedAt = ({ at, receivedAt }) => (Number.isFinite(at) && !(Math.abs(at - receivedAt) > DAY_MS) ? at : receivedAt);

const CHANGE_KINDS = {
  "price item": "price", "level_price item": "price", "cost item": "cost",
  "deleted item": "itemDeleted", "deleted customer": "customerDeleted",
  "restored item": "restored", "restored customer": "restored"
};
const EVENT_KINDS = { profit_on: "profitOn", profit_off: "profitOff" };

const idsOf = (records, field) => [...new Set(records.map((record) => record[field]).filter((id) => typeof id === "string" && id))];
const byIds = async (table, ids) => new Map((await table.bulkGet(ids)).filter(Boolean).map((record) => [record.id, record]));
const amountOf = (record) => record?.amountPesewas ?? record?.total_amount ?? null;

// Everything of one shop that the rows of a period are made of, in one read.
export function readShopChanges(database, { start, end }) {
  const tables = ["transactions", "stockEvents", "products", "customers", "syncState"].map((name) => database.table(name));
  return database.transaction("r", tables, async () => {
    const ofType = (type) => database.transactions.where("[type+createdAt]").between([type, start], [type, end], true, false).toArray();
    const [reversals, corrections, returns, returnUndos, stockEvents, { changes, people }] = await Promise.all([
      ofType("income_reversal"), ofType("debt_adjustment"), ofType(RETURN), ofType(RETURN_UNDO),
      database.stockEvents.where("createdAt").between(start, end, true, false).toArray(),
      keptChanges(database)
    ]);
    const stock = stockEvents.filter(({ kind, reversalOf, correctionOf }) => kind === "count" || (kind === "in" && (reversalOf || correctionOf)));
    // The return that was undone may be of an earlier day, as the sale of a return.
    const returned = await byIds(database.transactions, idsOf(returnUndos, "returnId"));
    for (const record of returns) returned.set(record.id, record);
    const sales = await byIds(database.transactions, [...idsOf(reversals, "reversalOfTransactionId"), ...idsOf([...returned.values()], "saleId")]);
    const [deliveries, products, customers] = await Promise.all([
      byIds(database.stockEvents, idsOf(stock, "reversalOf")),
      byIds(database.products, idsOf(stock, "productId")),
      byIds(database.customers, idsOf([...reversals, ...corrections, ...sales.values()], "customerId"))
    ]);
    return { reversals, corrections, returns, returnUndos, returned, stock, sales, deliveries, products, customers, changes, people };
  });
}

/**
 * Pure. The rows of one shop, in no order. seesProfit: the switch; without it no row says a cost, whatever is on the phone.
 * A row: { key, kind, at, n, who, before, after, as: "money" | "quantity" | null, ... } with what it is about in
 * `lines` (the items of a sale), or `name` with `level`, `unit` and `reason`. before or after null: there was none.
 */
export function shopChangeRows(read, { start, end, seesProfit }) {
  const names = new Map(read.changes.filter(({ byId, byName }) => byId && byName).map(({ byId, byName }) => [byId, byName]));
  for (const { id, name } of read.people) names.set(id, name);
  // An id nobody has a name for stays without one.
  const who = (id) => displayName(names.get(id) ?? "");
  const customer = (record) => displayName(read.customers.get(record.customerId)?.name || record.customer_name || record.customerName || "");
  const rows = [];

  // A payment made of two parts is undone with one record for each: one row.
  const payments = new Map();
  for (const record of read.reversals) {
    if (record.collectionType === "debt_collection_reversal") {
      const row = payments.get(record.reversalOfCollectionId);
      if (row) row.before += amountOf(record) ?? 0;
      else payments.set(record.reversalOfCollectionId, { key: record.id, kind: "paymentUndone", at: record.createdAt, who: who(record.actorId), name: customer(record), before: amountOf(record) ?? 0, after: 0, as: "money" });
      continue;
    }
    const sale = read.sales.get(record.reversalOfTransactionId);
    rows.push({
      key: record.id, kind: "saleUndone", at: record.createdAt, who: who(record.actorId),
      lines: sale ? saleLines(sale).map(({ name, quantityMilli, unit }) => ({ name, quantityMilli, unit })) : [],
      soldBy: sale ? who(sale.soldBy || sale.actorId) : "", soldAt: sale?.createdAt ?? null,
      before: amountOf(record) ?? amountOf(sale), after: 0, as: "money"
    });
  }
  rows.push(...payments.values());

  // Returns (2.5.0): each as it was recorded, with the receipt and the customer of its sale; a return that was undone keeps
  // its own row beside the row of its undo, as a payment does. Money only: no row says a cost.
  const returnRow = (event, record, kind) => {
    const sale = read.sales.get(record?.saleId);
    const sold = sale ? saleLines(sale) : [];
    return {
      key: event.id, kind, at: event.createdAt, who: who(event.actorId),
      lines: jsonLines(record?.lines_json).map(({ lineIndex, quantityMilli }) => ({ name: sold[lineIndex]?.name, quantityMilli, unit: sold[lineIndex]?.unit })).filter(({ name }) => name),
      receiptNo: sale?.receipt_no ?? "", customer: sale ? customer(sale) : "",
      returned: amountOf(record), refunds: record?.paidBackPesewas || null
    };
  };
  for (const record of read.returns ?? []) rows.push(returnRow(record, record, "itemsReturned"));
  for (const undo of read.returnUndos ?? []) rows.push(returnRow(undo, read.returned.get(undo.returnId), "returnUndone"));

  for (const record of read.corrections) {
    rows.push({ key: record.id, kind: "debtCorrected", at: record.createdAt, who: who(record.actorId), name: customer(record), before: record.previousBalancePesewas ?? null, after: record.newBalancePesewas ?? null, as: "money" });
  }

  const correctionOf = new Map(read.stock.filter((event) => event.correctionOf).map((event) => [event.correctionOf, event]));
  for (const event of read.stock) {
    const product = read.products.get(event.productId);
    const row = { key: event.id, at: event.createdAt, who: who(event.actorId), name: product?.name ?? "", unit: product?.unit, as: "quantity" };
    if (event.kind === "count") {
      // The first quantity of a new item is not a change, and neither is a count that found the same.
      if (event.reversalOf || event.opening || !event.signedQuantityMilli) continue;
      rows.push({ ...row, kind: "stockCounted", before: event.countedQuantityMilli - event.signedQuantityMilli, after: event.countedQuantityMilli, reason: event.reason ?? null });
    } else if (event.reversalOf) {
      const old = read.deliveries.get(event.reversalOf);
      const before = old?.signedQuantityMilli ?? -event.signedQuantityMilli;
      const corrected = correctionOf.get(event.reversalOf);
      if (!corrected) rows.push({ ...row, kind: "deliveryRemoved", before, after: 0 });
      else if (corrected.signedQuantityMilli !== before) rows.push({ ...row, kind: "deliveryCorrected", before, after: corrected.signedQuantityMilli });
      else {
        // Only the cost was corrected: a row with the two costs, and only for who may see one.
        const [oldCost, newCost] = [old?.unitCostPesewas ?? null, corrected.unitCostPesewas ?? null];
        if (seesProfit && oldCost !== newCost) rows.push({ ...row, kind: "deliveryCorrected", before: oldCost, after: newCost, as: "money" });
      }
    }
  }

  for (const change of read.changes) {
    const kind = CHANGE_KINDS[`${change.kind} ${change.thing}`];
    const at = changedAt(change);
    if (!kind || !(at >= start && at < end) || (kind === "cost" && !seesProfit)) continue;
    const priced = kind === "price" || kind === "cost";
    rows.push({
      key: `change-${change.n}`, kind, at, n: change.n, who: displayName(change.byName ?? "") || who(change.byId),
      name: change.thing === "customer" ? displayName(change.name ?? "") : change.name ?? "",
      ...(change.kind === "level_price" && change.levelName && { level: change.levelName }),
      before: priced ? change.old ?? null : null, after: priced ? change.new ?? null : null, as: priced ? "money" : null
    });
  }
  return rows;
}

// Pure. His own switch: it is of all his shops, so it stands with each one too.
export function viewerEventRows(events, { start, end }) {
  return events.filter(({ kind, at }) => EVENT_KINDS[kind] && at >= start && at < end)
    .map(({ id, kind, at, viewerName, byName }) => ({ key: `event-${id}`, kind: EVENT_KINDS[kind], at, allShops: true, who: displayName(byName ?? ""), name: displayName(viewerName ?? ""), before: null, after: null, as: null }));
}

// Newest first; for the same time the later one the server got.
export const newestFirst = (rows) => rows.sort((a, b) => b.at - a.at || (b.n ?? 0) - (a.n ?? 0));

// The shops that are whole on this phone (loadViewerShops' list). One that cannot be read is left out.
export async function readUndoneAndChanged({ shops, period, seesProfit }) {
  const range = { start: period.start, end: period.end, seesProfit };
  const rows = viewerEventRows(await keptViewerEvents(), range);
  for (const { id, name, whole } of shops) {
    if (!whole) continue;
    try {
      const read = await withCopy(id, (database) => readShopChanges(database, range));
      rows.push(...shopChangeRows(read, range).map((row) => ({ ...row, key: `${id}-${row.key}`, shop: name })));
    } catch (error) {
      console.warn("What was changed in a shop could not be read.", error?.message ?? error);
    }
  }
  return newestFirst(rows);
}
