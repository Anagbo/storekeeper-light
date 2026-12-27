import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sell_tiles_four in real Edge with 200 items: four tiles, Show more and Show less, Find item, an item in
// the sale outside the four, and a press on a tile while the ranking arrives. SHOTS=<folder> keeps the 340px pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SHOTS;

// 3,000 sales in the last 25 days. Most sales: Item 150, 120, 090, 060. Item 010 went out in one sale of 5,000.
async function seedTiles() {
  const { currentShopDatabase } = await import("./src/db/db.js");
  const shopId = await openFreshShop();
  await becomeRole(shopId, "owner");
  const database = currentShopDatabase();
  const id = (number) => "item-" + String(number).padStart(3, "0");
  const now = Date.now();
  const sale = (index, number, quantityMilli) => ({
    id: "sale-" + index, shopId, deviceId: "seed", actorId: "seed", v: 1, type: "sale", createdAt: now - 3_600_000 - index * 700_000, updatedAt: now,
    amountPesewas: 500, total_amount: 500, payment_method: "cash", paymentType: "cash", cashReceivedPesewas: 500, momoReceivedPesewas: 0,
    items_json: JSON.stringify([{ productId: id(number), name: "Item", unit: "piece", quantityMilli, unitPricePesewas: 500, total_amount: 500 }]), note: ""
  });
  const most = [...Array(1200).fill(150), ...Array(900).fill(120), ...Array(600).fill(90), ...Array(299).fill(60)];
  await database.products.bulkAdd(Array.from({ length: 200 }, (_, index) => ({
    id: id(index + 1), shopId, name: "Item " + String(index + 1).padStart(3, "0"), active: true, unit: "piece", defaultPricePesewas: 500, createdAt: now, updatedAt: now
  })));
  await database.transactions.bulkAdd([...most.map((number, index) => sale(index, number, 1_000)), sale(2999, 10, 5_000_000)]);
  // For the press test: 4,000 sales of one item arrive, and more than a minute goes by.
  const realNow = Date.now.bind(Date);
  let ahead = 0;
  Date.now = () => realNow() + ahead;
  window.__sold = async (number) => {
    await database.transactions.bulkAdd(Array.from({ length: 4000 }, (_, index) => ({ ...sale(number * 10_000 + index, number, 1_000), createdAt: now - 60_000 })));
    ahead += 61_000;
    return true;
  };
}
const SEEDS = { tiles: `await (${seedTiles})();` };
const FOUR = ["Item 150", "Item 120", "Item 090", "Item 060"];
const STATE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const tiles = [...document.querySelectorAll("[data-item-tile]")];
  const toggle = document.querySelector("[data-sell-tiles-toggle]");
  const newItem = [...document.querySelectorAll("main button")].find((b) => /New item$/.test(b.textContent));
  // A tile stands in a wrapper with its Less pill (27 Dec 2026); + New item is a grid child itself.
  const grid = tiles[0] ? tiles[0].parentElement.parentElement : newItem?.parentElement;
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    tiles: tiles.map((el) => el.dataset.itemTile), count: tiles.length,
    badges: tiles.filter((el) => el.querySelector("[data-count-badge]")).map((el) => el.dataset.itemTile),
    cut: [...tiles, ...(toggle ? [toggle] : [])].filter((el) => { const r = el.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).length,
    grid: grid && box(grid), newItemInGrid: !!newItem && newItem.parentElement === grid,
    toggle: toggle && { ...box(toggle), text: toggle.textContent.trim(), size: parseFloat(getComputedStyle(toggle).fontSize), icon: toggle.querySelectorAll("svg").length }
  };
})()`;

test("the four tiles, Show more, Show less and Find item at 340, 800 and 1280 with 200 items", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const shot = async (name, width) => {
      if (!SHOTS || width !== 340) return;
      mkdirSync(SHOTS, { recursive: true });
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `${name}-340.png`), Buffer.from(data, "base64"));
    };
    const scroll = () => app.evaluate(`[...document.querySelectorAll("*")].reduce((sum, el) => sum + el.scrollTop, 0)`);
    const type = (text) => app.evaluate(`(() => {
      const field = document.querySelector('main input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(text)});
      field.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    for (const [width, height] of [[340, 667], [800, 900], [1280, 800]]) {
      const state = async (ready, what) => {
        const at = `${width}: ${what}`;
        const page = await waitFor(async () => { const now = await app.evaluate(STATE); return ready(now) && now; }, at);
        assert.ok(page.scrollWidth <= page.innerWidth, `${at}: no sideways scroll`);
        assert.equal(page.cut, 0, `${at}: nothing outside the screen`);
        if (page.toggle) {
          assert.ok(page.toggle.height >= 48, `${at}: the button is 48px or taller (${page.toggle.height})`);
          assert.ok(page.toggle.size >= 17, `${at}: its text is 17px or larger (${page.toggle.size})`);
          assert.equal(page.toggle.icon, 1, `${at}: its chevron`);
          // sell_tiles_four point 9: full width on the phone; from 768px 240px at most, centred under the tiles.
          if (width < 768) assert.ok(Math.abs(page.toggle.width - page.grid.width) < 1, `${at}: as wide as the tiles`);
          else {
            assert.ok(page.toggle.width <= 240.5, `${at}: 240px wide at most (${page.toggle.width})`);
            assert.ok(Math.abs((page.toggle.left + page.toggle.right) - (page.grid.left + page.grid.right)) < 2, `${at}: centred under the tiles`);
          }
          assert.ok(page.toggle.top >= page.grid.bottom, `${at}: below the tiles`);
        }
        return page;
      };
      const isClosed = (page) => page.toggle?.text === "Show more" && page.tiles.join() === FOUR.join();
      await app.open("tiles", width, height);
      await app.toSell();
      const closed = await state(isClosed, "closed, the four most sold");
      assert.equal(closed.newItemInGrid, true, `${width}: New item is in the grid, after the tiles`);
      await shot("1-closed", width);

      const before = await scroll();
      await app.click("^Show more$");
      const open = await state((page) => page.count === 200 && page.newItemInGrid, "every item");
      assert.equal(open.toggle.text, "Show less");
      assert.equal(await scroll(), before, `${width}: the page does not move`);
      assert.equal(open.tiles[0], width === 340 ? "Item 010" : "Item 001", `${width}: the grid's usual order (phone: the largest quantity first)`);
      await shot("2-show-more", width);
      await app.click("^Show less$");
      await state(isClosed, "closed again");

      await type("Item 19");
      const found = await state((page) => page.count === 10, "every match");
      assert.equal(found.toggle, null, `${width}: no button while searching`);
      await shot("4-searching", width);
      await type("");
      await state(isClosed, "the search emptied");

      // An item outside the four (behind Show more; the tap adds one): it stays, with its badge, after Show less.
      await app.click("^Item 200, ");
      await app.click("^Show less$");
      const chosen = await state((page) => page.badges.includes("Item 200") && page.tiles[0] === FOUR[0], "an item in the sale");
      assert.deepEqual(chosen.tiles, [...FOUR, "Item 200"], `${width}: after the four`);
      assert.equal(chosen.toggle.text, "Show more");
      await shot("3-in-the-sale", width);

      await app.click("^Show more$");
      await state((page) => page.count === 200, "opened");
      await app.tab("Home");
      await app.tab("Sell");
      const again = await state((page) => page.count > 0 && page.tiles[0] === FOUR[0], "Sell opened again");
      assert.equal(again.toggle.text, "Show more", `${width}: closed each time Sell opens`);
    }
  });
});

