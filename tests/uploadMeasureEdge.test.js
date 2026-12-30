import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Upload run 2, ITEM 5: how long an upload and the three item screens take on a cheap phone: real Edge, 390px, 6x CPU
// slowdown, a shop with 2,000 items and 20,000 sales of 3 lines. The milliseconds are only printed; what was saved is
// asserted. It runs only when asked for:
//   $env:UPLOAD_MEASURE = "1"; node --test --test-name-pattern="saving" tests/uploadMeasureEdge.test.js
// Target: 500 rows saved in 5 s or less. The time limit of a save is 15 s, and a save over it fails here too.
const RATE = 6;
const ROUNDS = 3;
const skip = !browser ? "no Chrome or Edge found (set HEADER_TEST_BROWSER)" : process.env.UPLOAD_MEASURE !== "1" ? "a measurement: set UPLOAD_MEASURE to 1" : false;

async function seedShop({ items, sales }) {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const { readUpload } = await import("./src/upload/readUpload.js");
  const { saveItemsUpload, saveStockUpload } = await import("./src/upload/saveUpload.js");
  const { dateLimits } = await import("./src/lib/arrivedOn.js");
  const shopId = await openFreshShop();
  const database = currentShopDatabase();
  const day = 86_400_000;
  const today = new Date().setHours(0, 0, 0, 0);
  const envelope = { shopId, deviceId: "seed-device", actorId: "seed-seller", v: 1 };
  const words = ["Rice, local 5 kg", "Sardines in tomato", "Washing soap", "Cooking oil 1 litre", "Milk powder tin"];
  const nameOf = (index) => `${words[index % 5]} ${index}`;
  const products = Array.from({ length: items }, (_, index) => ({
    ...envelope, id: `item-${index}`, name: nameOf(index), category: "Other", active: true, trackStock: true, unit: "piece",
    defaultPricePesewas: 500, cost_price_pesewas: 300, lowStockAtMilli: null, onHandMilli: 0, createdAt: today - 210 * day, updatedAt: today - 210 * day, deletedAt: null
  }));
  // Three deliveries of each item.
  const stockEvents = Array.from({ length: 3 * items }, (_, index) => ({
    ...envelope, id: `stock-${index}`, productId: `item-${index % items}`, kind: "in", signedQuantityMilli: 100_000, unitCostPesewas: 300,
    createdAt: today - (205 - 60 * Math.floor(index / items)) * day, note: ""
  }));
  const transactions = Array.from({ length: sales }, (_, index) => {
    const createdAt = today - (200 - Math.floor(index / 100)) * day + (1 + (index % 100)) * 60_000;
    const lines = [0, 1, 2].map((offset) => {
      const item = (index * 3 + offset) % items;
      return { productId: `item-${item}`, name: nameOf(item), unit: "piece", quantityMilli: 1_000, unitPricePesewas: 500, total_amount: 500, cost_at_sale_pesewas: 300, stockBeforeMilli: 250_000, soldBelowZero: false };
    });
    return {
      ...envelope, id: `sale-${index}`, type: "sale", createdAt, updatedAt: createdAt, amountPesewas: 1_500, total_amount: 1_500, payment_method: "cash", paymentType: "cash",
      cashReceivedPesewas: 1_500, momoReceivedPesewas: 0, customer_name: "", customer_phone: "", items_json: JSON.stringify(lines), note: ""
    };
  });
  await database.transaction("rw", database.products, database.transactions, database.stockEvents, async () => {
    await database.products.bulkAdd(products);
    await database.transactions.bulkAdd(transactions);
    await database.stockEvents.bulkAdd(stockEvents);
  });

  // The three files. `round` makes each one another file, with other prices and costs than the shop has then.
  const files = {
    newItems: (index, round) => `Shop item ${round} kind ${index},12.50,9.25,24,pcs,5`,
    changedItems: (index, round) => `"${nameOf(index)}",${6 + round}.50,${3 + round}.25,,,`,
    stock: (index, round) => `"${nameOf(index)}",10,${2 + round}.75,${5 + round}.25`
  };
  let round = 0;
  window.upload = async (what, count) => {
    round += 1;
    const kind = what === "stock" ? "stock" : "items";
    const head = kind === "stock" ? "Item name,Quantity,Cost,New selling price" : "Item name,Selling price,Cost,Quantity,Unit,Low stock warning";
    const file = new File([[head, ...Array.from({ length: count }, (_, index) => files[what](index, round))].join("\r\n")], "file.csv");
    const start = performance.now();
    const read = await readUpload(file, { kind, items: await database.products.toArray(), shopId, maxRows: count });
    const readIn = performance.now() - start;
    const ticked = read.rows.flatMap(({ row, changes }) => changes.filter(({ field }) => kind === "items" || field === "price").map(({ field }) => ({ row, field })));
    const input = { read, uploadId: crypto.randomUUID(), ticked, ...(kind === "stock" && { arrivedOn: dateLimits().max }) };
    const saving = performance.now();
    const result = await (kind === "stock" ? saveStockUpload(input) : saveItemsUpload(input));
    return { readIn, savedIn: performance.now() - saving, result };
  };
  // The question and the undo of the upload that was just saved (rules_global.upload_undo).
  window.undoLast = async (uploadId) => {
    const { askUndo, undoUpload } = await import("./src/upload/undoUpload.js");
    const start = performance.now();
    const question = await askUndo({ uploadId });
    const asked = performance.now();
    const answer = question.ok ? await undoUpload({ question, attemptId: crypto.randomUUID() }) : question;
    return { askedIn: asked - start, undoneIn: performance.now() - asked, counts: [question.goBack, question.stay], ok: answer.ok, problem: answer.problem };
  };
  // What a stock save cannot do without: every sale read once. And the same delivery typed in Stock arrived, 20 lines.
  window.salesOnce = async (count) => {
    const { soldMilliFor } = await import("./src/db/onHand.js");
    const { recordStockArrived } = await import("./src/db/stock.js");
    const start = performance.now();
    await soldMilliFor(Array.from({ length: count }, (_, index) => `item-${index}`), database);
    const read = performance.now() - start;
    const typing = performance.now();
    await recordStockArrived({ lines: Array.from({ length: 20 }, (_, index) => ({ productId: `item-${index}`, quantityMilli: 1_000, unitCostPesewas: 320 })) });
    return { read, typed: performance.now() - typing };
  };
  window.uploadAndSell = async (what, count) => {
    const upload = window.upload(what, count).then((done) => ({ ...done, at: performance.now() }));
    // The sale starts when the save does: once its transaction runs.
    const { shopWriteRunning } = await import("./src/db/db.js");
    while (!shopWriteRunning()) await new Promise((resolve) => { setTimeout(resolve, 5); });
    const start = performance.now();
    const sale = await recordCashSale({ amountPesewas: 500, saleItems: [{ productId: "item-0", name: nameOf(0), quantityMilli: 1_000, unit: "piece", unitPricePesewas: 500 }] });
    return { saleIn: performance.now() - start, sold: Boolean(sale.id), upload: await upload };
  };
}

