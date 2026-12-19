import assert from "node:assert/strict";
import { createProduct } from "../../src/db/products.js";
import { recordCashSale, undoCashSale } from "../../src/db/sales.js";
import { recordStockAdjust, recordStockArrived, recordStockCount, reverseStockEvent } from "../../src/db/stock.js";
import { applyPullPage } from "../../src/sync/pull.js";
import { eventToWire } from "../../src/sync/wire.js";
import { productIdFor, sale, saleLine, saleReversal } from "./builders.js";

// The seeded stock sequences shared by stockCacheProperty and stockBatchesProperty: every write path that
// changes stock, through the app's own saves and pulls.
export const SHOP_ID = productIdFor(100);
export const OTHER_DEVICE = "stock-property-other-device";
export const SEEDS = Array.from({ length: 32 }, (_, index) => index + 1);
const STEPS = 50;
export const ITEMS = {
  rice: { name: "Rice", unit: "piece", countedQuantityMilli: 15_000 },
  sugar: { name: "Sugar", unit: "kg", countedQuantityMilli: 7_500 },
  beans: { name: "Beans", unit: "piece", countedQuantityMilli: 10_000 },
  soap: { name: "Soap", unit: "piece", countedQuantityMilli: null }
};

export function randomBelow(seed) {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 0x1_0000_0000) * limit);
  };
}

export function shuffle(list, random) {
  const shuffled = [...list];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = random(index + 1);
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

// batches: also deliveries with a cost and an earlier day, and reversed stock events. Without it the
// sequences are the ones stockCacheProperty always had.
export function generateSteps(seed, { batches = false } = {}) {
  const random = randomBelow(seed);
  const tracked = () => ["rice", "sugar"][random(2)];
  const quantity = (item) => (1 + random(5)) * (ITEMS[item].unit === "kg" ? 250 : 1_000);
  const line = (item) => ({ item, quantityMilli: quantity(item) });
  let trackBeans = true;
  const actions = [
    () => ({ kind: "sale", lines: [line(tracked())] }),
    () => {
      const item = tracked();
      const other = item === "rice" ? "sugar" : "rice";
      return { kind: "sale", lines: [line(item), line(other), line(item), line("beans")] };
    },
    () => ({ kind: "sale", lines: [line("soap")] }),
    () => ({ kind: "arrival", lines: [line("rice"), line("sugar")] }),
    () => {
      const { item, quantityMilli } = line(tracked());
      return { kind: "correction", item, signedQuantityMilli: random(2) ? quantityMilli : -quantityMilli };
    },
    () => {
      const item = tracked();
      return { kind: "count", item, countedQuantityMilli: random(2) ? quantity(item) : 0 };
    },
    () => ({ kind: "pulled sale", lines: [line(tracked()), line("beans")] }),
    () => {
      trackBeans = !trackBeans;
      return { kind: "pulled product", item: "beans", trackStock: trackBeans };
    },
    // `pick` chooses among the sales saved so far, undone ones too: a second undo here is
    // refused, a second reversal from the other phone changes nothing.
    () => ({ kind: "void", pick: random(1_000) }),
    () => ({ kind: "pulled void", pick: random(1_000) })
  ];
  if (batches) {
    actions.push(
      () => ({
        kind: "arrival",
        daysBack: 1 + random(8),
        lines: [{ ...line("rice"), unitCostPesewas: random(300) }, line("sugar")]
      }),
      () => ({ kind: "stock reversal", pick: random(1_000) })
    );
  }

  // Shuffle five blocks of all the actions so every sequence exercises every write path.
  const steps = [];
  for (let block = 0; block < 5; block += 1) {
    steps.push(...shuffle(actions, random).map((action) => action()));
  }
  return steps.slice(0, STEPS);
}

export async function seedProducts({ pricePesewas = 500 } = {}) {
  const products = {};
  for (const [item, { name, unit, countedQuantityMilli }] of Object.entries(ITEMS)) {
    const stock = countedQuantityMilli === null ? undefined : { trackStock: true, unit, countedQuantityMilli };
    products[item] = await createProduct({ name, pricePesewas, stock });
  }
  return products;
}

function daysBefore(now, days) {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days).getTime();
}