test("a tile that is pressed while the ranking arrives does not move; the tap adds that item (340px)", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const tiles = () => app.evaluate(`[...document.querySelectorAll("[data-item-tile]")].map((el) => el.dataset.itemTile)`);
    const mouse = (type, { x, y }) => app.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    // The kept ranking shows as Sell opens; the new read is slowed, so the press comes before it is back, and the
    // first tile is held until it has surely come.
    const pressFirst = async (sold, before) => {
      await app.tab("Home");
      await app.evaluate(`window.__sold(${sold})`);
      await app.send("Emulation.setCPUThrottlingRate", { rate: 20 });
      await app.evaluate(`(document.querySelector('[data-tab-bar] button[data-tab="Sell"]').click(), true)`);
      const at = await waitFor(() => app.evaluate(`(() => {
        const tile = document.querySelector("[data-item-tile]");
        if (!tile) return null;
        const r = tile.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`), "the first tile");
      await mouse("mousePressed", at);
      assert.deepEqual(await tiles(), before, "control: pressed before the new ranking");
      await sleep(3000);
      await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await sleep(300);
      assert.deepEqual(await tiles(), before, "held: no tile moved");
      return at;
    };
    await app.open("tiles", 340, 667);
    await waitFor(async () => (await tiles()).join() === FOUR.join(), "the first ranking");
    // Slid off the tile and lifted: no tap, and the ranking that was waiting shows.
    await pressFirst(200, FOUR);
    await mouse("mouseMoved", { x: 170, y: 90 });
    await mouse("mouseReleased", { x: 170, y: 90 });
    const second = ["Item 200", ...FOUR.slice(0, 3)];
    await waitFor(async () => (await tiles()).join() === second.join(), "the new ranking once the press is over", 1500);
    // Lifted on the tile: the item that was pressed.
    const at = await pressFirst(199, second);
    await mouse("mouseReleased", at);
    await waitFor(() => app.evaluate(`document.querySelector('[data-item-tile="Item 200"] [data-count-badge]')?.textContent === "×1"`), "Item 200 in the sale");
    assert.equal(await app.evaluate(`document.querySelectorAll("[data-count-badge]").length`), 1, "and only that item");
  });
});
