import { isRecordId } from "../lib/ids.js";
import { saleLines as linesOfSale } from "../lib/itemProfit.js";
import { isQuantityMilli, lineTotalPesewas } from "../lib/quantity.js";
import { DEFAULT_UNIT } from "../lib/units.js";
import { STOCK_SALE_TYPES } from "./derivedStock.js";
import { countSaleReturns } from "./returnsCounted.js";

// rules_global.batch_engine: which delivery (or opening stock, or found stock) each sale and loss took
// its goods from, oldest first, worked out when read. An estimate: the shop may sell the newest first.
// Pure: no database, no clock, no can(). Nothing here changes on hand, a sale or the profit of My money.
//
// Always true: on hand = what the batches have left - unassigned outstanding - before outstanding.

// The key of lostByReason for a loss that says no reason (a count that was lower, without why).
export const NO_REASON = "none";

const isWholeMoney = (value) => Number.isSafeInteger(value) && value >= 0;
const costOf = (value) => (isWholeMoney(value) ? value : null);

function add(total, amount) {
  const sum = total + amount;
  if (!Number.isSafeInteger(sum)) throw new RangeError("The stock total is too large.");
  return sum;
}

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

// The order of the first key that differs. Ids compare as plain text, so every phone gets the same order.
function compareKeys(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    const order = compare(left[index], right[index]);
    if (order) return order;
  }
  return 0;
}

// Adds the item lines of these sales to linesByProduct, a Map(productId -> lines), and returns it: one pass
// over the sales for any number of items. wantedIds null = every item. Lines of undone sales are added too;
// allocateStockBatches leaves them out (reversedSaleIds, from collectSaleReversals). Keypad and Other amount
// lines have no productId and never join a batch.
// returnsBySale (liveReturnsBySale): a line of which something came back also says how much went back on the shelf
// (shelfMilli) and what was refunded for it, whatever became of the goods (refundPesewas). The rest is as it was sold.
export function collectSaleLines(linesByProduct, transactions, wantedIds = null, returnsBySale = null) {
  const wanted = wantedIds && !(wantedIds instanceof Set) ? new Set(wantedIds) : wantedIds;
  for (const transaction of transactions) {
    if (!STOCK_SALE_TYPES.includes(transaction.type)) continue;
    const returns = returnsBySale?.get(transaction.id);
    const backByLine = returns && returnedByLine(transaction, returns);
    linesOfSale(transaction).forEach((line, position) => {
      const productId = line?.productId;
      if (!isRecordId(productId) || (wanted && !wanted.has(productId)) || !isQuantityMilli(line.quantityMilli)) return;
      if (!linesByProduct.has(productId)) linesByProduct.set(productId, []);
      linesByProduct.get(productId).push({
        saleId: transaction.id,
        createdAt: transaction.createdAt,
        position,
        productId,
        quantityMilli: line.quantityMilli,
        unit: line.unit,
        unitPricePesewas: line.unitPricePesewas,
        cost_at_sale_pesewas: line.cost_at_sale_pesewas,
        ...backByLine?.get(position)
      });
    });
  }
  return linesByProduct;
}

// What came back of a sale, by line, over all its returns that stand: { shelfMilli, refundPesewas }.
function returnedByLine(sale, returns) {
  const back = new Map();
  for (const { lines } of countSaleReturns(sale, returns)) {
    for (const { lineIndex, quantityMilli, refundPesewas, destination } of lines) {
      const before = back.get(lineIndex) ?? { shelfMilli: 0, refundPesewas: 0 };
      back.set(lineIndex, {
        shelfMilli: add(before.shelfMilli, destination === "shelf" ? quantityMilli : 0),
        refundPesewas: add(before.refundPesewas, refundPesewas)
      });
    }
  }
  return back;
}

const lineSales = (line) => line.salesPesewas ?? lineTotalPesewas(line.unitPricePesewas, line.quantityMilli);

// A line as the batches see it: what went back on the shelf was never taken from one, so it is not in the sequence;
// damaged goods stay sold (the batch lost them). The refund of both comes off what the line brought in. null when all
// of it went back on the shelf.
function withoutReturned(line) {
  if (line.refundPesewas === undefined) return line;
  const quantityMilli = line.quantityMilli - line.shelfMilli;
  return quantityMilli > 0 ? { ...line, quantityMilli, salesPesewas: Math.max(0, lineSales(line) - line.refundPesewas) } : null;
}

