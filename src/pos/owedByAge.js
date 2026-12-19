import { hasSignedAmount } from "../utils/derivedBalances.js";
import { isValidDateString, localDateString } from "../utils/installments.js";

// rules_global.group_c point 5: what each person owes now, by how long they have owed it. Payments clear the
// oldest credit first, so what is still owed is the newest credit. Age is in whole calendar days on the phone’s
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
function dayOf(record) {
  if (isValidDateString(record.takenOn)) return record.takenOn;
  const saved = new Date(record.createdAt ?? NaN);
  return Number.isFinite(saved.getTime()) ? localDateString(saved) : "";
}

// What adds to a debt. An undone payment raises the balance too, but it is no new credit: the old credit is
// owed again.
const isAddition = (record) => hasSignedAmount(record) && record.signedAmountPesewas > 0 && record.type !== "income_reversal";

function add(total, pesewas) {
  const sum = total + pesewas;
  if (!Number.isSafeInteger(sum)) throw new RangeError("What is owed exceeds the supported amount.");
  return sum;
}

/**
 * owed: [{ id, customerId, name, pesewas }], one for each person, pesewas what they owe now. transactions: the
 * records of those people (others are passed over). Gives:
 * - bands, oldest first: { id, pesewas, people }. Each balance is split over the bands by its unpaid credits, so
 *   the bands add up to totalPesewas exactly. A person is in `people` once, under their oldest band, with their
 *   whole balance and sinceDay, the day of their oldest unpaid credit; biggest balance first.
 * - uncounted: how many people owe more than their records show. That part is in the oldest band and, as no
 *   record dates it, sinceDay is "".
 */
export function owedByAge(owed, transactions, now = Date.now()) {
  const today = localDateString(new Date(now));
  const additions = new Map(owed.filter(({ customerId, pesewas }) => customerId && pesewas > 0).map(({ customerId }) => [customerId, []]));
  for (const record of transactions) {
    if (!isAddition(record)) continue;
    const day = dayOf(record);
    if (day) additions.get(record.customerId)?.push({ day, pesewas: record.signedAmountPesewas });
  }

  const bands = new Map(BANDS.map(({ id }) => [id, { id, pesewas: 0, people: [] }]));
  let totalPesewas = 0;
  let uncounted = 0;
  for (const { id, customerId, name, pesewas } of owed) {
    if (!(pesewas > 0)) continue;
    totalPesewas = add(totalPesewas, pesewas);
    let left = pesewas;
    let sinceDay = "";
    const newestFirst = (additions.get(customerId) ?? []).sort((a, b) => b.day.localeCompare(a.day));
    for (const addition of newestFirst) {
      if (left === 0) break;
      const slice = Math.min(left, addition.pesewas);
      const band = bands.get(bandOf(addition.day, today));
      band.pesewas = add(band.pesewas, slice);
      left -= slice;
      sinceDay = addition.day;
    }
    if (left > 0) {
      bands.get(OLDEST).pesewas = add(bands.get(OLDEST).pesewas, left);
      uncounted += 1;
      sinceDay = "";
    }
    bands.get(sinceDay ? bandOf(sinceDay, today) : OLDEST).people.push({ id, name, pesewas, sinceDay });
  }
  for (const band of bands.values()) band.people.sort((a, b) => b.pesewas - a.pesewas || a.name.localeCompare(b.name));
  return { totalPesewas, bands: [...bands.values()], uncounted };
}
