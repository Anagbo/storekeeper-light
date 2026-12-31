import Dexie from "dexie";
import { db } from "../db/db.js";
import { matchesSearch } from "../lib/searchMatch.js";
import { debtPersonName } from "../lib/debtName.js";
import { RETURN_UNDO } from "../utils/returnsCounted.js";
import { owedByAge } from "./owedByAge.js";

export const OWED_PAGE_SIZE = 25;

function getDebtBalance(debt) {
  return debt.amountPesewas ?? 0;
}

// Wiring 32 and 22 "Nobody owes": a person is listed only with a balance above zero. A correction to
// zero leaves the debt unpaid with a zero balance, so status alone is not enough.
function isOwing(debt) {
  return debt?.status === "unpaid" && getDebtBalance(debt) > 0;
}

// Search on 32 (the same rule as 17, src/lib/searchMatch.js): name or phone.
export function matchesOwedSearch(customer, query) {
  return matchesSearch(query, customer?.customerName, customer?.phone);
}

// Every open debt, largest balance first (the order of the list). The Owed list, its counts, filters and search all
// use it, so nobody is missed. Reads the phone's own database only.
export async function loadAllUnpaidDebts(database = db) {
  const debts = (await database.debts.where("status").equals("unpaid").toArray()).filter(isOwing);
  return debts.sort((left, right) => getDebtBalance(right) - getDebtBalance(left) ||
    String(right.id).localeCompare(String(left.id)));
}

// Who owes you, by how long (rules_global.group_c point 5): what is owed now, with the records that date it.
// One indexed read gives the records of every person at once; cash sales have no person, so they are not in it.
// The debts and the records are read together, so a save or a sync in between cannot set them apart. Only the id
// and the name of a person go on from here, never the phone number.
export async function loadOwedByAge(now = Date.now(), database = db) {
  const customers = (await database.customers.toArray()).map(({ id, name }) => ({ id, name }));
  // The undo of a return names no person, so the undos are read beside them.
  const [debts, ofPeople, undos] = await database.transaction("r", database.debts, database.transactions, () => Promise.all([
    loadAllUnpaidDebts(database),
    database.transactions.where("customerId").above("").toArray(),
    database.transactions.where("type").equals(RETURN_UNDO).toArray()
  ]));
  const owed = groupUnpaidDebts(debts, customers)
    .map(({ id, customerId, customerName, balancePesewas }) => ({ id, customerId, name: customerName, pesewas: balancePesewas }));
  return owedByAge(owed, [...ofPeople, ...undos], now);
}

// A paid debt is due on no date (data model 1H-2: a payment no longer clears the agreed due date).
export function getDebtDueDate(debt) {
  if (!debt || debt.status === "paid") return "";
  return debt.isInstallmentPlan ? debt.nextDueDate ?? "" : debt.dueDate ?? "";
}

function daysUntilDue(dueDate, today = new Date()) {
  if (!dueDate) return null;
  const due = new Date(`${dueDate}T00:00:00`);
  const current = new Date(today);
  if (!Number.isFinite(due.getTime()) || !Number.isFinite(current.getTime())) return null;
  due.setHours(0, 0, 0, 0);
  current.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - current.getTime()) / 86_400_000);
}

export function isDebtLate(debt, today = new Date()) {
  const days = daysUntilDue(getDebtDueDate(debt), today);
  return days !== null && days < 0;
}

export function isDebtDueSoon(debt, today = new Date()) {
  const days = daysUntilDue(getDebtDueDate(debt), today);
  return days !== null && days >= 0 && days <= 7;
}