// The item's stock events without the reversed ones. An event and its reversal go as a pair. A reversal whose
// original is not here (or was already paired) stays and is used by its sign, so the total is still on hand.
function standingEvents(productId, stockEvents) {
  const events = stockEvents.filter((event) => event.productId === productId && Number.isSafeInteger(event.signedQuantityMilli));
  const byId = new Map(events.map((event) => [event.id, event]));
  const paired = new Set();
  const reversals = events.filter((event) => event.reversalOf)
    .sort((left, right) => compareKeys([left.createdAt, left.id], [right.createdAt, right.id]));
  for (const reversal of reversals) {
    const original = byId.get(reversal.reversalOf);
    if (!original || paired.has(original.id) || paired.has(reversal.id)) continue;
    if (original.signedQuantityMilli + reversal.signedQuantityMilli !== 0) continue;
    paired.add(original.id).add(reversal.id);
  }
  return events.filter((event) => !paired.has(event.id));
}

const arrivalOf = (event) => (Number.isSafeInteger(event.arrivedAt) ? event.arrivedAt : event.createdAt);

// rules_global.delivery_correction point 8a: the first line a corrected one replaced (correctionOf, link by
// link), or the event itself. A link that is not on this phone ends the walk; a loop of links cannot hang it.
export function firstOriginal(event, byId) {
  const seen = new Set();
  let first = event;
  while (first.correctionOf && !seen.has(first.id) && byId.has(first.correctionOf)) {
    seen.add(first.id);
    first = byId.get(first.correctionOf);
  }
  return first;
}

// The order among what adds stock: the day it arrived, then when its first original was saved, then that
// one's id, so a corrected line keeps its place. Its own id last: two phones may have corrected one line.
function arrivalKey(event, byId) {
  const first = firstOriginal(event, byId);
  return [arrivalOf(event), first.createdAt, first.id, event.id];
}

const eventsById = (stockEvents) => new Map(stockEvents.map((event) => [event.id, event]));

// The item's newest delivery line that was not reversed, by the order above, or null.
export function newestDelivery(productId, stockEvents) {
  const byId = eventsById(stockEvents);
  return standingEvents(productId, stockEvents)
    .filter((event) => event.signedQuantityMilli > 0 && sourceOf(event) === "delivery")
    .sort((left, right) => compareKeys(arrivalKey(left, byId), arrivalKey(right, byId)))
    .at(-1) ?? null;
}

// Everything that happened to the item, in the order of rule 2. What adds stock comes before a sale or a loss
// of the same millisecond. The opening stock is the first batch: an earlier one is placed just after it.
// byId: every event of the item, the reversed ones too.
function timeline(events, lines, byId) {
  const opening = events.filter((event) => event.opening === true && event.signedQuantityMilli > 0)
    .sort((left, right) => compareKeys([left.createdAt, left.id], [right.createdAt, right.id]))[0];
  const steps = events.map((event) => {
    if (event.signedQuantityMilli <= 0) return { event, key: [event.createdAt, 1, event.id, 0, 0] };
    const arrival = arrivalOf(event);
    const placedAt = opening ? Math.max(arrival, opening.createdAt) : arrival;
    return { event, key: [placedAt, 0, event === opening ? 0 : 1, ...arrivalKey(event, byId)] };
  });
  for (const line of lines) steps.push({ line, key: [line.createdAt, 1, line.saleId, line.position, 0] });
  return steps.sort((left, right) => compareKeys(left.key, right.key));
}

function sourceOf(event) {
  if (event.opening === true) return "opening";
  return event.kind === "in" && !event.reversalOf ? "delivery" : "found";
}

// Local calendar days from one time to another, never below 0 (Date.UTC: a clock change is not a day).
function localDays(from, to) {
  if (from === null || to === null) return null;
  const dayNumber = (time) => {
    const date = new Date(time);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  };
  return Math.max(0, dayNumber(to) - dayNumber(from));
}

// Splits a line total by quantity: each part rounded down, the last part takes the remainder.
function splitPesewas(totalPesewas, quantities) {
  const quantityMilli = quantities.reduce(add, 0);
  let remaining = totalPesewas;
  return quantities.map((quantity, index) => {
    const part = index === quantities.length - 1
      ? remaining
      : Number((BigInt(totalPesewas) * BigInt(quantity)) / BigInt(quantityMilli));
    remaining -= part;
    return part;
  });
}

// Sales that no batch gave: their cost is the item's cost at the sale. One line without a cost leaves the
// group's cost and profit unknown (null), never a figure that only looks complete.
function newGroup() {
  return { soldMilli: 0, outstandingMilli: 0, salesPesewas: 0, costPesewas: 0, profitPesewas: 0 };
}