const seedOf = (items, sales = 20_000) => `await (${seedShop})(${JSON.stringify({ items, sales })});`;
const list = (numbers) => numbers.map((number) => Math.round(number)).join(", ");
const slow = (app, rate) => app.send("Emulation.setCPUThrottlingRate", { rate });

for (const what of ["newItems", "changedItems", "stock"]) {
  for (const count of [500, 1000]) {
    test(`saving ${count} rows: ${what}`, { skip, timeout: 300_000 }, async (t) => {
      await withEdgeApp({ seeds: { shop: seedOf(2000) } }, async (app) => {
        await app.open("shop", 390, 844);
        await sleep(1000);
        await slow(app, RATE);
        const times = { readIn: [], savedIn: [] };
        for (let round = 0; round < ROUNDS; round += 1) {
          const { result, ...took } = await app.evaluate(`window.upload("${what}", ${count})`, 120_000);
          assert.equal(result.ok, true, JSON.stringify(result));
          assert.deepEqual([result.created, result.changed, result.arrived], what === "newItems" ? [count, 0, 0] : [0, count, what === "stock" ? count : 0]);
          for (const [name, value] of Object.entries(took)) times[name].push(value);
        }
        t.diagnostic(`${what}, ${count} rows, CPU ${RATE}x slower: read ${list(times.readIn)} ms; saved ${list(times.savedIn)} ms`);
      });
    });
  }
}

// Upload run 5, ITEM 7. Target: 500 rows undone in 6 s or less.
for (const what of ["newItems", "changedItems", "stock"]) {
  test(`undoing 500 rows: ${what}`, { skip, timeout: 300_000 }, async (t) => {
    await withEdgeApp({ seeds: { shop: seedOf(2000) } }, async (app) => {
      await app.open("shop", 390, 844);
      await sleep(1000);
      const times = { askedIn: [], undoneIn: [] };
      for (let round = 0; round < ROUNDS; round += 1) {
        await slow(app, 1);
        const { result } = await app.evaluate(`window.upload("${what}", 500)`, 120_000);
        assert.equal(result.ok, true, JSON.stringify(result));
        await slow(app, RATE);
        const { counts, ok, problem, ...took } = await app.evaluate(`window.undoLast("${result.uploadId}")`, 120_000);
        assert.deepEqual([ok, counts], [true, [500, 0]], JSON.stringify(problem));
        for (const [name, value] of Object.entries(took)) times[name].push(value);
      }
      t.diagnostic(`undo of ${what}, 500 rows, CPU ${RATE}x slower: question ${list(times.askedIn)} ms; undone ${list(times.undoneIn)} ms`);
    });
  });
}

