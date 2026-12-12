import Dexie from "dexie";
import { isSaleRecord } from "../utils/financials.js";

// Wiring 24 SELLER TAG ON EVERY PHONE (12 Dec 2026): who has sold in this shop, as a small remembered
// set on the phone, so "the shop has more than one seller" never needs a scan of the sales history.
// Device-local syncState rows (never synced, never in a backup), one per person: "saleSeller:{userId}".
// Filled when a sale is saved here (addEvent) or pulled (applyPullPage). Ids only, never names.
const PREFIX = "saleSeller:";

// The person a sale is by: the seller chosen on a shared phone, else the record's author.
export function sellerOfRecord(record) {
  if (!isSaleRecord(record)) return null;
  const id = (typeof record.soldBy === "string" && record.soldBy) || record.actorId;
  return typeof id === "string" && id ? id : null;
}

// Inside a transaction that holds syncState (a pull page).
export async function rememberSaleSellers(database, ids) {
  const rows = [...new Set(ids)].filter(Boolean).map((id) => ({ key: PREFIX + id }));
  if (rows.length) await database.syncState.bulkPut(rows);
}

// After a sale saved here: its own transaction may not hold syncState, so this runs outside it and
// can never fail the sale.
export function noteLocalSale(database, record) {
  const id = sellerOfRecord(record);
  if (!id || !database?.syncState) return;
  Dexie.ignoreTransaction(() => database.syncState.put({ key: PREFIX + id })).catch(() => {});
}

export async function rememberedSaleSellers(database) {
  const keys = await database.syncState.where("key").startsWith(PREFIX).primaryKeys();
  return new Set(keys.map((key) => key.slice(PREFIX.length)));
}
