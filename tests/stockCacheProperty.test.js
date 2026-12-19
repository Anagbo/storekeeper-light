import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { recordStockAdjust, recordStockArrived, recordStockCount } from "../src/db/stock.js";
import { applyPullPage } from "../src/sync/pull.js";
import { eventToWire } from "../src/sync/wire.js";
import { deriveOnHand } from "../src/utils/derivedStock.js";
import { productIdFor, sale, saleLine, saleReversal } from "./helpers/builders.js";

const SHOP_ID = productIdFor(100);
const OTHER_DEVICE = "stock-property-other-device";
const SEEDS = Array.from({ length: 32 }, (_, index) => index + 1);
const ITEMS = {
  rice: { name: "Rice", unit: "piece", countedQuantityMilli: 15_000 },
  sugar: { name: "Sugar", unit: "kg", countedQuantityMilli: 7_500 },
  beans: { name: "Beans", unit: "piece", countedQuantityMilli: 10_000 },
  soap: { name: "Soap", unit: "piece", countedQuantityMilli: null }
};

function randomBelow(seed) {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 0x1_0000_0000) * limit);
  };
}

function generateSteps(seed) {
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

  // Shuffle five blocks of ten actions so every sequence exercises every write path.
  const steps = [];
  for (let block = 0; block < 5; block += 1) {
    const shuffled = [...actions];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const other = random(index + 1);
      [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
    }
    steps.push(...shuffled.map((action) => action()));
  }
  return steps;
}

async function seedProducts() {
  const products = {};
  for (const [item, { name, unit, countedQuantityMilli }] of Object.entries(ITEMS)) {
    const stock = countedQuantityMilli === null ? undefined : { trackStock: true, unit, countedQuantityMilli };
    products[item] = await createProduct({ name, pricePesewas: 500, stock });
  }
  return products;
}

// `voided`: the ids of the sales this sequence undid, kept by the test itself.
async function runStep(database, products, step, number, now, voided) {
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
      const lines = step.lines.map(({ item, quantityMilli }) => ({ productId: products[item].id, quantityMilli }));
      await recordStockArrived({ lines, now });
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

async function assertMatchesRebuild(database, voided) {
  const [products, stockEvents, transactions] = await Promise.all([
    database.products.toArray(), database.stockEvents.toArray(), database.transactions.toArray()
  ]);
  const tracked = products.filter((product) => product.trackStock === true);
  // Rebuild from the complete ledger without reading or overwriting its cache.
  const rebuilt = deriveOnHand({ productIds: tracked.map((product) => product.id), stockEvents, transactions });
  // These sequences only write cash sales. Use the saved lines and signed stock quantities
  // directly for an independent calculation, including the deltas from stock counts and corrections.
  // A sale this sequence undid took nothing away.
  const saleLines = transactions.filter(({ id, type }) => type === "sale" && !voided.has(id)).flatMap(({ items_json }) => JSON.parse(items_json));
  for (const { id, name, onHandMilli } of tracked) {
    assert.equal(onHandMilli, rebuilt.get(id), `${name}: cached ${onHandMilli}, rebuilt ${rebuilt.get(id)}`);

    let calculated = 0;
    for (const event of stockEvents) {
      if (event.productId === id) calculated += event.signedQuantityMilli;
    }
    for (const line of saleLines) {
      if (line.productId === id) calculated -= line.quantityMilli;
    }
    assert.equal(onHandMilli, calculated, `${name}: cached ${onHandMilli}, independently calculated ${calculated}`);
  }
}

test("seeded stock changes leave every tracked item's cache equal to a full rebuild", async () => {
  for (const seed of SEEDS) {
    const database = createShopDatabase(SHOP_ID, { name: `stock-cache-property-${seed}` });
    const steps = generateSteps(seed);
    const voided = new Set();
    let completed = 0;
    setCurrentShopDatabase(database);
    try {
      await database.open();
      const products = await seedProducts();
      const start = Date.now();
      for (const step of steps) {
        const number = completed + 1;
        await runStep(database, products, step, number, start + number * 1_000, voided);
        await assertMatchesRebuild(database, voided);
        completed += 1;
      }
      assert.ok(voided.size >= 2, "the sequence undid sales");
    } catch (error) {
      const trace = steps.slice(0, completed + 1).map((step, index) => `${index + 1}. ${JSON.stringify(step)}`).join("\n");
      throw new Error(`Seed ${seed}, step ${completed + 1}: ${error.message}\nSequence through failure:\n${trace}`, { cause: error });
    } finally {
      setCurrentShopDatabase(null);
      await database.delete();
    }
  }
});
