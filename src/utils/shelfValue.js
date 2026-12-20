import { lineTotalPesewas } from "../lib/quantity.js";

// rules_global.stock_leftovers point 4: what the goods on the shelf cost, at what was paid for each delivery.
// Pure: no database, no clock, no can(). It is not profit and never joins a profit figure; nothing is stored.

// What one item has on hand, at cost. Sales took the oldest first, so the NEWEST batches are kept until they cover
// what is on hand: a batch can have more left than that (sales from before any stock are never repaid by a
// delivery). pesewas: BigInt, null when no batch that is kept has a cost. noCost: a batch that is kept has none.
function itemValue({ batches, onHandMilli }) {
  let room = onHandMilli;
  let pesewas = null;
  let noCost = false;
  for (let index = batches.length - 1; index >= 0 && room > 0; index -= 1) {
    const { leftMilli, unitCostPesewas } = batches[index];
    const keptMilli = Math.min(room, leftMilli);
    if (keptMilli <= 0) continue;
    room -= keptMilli;
    if (unitCostPesewas === null) noCost = true;
    else pesewas = (pesewas ?? 0n) + BigInt(lineTotalPesewas(unitCostPesewas, keptMilli));
  }
  return { pesewas, noCost };
}

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

// items: Map(itemId -> the loader's figures, read with their costs), counted items only. names: Map(itemId -> name)
// of the items that are not removed. An item whose unit changed after it was sold has no batch figures
// (rules_global.batch_engine point 7), so it has no value either.
// { totalPesewas, rows, noCostItems }: rows are { id, name, pesewas }, biggest first; the money is BigInt.
// noCostItems: how many items have something on hand with no cost, which is in no row and not in the total.
export function shelfValue(items, names) {
  const rows = [];
  let totalPesewas = 0n;
  let noCostItems = 0;
  for (const [id, figures] of items) {
    if (!names.has(id) || figures.unitChanged) continue;
    const { pesewas, noCost } = itemValue(figures);
    if (noCost) noCostItems += 1;
    if (pesewas === null) continue;
    totalPesewas += pesewas;
    rows.push({ id, name: names.get(id), pesewas });
  }
  rows.sort((a, b) => compare(b.pesewas, a.pesewas) || compare(a.name, b.name) || compare(a.id, b.id));
  return { totalPesewas, rows, noCostItems };
}
