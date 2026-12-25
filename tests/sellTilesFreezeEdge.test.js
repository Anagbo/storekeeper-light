import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sell_tiles_four point 10 in real Edge: with something in the cart the four tiles keep their order,
// through every return from How many?, though newer sales are on the phone and more than a minute has gone by. Every
// drawing of the tiles is recorded, so an A to Z flash fails too. SHOTS=<folder> keeps the 340 and 1280 pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SHOTS;

async function seedFreeze() {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const database = currentShopDatabase();
  const realNow = Date.now.bind(Date);
  let ahead = 0;
  Date.now = () => realNow() + ahead;
  const now = realNow();
  const id = (number) => "item-" + number;
  const sales = (number, count, from) => Array.from({ length: count }, (_, index) => ({
    id: "sale-" + from + "-" + index, shopId, deviceId: "seed", actorId: "seed", v: 1, type: "sale", createdAt: now - 60_000 - index, updatedAt: now,
    amountPesewas: 500, total_amount: 500, payment_method: "cash", paymentType: "cash", cashReceivedPesewas: 500, momoReceivedPesewas: 0,
    items_json: JSON.stringify([{ productId: id(number), name: "Item", unit: "piece", quantityMilli: 1000, unitPricePesewas: 500, total_amount: 500 }]), note: ""
  }));
  await database.products.bulkAdd(["Apple", "Bread", "Coffee", "Dates", "Eggs", "Fish", "Gari", "Honey"].map((name, index) => ({
    id: id(index + 1), shopId, name, active: true, unit: name === "Honey" ? "kg" : "piece", defaultPricePesewas: 500, createdAt: now, updatedAt: now
  })));
  await database.transactions.bulkAdd([...sales(8, 40, 0), ...sales(7, 30, 1), ...sales(6, 20, 2), ...sales(5, 10, 3)]);
  // Another phone's sales arrive (Apple becomes the most sold), and more than a minute goes by.
  let batch = 9;
  window.__soldElsewhere = async () => {
    await database.transactions.bulkAdd(sales(1, 100, batch += 1));
    ahead += 61_000;
    return true;
  };
}
const SEEDS = { freeze: `await (${seedFreeze})();` };
const FOUR = ["Honey", "Gari", "Fish", "Eggs"];

const RECORD = `(() => {
  window.__drawn = [];
  const read = () => {
    const names = [...document.querySelectorAll("[data-item-tile]")].slice(0, 4).map((el) => el.dataset.itemTile);
    if (names.length) window.__drawn.push(names.join());
  };
  new MutationObserver(read).observe(document.body, { subtree: true, childList: true, attributes: true });
  return true;
})()`;

test("the four tiles keep their order through a return from How many? and a tap that adds one (340 and 1280)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const tiles = () => app.evaluate(`[...document.querySelectorAll("[data-item-tile]")].slice(0, 4).map((el) => el.dataset.itemTile)`);
    const badges = () => app.evaluate(`document.querySelectorAll("[data-item-tile] [data-count-badge]").length`);
    const shot = async (name, width) => {
      if (!SHOTS) return;
      mkdirSync(SHOTS, { recursive: true });
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `${name}-${width}.png`), Buffer.from(data, "base64"));
    };
    for (const [width, height] of [[340, 667], [1280, 800]]) {
      await app.open("freeze", width, height);
      await app.toSell();
      await waitFor(async () => (await tiles()).join() === FOUR.join(), `${width}: the four most sold`);
      await shot("1-before", width);
      await app.evaluate(RECORD);
      let added = 0;
      for (const item of ["Honey", "Gari"]) {
        const before = await tiles();
        // Honey is sold by the kg, so its tile opens How many?; a tap on Gari adds one at once.
        if (item === "Honey") {
          await app.click(`^${item}, `);
          await app.shows("Delete last digit");
          await app.evaluate("window.__soldElsewhere()");
          await app.click("^1$");
          await app.send("Emulation.setCPUThrottlingRate", { rate: 20 });
          await app.click("^Add 1 kg$");
        } else {
          await app.evaluate("window.__soldElsewhere()");
          await app.send("Emulation.setCPUThrottlingRate", { rate: 20 });
          await app.click(`^${item}, `);
        }
        added += 1;
        await waitFor(async () => (await badges()) === added, `${width}: ${item} in the sale`, 30_000);
        await sleep(1500);
        await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        await sleep(300);
        assert.deepEqual(await tiles(), before, `${width}: after ${item}`);
      }
      assert.deepEqual([...new Set(await app.evaluate("window.__drawn"))], [FOUR.join()], `${width}: never drawn in another order`);
      await shot("2-after-two-items", width);
    }
  });
});
