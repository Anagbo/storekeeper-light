import { hasSignedAmount } from "../utils/derivedBalances.js";
import { isValidDateString, localDateString } from "../utils/installments.js";
import { countedReturns } from "../utils/returnsCounted.js";

// rules_global.group_c point 5: what each person owes now, by how long they have owed it. Payments clear the
// oldest credit first, so what is still owed is the newest credit; each credit is counted without what was returned
// of it (as owedOnSale in returns/returnRules.js). Age is in whole calendar days on the phone’s
// clock; day 0 is today.

// Oldest first. from: the youngest age in days that is in the band.
const BANDS = Object.freeze([{ id: "over90", from: 91 }, { id: "to90", from: 31 }, { id: "to30", from: 8 }, { id: "to7", from: 0 }]);
const OLDEST = BANDS[0].id;

const dayNumber = (day) => {
  const [year, month, date] = day.split("-").map(Number);
  return Date.UTC(year, month - 1, date) / 86_400_000;
};

// A day ahead of the clock (another phone's clock) is as young as today.
const bandOf = (day, today) => (BANDS.find(({ from }) => dayNumber(today) - dayNumber(day) >= from) ?? BANDS.at(-1)).id;

// The day a credit was taken: Taken on, else the day it was saved. "" when the record has neither.
export function dayOf(record) {
  if (isValidDateString(record.takenOn)) return record.takenOn;
  const saved = new Date(record.createdAt ?? NaN);
  return Number.isFinite(saved.getTime()) ? localDateString(saved) : "";
}

// What adds to a debt. An undone payment raises the balance too, but it is no new credit: the old credit is
// owed again. (With dayOf also what a return asks: src/pos/returns/returnRules.js.)
export const isAddition = (record) => hasSignedAmount(record) && record.signedAmountPesewas > 0 && record.type !== "income_reversal";

// What returns (2.5.0) took off the debt of each sale: a Map saleId -> pesewas. A return comes off its own sale, never
// off the oldest credit as a payment does. transactions: also the undos of returns, which name no person.
export function returnedOffSales(transactions) {
  const off = new Map();
  for (const { record, offDebtPesewas } of countedReturns(transactions)) off.set(record.saleId, (off.get(record.saleId) ?? 0) + offDebtPesewas);
  return off;
}

function add(total, pesewas) {
  const sum = total + pesewas;
  if (!Number.isSafeInteger(sum)) throw new RangeError("What is owed exceeds the supported amount.");
  return sum;
}

/**
 * owed: [{ id, customerId, name, pesewas }], one for each person, pesewas what they owe now. transactions: the
 * records of those people (others are passed over). Gives:
 * - bands, oldest first: { id, pesewas, people }. Each balance is split over the bands by its unpaid credits, so
 *   the bands add up to totalPesewas exactly. A person is in the `people` of every band they owe in, with only their
 *   part in it, so the people of a band add up to it, and sinceDay, the day of the oldest unpaid credit of that part;
 *   biggest part first (rules_global.phone_download (b), 24 Dec 2026).
 * - uncounted: how many people owe more than their records show. That part is in the oldest band and, as no
 *   record dates it, sinceDay is "".
 */
export function owedByAge(owed, transactions, now = Date.now()) {
  const today = localDateString(new Date(now));
  const additions = new Map(owed.filter(({ customerId, pesewas }) => customerId && pesewas > 0).map(({ customerId }) => [customerId, []]));
  const returned = returnedOffSales(transactions);
  for (const record of transactions) {
    if (!isAddition(record)) continue;
    const day = dayOf(record);
    const pesewas = record.signedAmountPesewas - (returned.get(record.id) ?? 0);
    if (day && pesewas > 0) additions.get(record.customerId)?.push({ day, pesewas });
  }

  const bands = new Map(BANDS.map(({ id }) => [id, { id, pesewas: 0, people: [] }]));
  let totalPesewas = 0;
  let uncounted = 0;
  for (const { id, customerId, name, pesewas } of owed) {
    if (!(pesewas > 0)) continue;
    totalPesewas = add(totalPesewas, pesewas);
    let left = pesewas;
    // The person's part in each band. The newest credit comes first, so the last day set is the oldest of the band.
    const parts = new Map();
    const owe = (bandId, slice, sinceDay) => {
      parts.set(bandId, { pesewas: add(parts.get(bandId)?.pesewas ?? 0, slice), sinceDay });
      left -= slice;
    };
    const newestFirst = (additions.get(customerId) ?? []).sort((a, b) => b.day.localeCompare(a.day));
    for (const addition of newestFirst) {
      if (left === 0) break;
      owe(bandOf(addition.day, today), Math.min(left, addition.pesewas), addition.day);
    }
    if (left > 0) {
      owe(OLDEST, left, "");
      uncounted += 1;
    }
    for (const [bandId, part] of parts) {
      const band = bands.get(bandId);
      band.pesewas = add(band.pesewas, part.pesewas);
      band.people.push({ id, name, ...part });
    }
  }
  for (const band of bands.values()) band.people.sort((a, b) => b.pesewas - a.pesewas || a.name.localeCompare(b.name));
  return { totalPesewas, bands: [...bands.values()], uncounted };
}