function addToGroup(group, line, quantityMilli, salesPesewas) {
  const cost = costOf(line.cost_at_sale_pesewas);
  group.soldMilli = add(group.soldMilli, quantityMilli);
  group.salesPesewas = add(group.salesPesewas, salesPesewas);
  group.costPesewas = cost === null || group.costPesewas === null
    ? null
    : add(group.costPesewas, lineTotalPesewas(cost, quantityMilli));
  group.profitPesewas = group.costPesewas === null ? null : group.salesPesewas - group.costPesewas;
}

function newBatch(event, quantityMilli, countTimes) {
  const source = sourceOf(event);
  const arrivedAt = arrivalOf(event);
  return {
    id: event.id,
    source,
    deliveryId: event.deliveryId ?? null,
    arrivedAt,
    recordedAt: event.createdAt,
    quantityMilli,
    unitCostPesewas: source === "found" ? null : costOf(event.unitCostPesewas),
    soldMilli: 0,
    lostMilli: 0,
    lostByReason: {},
    leftMilli: quantityMilli,
    salesPesewas: 0,
    costOfSoldPesewas: null,
    profitPesewas: null,
    lossCostPesewas: null,
    firstSaleAt: null,
    lastSaleAt: null,
    soldOutAt: null,
    soldOutBy: null,
    daysToSellOut: null,
    daysSelling: null,
    soldBeforeArrivalMilli: 0,
    // Detected, not repaired: a count already held these goods when the delivery was recorded.
    countedBeforeRecorded: source === "delivery" && countTimes.some((time) => arrivedAt < time && event.createdAt > time)
  };
}