// `voided`: the ids of the sales this sequence undid, kept by the test itself.
export async function runStep(database, products, step, number, now, voided) {
  const productId = products[step.item]?.id;
  switch (step.kind) {
    case "void":
    case "pulled void": {
      const sales = (await database.transactions.toArray()).filter(({ type }) => type === "sale");
      if (!sales.length) return;
      const original = sales[step.pick % sales.length];
      if (step.kind === "void") {
        // The app's own save, a second after the sale so its time limit never decides. One already undone
        // here or on the other phone is refused.
        const stockEvents = await database.stockEvents.count();
        const undo = undoCashSale(original.id, { from: "strip", now: original.createdAt + 1_000 });
        if (voided.has(original.id)) await assert.rejects(undo, { code: "alreadyUndone" });
        else await undo;
        // The independent sum below would count a stock event too, so a double give-back is caught here.
        assert.equal(await database.stockEvents.count(), stockEvents, "an undo writes no stock event");
        voided.add(original.id);
        return;
      }
      voided.add(original.id);
      const remote = saleReversal(original, {
        id: productIdFor(1_000 + number), shopId: SHOP_ID, deviceId: OTHER_DEVICE, actorId: "remote-owner", createdAt: now
      });
      const events = [{ ...eventToWire("transactions", remote), seq: number }];
      assert.equal(await applyPullPage(database, { events, things: [], cursor: number }, now), 1);
      return;
    }
    case "sale":
    case "pulled sale": {
      const lines = step.lines.map(({ item, quantityMilli }) => {
        const { id, name, unit, defaultPricePesewas } = products[item];
        return saleLine({ productId: id, name, unit, quantityMilli, unitPricePesewas: defaultPricePesewas }, { saved: true });
      });
      const amountPesewas = lines.reduce((total, entry) => total + entry.total_amount, 0);
      if (step.kind === "sale") {
        await recordCashSale({ amountPesewas, saleItems: lines, attemptId: `stock-property-${number}`, now });
        return;
      }
      const remote = sale({
        id: productIdFor(1_000 + number), shopId: SHOP_ID, deviceId: OTHER_DEVICE, actorId: "remote-owner",
        items: lines, amountPesewas, createdAt: now
      });
      const events = [{ ...eventToWire("transactions", remote), seq: number }];
      assert.equal(await applyPullPage(database, { events, things: [], cursor: number }, now), 1);
      return;
    }
    case "arrival": {
      const lines = step.lines.map(({ item, ...line }) => ({ productId: products[item].id, ...line }));
      const arrivedAt = step.daysBack ? daysBefore(now, step.daysBack) : null;
      const saved = await recordStockArrived({ lines, now, arrivedAt });
      if (arrivedAt !== null) assert.equal(saved[0].arrivedAt, arrivedAt, "the delivery is backdated");
      return;
    }
    case "stock reversal": {
      // Any event that can still be undone, the opening stock too; none may be left.
      const tracked = new Set((await database.products.toArray()).filter((product) => product.trackStock === true).map(({ id }) => id));
      const events = await database.stockEvents.toArray();
      const undone = new Set(events.map((event) => event.reversalOf).filter(Boolean));
      const open = events.filter((event) => tracked.has(event.productId) && !event.reversalOf && !undone.has(event.id));
      if (open.length) await reverseStockEvent({ stockEventId: open[step.pick % open.length].id, now });
      return;
    }
    case "correction":
      await recordStockAdjust({ productId, signedQuantityMilli: step.signedQuantityMilli, reason: "correction", now });
      return;
    case "count":
      await recordStockCount({ productId, countedQuantityMilli: step.countedQuantityMilli, now });
      return;
    case "pulled product": {
      const things = [{
        id: productId, shopId: SHOP_ID, kind: "product", data: { trackStock: step.trackStock },
        fieldClock: { trackStock: { t: now, d: OTHER_DEVICE } }, updatedAt: now, seq: number
      }];
      assert.equal(await applyPullPage(database, { events: [], things, cursor: number }, now), 1);
      assert.equal((await database.products.get(productId)).trackStock, step.trackStock);
      return;
    }
    default:
      assert.fail(`Unknown stock action ${step.kind}`);
  }
}

// Runs every seed in its own database and calls `check` after every step. stepMs: the time between steps.
export async function runSequences({ createDatabase, setDatabase, batches = false, pricePesewas, stepMs = 1_000, check }) {
  for (const seed of SEEDS) {
    const database = createDatabase(seed);
    const steps = generateSteps(seed, { batches });
    const voided = new Set();
    let completed = 0;
    setDatabase(database);
    try {
      await database.open();
      const products = await seedProducts({ pricePesewas });
      const start = Date.now();
      for (const step of steps) {
        const number = completed + 1;
        await runStep(database, products, step, number, start + number * stepMs, voided);
        await check(database, voided, { seed, number, step });
        completed += 1;
      }
      assert.equal(completed, STEPS);
      assert.ok(voided.size >= 2, "the sequence undid sales");
    } catch (error) {
      const trace = steps.slice(0, completed + 1).map((step, index) => `${index + 1}. ${JSON.stringify(step)}`).join("\n");
      throw new Error(`Seed ${seed}, step ${completed + 1}: ${error.message}\nSequence through failure:\n${trace}`, { cause: error });
    } finally {
      setDatabase(null);
      await database.delete();
    }
  }
}
