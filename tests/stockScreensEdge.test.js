import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The stock screens in a real browser at 340, 390, 768 and 1280: Home, 39, 40, 80, 81 and the tiles on 20.
// Nothing goes past the page, the new controls are 48px or taller, and every chip is whole and readable.
const stock = (count, unit = "piece", low = 5000) => `{ trackStock: true, unit: "${unit}", lowStockAtMilli: ${low}, countedQuantityMilli: ${count} }`;
const SEEDS = {
  // A real shop (as signInScreensEdge.test.js), so the sync notice shows after the first sale.
  stock: `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  await startShops();
  await saveShopName("My shop");
  await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500, stock: ${stock(20000)} });
  await createProduct({ name: "Coffee", pricePesewas: 300, stock: ${stock(3000)} });
  await createProduct({ name: "Rice perfumed long grain 25kg", pricePesewas: 125000, stock: ${stock(0)} });
  await createProduct({ name: "Sugar", pricePesewas: 104500, stock: ${stock(2500, "kg")} });
  await createProduct({ name: "Soap", pricePesewas: 400 });
  await recordCashSale({ amountPesewas: 500, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }] });`
};
const WIDTHS = [340, 390, 768, 1280];

// New controls (48px), chips (whole, 15px or more) and anything in the page past its right or left edge.
const MEASURE = `(() => {
  const seen = (selector) => [...document.querySelectorAll(selector)].filter((el) => el.offsetParent);
  const name = (el) => (el.getAttribute("aria-label") || el.textContent).trim().slice(0, 40);
  const controls = seen("[data-item-filter], [data-stock-buttons] button, [data-unit], [data-reason], [data-stock-line] button, [data-stock-line] input:not([data-field-type=money]), [data-count-row] input, [data-count-row] label, [data-stock-notice] button, [data-item-tile]");
  const chips = seen("[data-stock-chip], [data-difference]");
  return {
    small: controls.filter((el) => el.getBoundingClientRect().height < 47.5).map(name),
    badChips: chips.filter((el) => el.scrollWidth > el.clientWidth + 1 || parseFloat(getComputedStyle(el).fontSize) < 15).map(name),
    chips: chips.length,
    over: seen("main *").filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && !el.closest(".sr-only") && (r.right > innerWidth + 1 || r.left < -1); }).map(name).slice(0, 5),
    tileOver: seen("[data-item-tile], [data-item-row], [data-stock-line], [data-count-row]").filter((el) => {
      // The count badge hangs over the tile's corner on purpose; everything else stays inside.
      const right = el.getBoundingClientRect().right;
      return [...el.querySelectorAll("*")].some((part) => !part.closest("[data-count-badge], .sr-only") && part.getBoundingClientRect().right > right + 1);
    }).map(name),
    page: document.documentElement.scrollWidth - innerWidth
  };
})()`;

