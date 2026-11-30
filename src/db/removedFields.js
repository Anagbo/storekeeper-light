// Data model 1H-1: fields removed so each fact has one source of truth. No record writes them; a
// record (or a debt snapshot inside a transaction) that still carries one is reported by the
// consistency check and refused by a backup restore.
// debts.total_owed -> amountPesewas, debts.created_at -> createdAt, debts.last_reminder_date (always
// null; reminders are their own events), transactions.timestamp -> createdAt.
export const REMOVED_FIELDS = Object.freeze({
  debts: Object.freeze(["total_owed", "created_at", "last_reminder_date"]),
  transactions: Object.freeze(["timestamp"])
});

const DEBT_SNAPSHOTS = ["debtBefore", "debtAfter"];

const has = (record, field) => record != null && typeof record === "object" && Object.hasOwn(record, field);

// The first removed field this record still carries ("debtAfter.total_owed" for a snapshot), or "".
export function removedFieldOf(tableName, record) {
  for (const field of REMOVED_FIELDS[tableName] ?? []) {
    if (has(record, field)) return field;
  }
  if (tableName === "transactions") {
    for (const snapshot of DEBT_SNAPSHOTS) {
      for (const field of REMOVED_FIELDS.debts) {
        if (has(record?.[snapshot], field)) return `${snapshot}.${field}`;
      }
    }
  }
  return "";
}