// rules_global.owed_redesign 2: the counts on the All / Late / Due soon tiles, with the same tests as the filter.
export const OWED_FILTERS = ["all", "late", "soon"];
export function matchesOwedFilter(customer, filter, today = new Date()) {
  if (filter === "late") return isDebtLate(customer.debt, today);
  if (filter === "soon") return isDebtDueSoon(customer.debt, today);
  return true;
}
export function owedFilterCounts(customers = [], today = new Date()) {
  return Object.fromEntries(OWED_FILTERS.map((filter) => [filter, customers.filter((customer) => matchesOwedFilter(customer, filter, today)).length]));
}
// The chips and the line under the title (owner 25 Dec 2026): the people behind ALL the open debts, never the rows
// that show. A debt that is paid or has nothing left does not count.
export function owedCounts(debts = [], today = new Date()) {
  return owedFilterCounts(groupUnpaidDebts(debts.filter(isOwing)), today);
}

export function getOwedCursor(debt) {
  const amountPesewas = getDebtBalance(debt);
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas < 0 || debt?.id === undefined) {
    throw new TypeError("An unpaid debt cursor requires a valid amount and ID.");
  }
  return { amountPesewas, id: debt.id };
}

function assertOwedPageSize(pageSize) {
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0 || pageSize > 100) {
    throw new RangeError("The Owed page size must be an integer between 1 and 100.");
  }
}

function assertOwedCursor(cursor) {
  if (cursor === null || cursor === undefined) return;
  if (!Number.isSafeInteger(cursor.amountPesewas) || cursor.amountPesewas < 0 || cursor.id === undefined) {
    throw new TypeError("The Owed cursor is invalid.");
  }
}

export async function loadUnpaidDebtPage({
  after = null,
  pageSize = OWED_PAGE_SIZE
} = {}, database = db) {
  assertOwedPageSize(pageSize);
  assertOwedCursor(after);
  const indexedDebts = database.debts.where("[status+amountPesewas+id]");
  const records = after
    ? await indexedDebts
        .below(["unpaid", after.amountPesewas, after.id])
        .filter(isOwing)
        .reverse()
        .limit(pageSize + 1)
        .toArray()
    : await indexedDebts
        .above(["unpaid", 0, 0])
        .filter(isOwing)
        .reverse()
        .limit(pageSize + 1)
        .toArray();
  const hasMore = records.length > pageSize;
  const debts = hasMore ? records.slice(0, pageSize) : records;
  return {
    debts,
    hasMore,
    nextCursor: hasMore ? getOwedCursor(debts[debts.length - 1]) : null
  };
}

export function groupUnpaidDebts(debts, customers = []) {
  const customersById = new Map(customers.map((customer) => [customer.id, customer]));
  const grouped = new Map();
  for (const debt of debts) {
    if (getDebtBalance(debt) <= 0) continue;
    // One row per person id (data model 1C): two people with the same name are two rows.
    const key = debt.customerId || `unnamed:${debt.id}`;
    const customer = debt.customerId ? customersById.get(debt.customerId) : null;
    const name = debtPersonName(debt, customer);
    const existing = grouped.get(key);
    if (existing) {
      existing.balancePesewas += getDebtBalance(debt);
      existing.debtIds.push(debt.id);
      if (!existing.debt || (
        getDebtDueDate(debt) &&
        (!getDebtDueDate(existing.debt) ||
          getDebtDueDate(debt) < getDebtDueDate(existing.debt))
      )) existing.debt = debt;
      existing.phone ||= customer?.phone || debt.phone || debt.customer_phone || "";
      existing.ghanaCardNumber ||= customer?.ghanaCardNumber || debt.ghanaCardNumber || "";
      continue;
    }
    grouped.set(key, {
      id: key,
      customerId: debt.customerId ?? customer?.id ?? "",
      customerName: name || "Unnamed customer",
      phone: customer?.phone || debt.phone || debt.customer_phone || "",
      ghanaCardNumber: customer?.ghanaCardNumber || debt.ghanaCardNumber || "",
      balancePesewas: getDebtBalance(debt),
      debtIds: [debt.id],
      debt,
      representativeDebtId: debt.id
    });
  }
  return [...grouped.values()].sort((left, right) =>
    right.balancePesewas - left.balancePesewas ||
    left.customerName.localeCompare(right.customerName) ||
    left.id.localeCompare(right.id)
  );
}