test("stock screens at 340, 390, 768 and 1280", { skip: !browser && "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
    const check = async (where, minChips = 0) => {
      const found = await app.evaluate(MEASURE);
      assert.deepEqual(found.small, [], `${where}: controls under 48px`);
      assert.deepEqual(found.badChips, [], `${where}: chips cut off or too small`);
      assert.deepEqual(found.over, [], `${where}: past the edge`);
      assert.deepEqual(found.tileOver, [], `${where}: content wider than its row`);
      assert.ok(found.page <= 0, `${where}: the page is ${found.page}px too wide`);
      assert.ok(found.chips >= minChips, `${where}: ${found.chips} chips`);
    };
    for (const width of WIDTHS) {
      const wide = width >= 768;
      await app.open("stock", width, 900);
      await app.toHome();
      await until(`document.querySelector("[data-stock-notice]")`, "the Needs attention card");
      await until(`document.querySelector("[data-connect-notice]")`, "the sync notice");
      const order = await app.evaluate(`(() => {
        const top = (selector) => document.querySelector(selector).getBoundingClientRect().top;
        const notice = document.querySelector("[data-connect-notice]");
        const lowest = Math.max(...[...document.querySelectorAll("main button")].filter((b) => b.offsetParent && !notice.contains(b)).map((b) => b.getBoundingClientRect().bottom));
        const spent = [...document.querySelectorAll("main button")].find((b) => /^Money spent|^Spent money/.test(b.textContent.trim()));
        return { spent: spent.getBoundingClientRect().bottom, stock: top("[data-stock-notice]"), notice: top("[data-connect-notice]"), lowest };
      })()`);
      assert.ok(order.spent <= order.stock && order.stock < order.notice, `${width}: Needs attention below Money spent, above the sync notice`);
      assert.ok(order.lowest <= order.notice, `${width}: the sync notice is last (${JSON.stringify(order)})`);
      await check(`${width} Home`);

      await app.click("^See low stock$");
      // Rice is finished, so 39 opens on None left (rules_global.needs_attention_list point 1).
      await until(`document.querySelector('[data-item-filter="none"][aria-pressed="true"]')`, "39 on None left");
      await app.click("^All$");
      await until(`document.querySelectorAll("[data-stock-chip]").length === 5`, "all five chips");
      await check(`${width} 39`, 5);
      if (wide) {
        // The three header buttons (the starter list ends the list, rules_global.items_page point 4): one height, + New
        // item never stretched, one row at 1280.
        // Opened from Home, so Back is there too (wide_v2 H).
        assert.equal(await app.evaluate(`document.querySelectorAll("[data-items-top] button[aria-label=Back]").length`), 1, `${width} 39: Back to Home`);
        const buttons = await app.evaluate(`[...document.querySelectorAll("[data-items-top] button:not([aria-label=Back])")].map((b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: Math.round(r.height), t: Math.round(r.top) }; })`);
        assert.equal(buttons.length, 3, `${width} 39: three header buttons`);
        assert.equal(new Set(buttons.map((b) => b.h)).size, 1, `${width} 39: one height (${JSON.stringify(buttons)})`);
        assert.ok(buttons.every((b) => b.w <= 240.5), `${width} 39: no stretched button (${JSON.stringify(buttons)})`);
        if (width === 1280) assert.equal(new Set(buttons.map((b) => b.t)).size, 1, `${width} 39: one row`);
      }

      await app.click("^Coffee");
      await until(`document.querySelector("[data-stock-count]")`, "40");
      await app.click("^More$");
      await until(`document.querySelector('[data-unit="bottle"]')`, "the other units");
      await check(`${width} 40`);
      if (!wide) await app.click("^Back$");

      await app.click("^Stock arrived$");
      await app.click("^Sugar, ");
      await until(`document.querySelector('[data-stock-line="Sugar"]')`, "a delivery line");
      await check(`${width} 80`, 4);
      // Both stock forms have one column. Save ends where its search field ends at every width.
      // beside: the room the bottom-row Back and its gap take (80 on the phone, back_button.bottom_rule).
      const saveButton = async (where, beside = 0) => {
        const box = await app.evaluate(`(() => {
          const save = [...document.querySelectorAll("main button")].find((b) => b.offsetParent && /^Save/.test(b.textContent)).getBoundingClientRect();
          const search = document.querySelector("main input").closest("label").getBoundingClientRect();
          return { w: save.width, h: save.height, right: save.right - search.right, full: save.width - search.width };
        })()`);
        assert.ok(box.h >= 47.5 && Math.abs(box.right) <= 1, `${where}: Save at the right (${JSON.stringify(box)})`);
        // Wide (wide_v2 B, C): the main button of the action bar is 240px at the right. The phone: it fills the column.
        if (wide) assert.ok(Math.abs(box.w - 240) <= 1, `${where}: Save is 240px (${JSON.stringify(box)})`);
        else assert.ok(Math.abs(box.full + beside) <= 1, `${where}: Save fills the column (${JSON.stringify(box)})`);
      };
      // 80 on rail and wide has two parts like Sell (rules_global.stock_arrived_layout point 2): Save fills the right one.
      if (!wide) await saveButton(`${width} 80`, 64);
      else {
        const save = await app.evaluate(`(() => {
          const button = [...document.querySelectorAll("main button")].find((b) => b.offsetParent && /^Save/.test(b.textContent)).getBoundingClientRect();
          const line = document.querySelector("[data-stock-line]").getBoundingClientRect();
          const tiles = Math.max(...[...document.querySelectorAll("[data-item-tile]")].map((tile) => tile.getBoundingClientRect().right));
          return { h: button.height, bottom: button.bottom, beside: button.left - tiles, left: button.left - line.left, right: button.right - line.right };
        })()`);
        assert.ok(save.h >= 47.5 && save.bottom <= 900 && save.beside > 0 && Math.abs(save.left) <= 1 && Math.abs(save.right) <= 1, `${width} 80: Save in the right part, as wide as its lines (${JSON.stringify(save)})`);
        const tiles = await app.evaluate(`[...document.querySelectorAll("[data-item-tile]")].map((tile) => { const r = tile.getBoundingClientRect(); return { t: Math.round(r.top), h: Math.round(r.height) }; })`);
        assert.ok(new Set(tiles.map((tile) => tile.t)).size >= 2, `${width} 80: more than one row`);
        // As on Sell: the tiles of one row are equal; a row with a long name may be taller than the others.
        assert.equal(new Set(tiles.map(({ t, h }) => `${t} ${h}`)).size, new Set(tiles.map(({ t }) => t)).size, `${width} 80: one height in each row (${JSON.stringify(tiles)})`);
      }
      // A kg number is the size of a piece's number.
      const sameSize = async (where, selector) => {
        const sizes = await app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => getComputedStyle(el).fontSize)`);
        assert.ok(sizes.length >= 2, `${where}: ${sizes.length} number fields`);
        assert.deepEqual([...new Set(sizes)], ["18px"], `${where}: one number size`);
      };
      await app.click("^Coffee, ");
      await until(`document.querySelector('[data-stock-line="Coffee"]')`, "a second line");
      await sameSize(`${width} 80`, "[data-stock-line] input[data-field-type=quantity]");
      await app.click("^Back$");

      await app.click("^Count stock$");
      await until(`document.querySelector('[data-count-row="Coffee"] input')`, "81");
      await app.evaluate(`document.querySelector('[data-count-row="Coffee"] input').focus()`);
      await app.type("1");
      await until(`document.querySelector("[data-reason]")`, "the reasons");
      await check(`${width} 81`, 1);
      await sameSize(`${width} 81`, "[data-count-row] input");
      await saveButton(`${width} 81`);

      await app.open("stock", width, 900);
      await app.toSell();
      await app.click("(Add items|With items|items)");
      await app.allItems();
      await until(`document.querySelector('[data-item-tile="Coffee"] [data-stock-chip]')`, "20");
      await check(`${width} 20`, 4);
    }
  });
});