// One item. stockEvents: its stock events. saleLines: its lines from collectSaleLines. reversedSaleIds: the
// undone sales; they are left out, as if they never happened. Quantities are thousandths, money whole pesewas,
// times milliseconds.
export function allocateStockBatches({ productId, unit, stockEvents = [], saleLines = [], reversedSaleIds = [] }) {
  const reversed = reversedSaleIds instanceof Set ? reversedSaleIds : new Set(reversedSaleIds);
  const events = standingEvents(productId, stockEvents);
  const lines = saleLines.filter((line) => line.productId === productId && !reversed.has(line.saleId));
  const isCount = (event) => event.kind === "count" && !event.reversalOf;
  const countTimes = events.filter(isCount).map((event) => event.createdAt);

  const batches = [];
  const unassigned = newGroup();
  const before = newGroup();
  // What each line took from each batch, for the money: { line, parts: Map(batch -> quantityMilli) }.
  const soldLines = [];
  // Sales and losses that no batch could give, oldest first: { take, quantityMilli }.
  let outstanding = [];
  let oldest = 0;
  let started = false;
  let soldMilli = 0;
  let lostMilli = 0;

  // A batch gives goods to a sale or a loss (`take`: at, and parts for a sale or a reason for a loss).
  const give = (batch, take, quantityMilli) => {
    batch.leftMilli -= quantityMilli;
    if (take.parts) {
      take.parts.set(batch, (take.parts.get(batch) ?? 0) + quantityMilli);
      batch.soldMilli += quantityMilli;
      batch.firstSaleAt = batch.firstSaleAt === null ? take.at : Math.min(batch.firstSaleAt, take.at);
      batch.lastSaleAt = batch.lastSaleAt === null ? take.at : Math.max(batch.lastSaleAt, take.at);
    } else {
      batch.lostMilli += quantityMilli;
      batch.lostByReason[take.reason] = (batch.lostByReason[take.reason] ?? 0) + quantityMilli;
    }
    if (batch.leftMilli === 0) {
      batch.soldOutAt = take.at;
      batch.soldOutBy = take.parts ? "sale" : "loss";
    }
  };

  const takeFromOldest = (take, quantityMilli) => {
    let needed = quantityMilli;
    while (needed > 0 && oldest < batches.length) {
      const batch = batches[oldest];
      const given = Math.min(needed, batch.leftMilli);
      if (given > 0) give(batch, take, given);
      needed -= given;
      if (batch.leftMilli === 0) oldest += 1;
    }
    if (needed > 0) outstanding.push({ take, quantityMilli: needed });
  };

  const lose = (event, quantityMilli) => {
    if (quantityMilli <= 0) return;
    lostMilli = add(lostMilli, quantityMilli);
    takeFromOldest({ at: event.createdAt, reason: event.reason ?? NO_REASON }, quantityMilli);
  };

  // Uses up to quantityMilli for what is still outstanding, oldest first, and returns what is not needed.
  const cover = (quantityMilli, onCovered = () => {}) => {
    let available = quantityMilli;
    for (const entry of outstanding) {
      const covered = Math.min(available, entry.quantityMilli);
      if (covered === 0) break;
      entry.quantityMilli -= covered;
      available -= covered;
      onCovered(entry.take, covered);
    }
    outstanding = outstanding.filter((entry) => entry.quantityMilli > 0);
    return available;
  };

  const addStock = (event) => {
    const quantityMilli = event.signedQuantityMilli;
    if (sourceOf(event) === "delivery") {
      const batch = newBatch(event, quantityMilli, countTimes);
      batches.push(batch);
      // Goods sold before their delivery was recorded came from this delivery.
      cover(quantityMilli, (take, covered) => {
        give(batch, take, covered);
        if (take.parts) batch.soldBeforeArrivalMilli += covered;
      });
      return;
    }
    // The plus of a count also repays what on hand was below zero. Only the rest is stock.
    const repaid = Math.min(before.outstandingMilli, quantityMilli);
    before.outstandingMilli -= repaid;
    const rest = cover(quantityMilli - repaid);
    if (rest > 0) batches.push(newBatch(event, rest, countTimes));
  };

  for (const { event, line } of timeline(events, lines.map(withoutReturned).filter(Boolean), eventsById(stockEvents))) {
    if (line) {
      soldMilli = add(soldMilli, line.quantityMilli);
      if (!started) {
        before.outstandingMilli = add(before.outstandingMilli, line.quantityMilli);
        addToGroup(before, line, line.quantityMilli, lineSales(line));
        continue;
      }
      const take = { at: line.createdAt, line, parts: new Map() };
      soldLines.push(take);
      takeFromOldest(take, line.quantityMilli);
      continue;
    }
    started = true;
    if (event.signedQuantityMilli > 0) addStock(event);
    else lose(event, -event.signedQuantityMilli);
    // A count closes `before`: the part it did not repay is goods that are not on the shelf.
    if (isCount(event) && before.outstandingMilli > 0) {
      const open = before.outstandingMilli;
      before.outstandingMilli = 0;
      lose(event, open);
    }
  }

  // The money, once every quantity is in its place: batches in order, then what no batch gave.
  for (const { line, parts } of soldLines) {
    const given = [...parts.values()].reduce(add, 0);
    const missing = line.quantityMilli - given;
    const quantities = missing > 0 ? [...parts.values(), missing] : [...parts.values()];
    const money = splitPesewas(lineSales(line), quantities);
    [...parts.keys()].forEach((batch, index) => {
      batch.salesPesewas = add(batch.salesPesewas, money[index]);
    });
    if (missing > 0) addToGroup(unassigned, line, missing, money.at(-1));
  }
  unassigned.outstandingMilli = outstanding.reduce((total, entry) => add(total, entry.quantityMilli), 0);

  let leftMilli = 0;
  let costedSoldMilli = 0;
  let profitPesewas = null;
  for (const batch of batches) {
    leftMilli = add(leftMilli, batch.leftMilli);
    batch.daysToSellOut = localDays(batch.arrivedAt, batch.soldOutAt);
    batch.daysSelling = localDays(batch.firstSaleAt, batch.lastSaleAt);
    if (batch.unitCostPesewas === null) continue;
    batch.costOfSoldPesewas = lineTotalPesewas(batch.unitCostPesewas, batch.soldMilli);
    batch.profitPesewas = batch.salesPesewas - batch.costOfSoldPesewas;
    batch.lossCostPesewas = lineTotalPesewas(batch.unitCostPesewas, batch.lostMilli);
    costedSoldMilli = add(costedSoldMilli, batch.soldMilli);
    profitPesewas = add(profitPesewas ?? 0, batch.profitPesewas);
  }

  return {
    productId,
    unit,
    unitChanged: lines.some((line) => (line.unit ?? DEFAULT_UNIT) !== (unit ?? DEFAULT_UNIT)),
    batches,
    soldMilli,
    lostMilli,
    leftMilli,
    onHandMilli: leftMilli - unassigned.outstandingMilli - before.outstandingMilli,
    // The item's latest sale that was not undone, whatever batch gave it (or none did) and also when its goods came
    // back (sales stay as sold); null = never sold.
    lastSaleAt: lines.reduce((last, { createdAt }) => (last === null || createdAt > last ? createdAt : last), null),
    unassigned,
    before,
    costedSoldMilli,
    profitPesewas
  };
}