test("the sales read once, and a typed delivery of 20 lines", { skip, timeout: 300_000 }, async (t) => {
  await withEdgeApp({ seeds: { shop: seedOf(2000) } }, async (app) => {
    await app.open("shop", 390, 844);
    await sleep(1000);
    await slow(app, RATE);
    const times = { read: [], typed: [] };
    for (let round = 0; round < ROUNDS; round += 1) {
      for (const [name, value] of Object.entries(await app.evaluate("window.salesOnce(500)", 120_000))) times[name].push(value);
    }
    t.diagnostic(`20,000 sales read once for 500 items, CPU ${RATE}x slower: ${list(times.read)} ms; Stock arrived of 20 lines saved in ${list(times.typed)} ms`);
  });
});

test("a sale while an upload is saved: both are saved, and how long the sale waits", { skip, timeout: 300_000 }, async (t) => {
  await withEdgeApp({ seeds: { shop: seedOf(2000) } }, async (app) => {
    await app.open("shop", 390, 844);
    await sleep(1000);
    await slow(app, RATE);
    for (const what of ["newItems", "stock"]) {
      const { saleIn, sold, upload } = await app.evaluate(`window.uploadAndSell("${what}", 500)`, 120_000);
      assert.deepEqual([sold, upload.result.ok], [true, true]);
      t.diagnostic(`a sale during ${what} (500 rows, saved in ${list([upload.savedIn])} ms), CPU ${RATE}x slower: ${list([saleIn])} ms`);
    }
  });
});

// From the tap to the first tile or row a finger can reach, to the last one drawn, and the longest time the page did
// not answer meanwhile.
const OPENED = (control, thing) => `new Promise((resolve, reject) => {
  const blocks = [];
  const observer = new PerformanceObserver((entries) => blocks.push(...entries.getEntries().map(({ duration }) => duration)));
  observer.observe({ type: "longtask" });
  const start = performance.now();
  let first = null;
  let count = 0;
  let still = start;
  (${control}).click();
  const look = () => {
    const now = performance.now();
    const found = [...document.querySelectorAll('${thing}')].filter((element) => !element.closest("[inert]"));
    if (first === null && found.length) {
      const { left, top, width, height } = found[0].getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      // The clock is read after the layout that the hit test asks for: with many tiles that is most of the time.
      if (hit && found[0].contains(hit)) first = performance.now() - start;
    }
    if (found.length !== count) { count = found.length; still = document.body.offsetHeight ? performance.now() : now; }
    if (first !== null && now - still > 1500) {
      observer.disconnect();
      resolve({ first, last: still - start, count, longest: Math.max(0, ...blocks) });
    } else if (now - start > 60000) reject(new Error("not shown"));
    else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})`;
const tab = (name) => `document.querySelector('[data-tab-bar] button[data-tab="${name}"]')`;
const button = (text) => `[...document.querySelectorAll("main button")].find((element) => element.offsetParent && element.textContent.trim() === "${text}")`;

for (const items of [500, 2000]) {
  test(`opening Items, Sell and Stock arrived with ${items} items`, { skip, timeout: 300_000 }, async (t) => {
    await withEdgeApp({ seeds: { shop: seedOf(items) } }, async (app) => {
      const times = {};
      for (let round = 0; round < ROUNDS; round += 1) {
        await app.open("shop", 390, 844);
        await app.tab("Home");
        await sleep(1000);
        await slow(app, RATE);
        for (const [screen, control, thing] of [
          ["Sell", tab("Sell"), "main [data-item-tile]"],
          ["Items", tab("MyItems"), "main [data-item-name]"],
          ["Stock arrived", button("Stock arrived"), "main [data-item-tile]"]
        ]) {
          await waitFor(() => app.evaluate(`Boolean(${control})`), `the button to ${screen}`);
          const opened = await app.evaluate(OPENED(control, thing), 90_000);
          for (const [name, value] of Object.entries(opened)) ((times[screen] ??= {})[name] ??= []).push(value);
          await sleep(300);
        }
        await slow(app, 1);
      }
      for (const [screen, { first, last, count, longest }] of Object.entries(times)) {
        t.diagnostic(`${screen}, ${items} items, CPU ${RATE}x slower: first ${list(first)} ms; all ${count[0]} drawn ${list(last)} ms; longest block ${list(longest)} ms`);
      }
      assert.equal(times["Stock arrived"].count[0], items);
    });
  });
}
