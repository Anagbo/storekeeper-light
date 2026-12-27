import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Selling by weight in a real browser, phone (340, 411) and wide (768, 1280): 2.5 kg and 1.5 kg and a
// piece item in one sale; the line totals, the sale total, the stock left and the copied receipt.
// SHOTS=<folder> also writes pictures of How many?, the cart and the result at 411 and 1280.
const stock = (count, unit) => `{ trackStock: true, unit: "${unit}", lowStockAtMilli: null, countedQuantityMilli: ${count} }`;
const SEEDS = {
  shop: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Sugar", pricePesewas: 1045, stock: ${stock(10000, "kg")} });
  await createProduct({ name: "Rice", pricePesewas: 333, stock: ${stock(4000, "kg")} });
  await createProduct({ name: "Bread", pricePesewas: 500, stock: ${stock(20000, "piece")} });
  window.__db = db;
  window.__copied = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.__copied = text; } } });`
};

test("sell 2.5 kg, 1.5 kg and 2 pieces at 340, 411, 768 and 1280", { skip: !browser && "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const until = (expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
    const pageText = () => app.evaluate(`document.body.innerText`);
    const has = async (pattern, what) => waitFor(async () => pattern.test(await pageText()), what);
    for (const [width, height] of [[340, 740], [411, 900], [768, 1024], [1280, 900]]) {
      const at = `${width}`;
      const shot = async (name) => {
        if (!process.env.SHOTS || ![411, 1280].includes(width)) return;
        const { writeFileSync } = await import("node:fs");
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${process.env.SHOTS}/${name}-${width}.png`, Buffer.from(data, "base64"));
      };
      const fits = async (where) => {
        const over = await app.evaluate(`document.documentElement.scrollWidth - innerWidth`);
        assert.ok(over <= 0, `${at} ${where}: ${over}px too wide`);
        const wide = await app.evaluate(`[...document.querySelectorAll("main output, main button, [role=dialog] output, [role=dialog] button")].filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 1 && !el.querySelector("[data-count-badge]")).map((el) => el.textContent.slice(0, 30))`);
        assert.deepEqual(wide, [], `${at} ${where}: text cut off`);
      };
      const add = async (item, keys, label) => {
        await app.click(`^${item}, `);
        await app.shows("Delete last digit");
        for (const key of keys) await app.click(`^${key === "." ? "\\." : key}$`);
        await until(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(label)})`, `${at}: ${label}`);
        await fits(`38 ${item}`);
        if (item === "Sugar") {
          assert.match(await pageText(), /10\.45 for 1 kg/, `${at}: the price line`);
          assert.match(await pageText(), /How much Sugar\?/, `${at}: the title`);
          const dialogName = await app.evaluate(`document.querySelector("[role=dialog]")?.getAttribute("aria-label") ?? ""`);
          if (dialogName) assert.equal(dialogName, "How much Sugar?", `${at}: the dialog's name`);
          await shot("how-many-kg");
        }
        await app.click(`^${label.replace(".", "\\.")}$`);
        await until(`document.querySelector('[data-item-tile="${item}"] [data-count-badge]')`, `${at}: ${item} in the sale`);
      };

      await app.open("shop", width, height);
      await app.toSell();
      await app.click("(Add items|With items|items)");
      await add("Sugar", ["2", ".", "5"], "Add 2.5 kg");
      await add("Rice", ["1", ".", "5"], "Add 1.5 kg");
      // A whole-number unit: each tap adds one, no How many? step.
      await app.click("^Bread, ");
      await app.click("^Bread, ");
      await until(`document.querySelector('[data-item-tile="Bread"] [data-count-badge]')?.textContent === "×2"`, `${at}: Bread in the sale`);
      // Phone: the lines live in the sale sheet, opened from the summary row (wiring 20 SALE SHEET).
      if (await app.evaluate(`!!document.querySelector("[data-sale-summary]")`)) {
        await app.click("^Show this sale$");
        await until(`document.querySelector("[data-sale-sheet]")`, `${at}: the sale sheet`);
      }
      const text = await pageText();
      // 2.5 x 10.45 = 26.125, so 26.13; 1.5 x 3.33 = 4.995, so 5.00; 2 x 5.00 = 10.00.
      for (const amount of ["26.13", "5.00", "10.00", "41.13"]) assert.ok(text.includes(amount), `${at}: ${amount} in the cart`);
      const badges = await app.evaluate(`[...document.querySelectorAll("[data-count-badge]")].map((b) => b.textContent).sort()`);
      assert.deepEqual(badges, ["1.5 kg", "2.5 kg", "×2"], at);
      const badgesOut = await app.evaluate(`[...document.querySelectorAll("[data-count-badge]")].filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth || r.height > 24.5; }).length`);
      assert.equal(badgesOut, 0, `${at}: every badge is on one line and inside the page`);
      // The tiles' pills are also "Less {item}" (27 Dec 2026): only the lines' buttons are counted and tapped here.
      const steps = await app.evaluate(`[...document.querySelectorAll("button:not([data-tile-less])")].filter((b) => b.offsetParent && /^(Less|More|Quantity|Remove) /.test(b.getAttribute("aria-label") ?? "") && b.getAttribute("aria-label") !== "More details").map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; })`);
      assert.equal(steps.length, 12, `${at}: four buttons on three lines`);
      for (const [w, h] of steps) assert.ok(w >= 47.5 && h >= 47.5, `${at}: every line button is 48px (${w} x ${h})`);
      await fits("20");
      await shot("cart-kg");

      // The + buttons line up, also when one quantity is as long as it can be.
      const plusLefts = () => app.evaluate(`[...new Set([...document.querySelectorAll("button")].filter((b) => b.offsetParent && /^More /.test(b.getAttribute("aria-label") ?? "") && b.getAttribute("aria-label") !== "More details").map((b) => Math.round(b.getBoundingClientRect().left)))]`);
      assert.equal((await plusLefts()).length, 1, `${at}: the + buttons line up`);
      const quantity = `document.querySelector('[aria-label="Quantity Sugar"]')`;
      await app.evaluate(`${quantity}.firstChild.data = "999999.999 kg"`);
      assert.equal((await plusLefts()).length, 1, `${at}: the + buttons line up beside a long quantity`);
      await fits("20 with a long quantity");
      await app.evaluate(`${quantity}.firstChild.data = "2.5 kg"`);

      // − and + keep the decimals; the line opens again on 2.5 kg.
      await app.evaluate(`(document.querySelector('[aria-label="Less Sugar"]:not([data-tile-less])').click(), true)`);
      await has(/1\.5 kg/, `${at}: one kg less`);
      await app.click("^More Sugar$");
      await app.click("^Quantity Sugar$");
      await app.shows("Add 2.5 kg");
      await app.click("^Add 2\\.5 kg$");
      await until(`document.querySelector('[data-item-tile="Sugar"]')`, `${at}: back on 20`);

      if (width < 960) {
        // Phone goes on to Review and pay; a wide screen already has Done.
        if (await app.evaluate(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && /^Next/.test(b.textContent.trim()))`)) {
          await app.click("^Next");
          await has(/Sugar × 2\.5 kg/, `${at}: review shows 2.5 kg`);
        }
      }
      await app.click("^Done$");
      // layout_v2 point 9: a phone cash sale ends on Sell with the strip; 30 is reached through its Details button
      // (wide screens show 30 straight away).
      if (width < 768) {
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), `${at}: the strip after the sale`);
        await app.click("^Details$");
      }
      await has(/Sugar × 2\.5 kg/, `${at}: the result shows 2.5 kg`);
      assert.match(await pageText(), /41\.13/, `${at}: the sale total`);
      await fits("30");
      await shot("receipt-kg");

      const saved = await app.evaluate(`(async () => {
        const items = Object.fromEntries((await window.__db.products.toArray()).map((item) => [item.name, item.onHandMilli]));
        const [sale] = await window.__db.transactions.toArray();
        return { items, amount: sale.amountPesewas, lines: JSON.parse(sale.items_json).map((line) => [line.name, line.quantityMilli, line.total_amount]) };
      })()`);
      assert.deepEqual(saved, {
        items: { Sugar: 7500, Rice: 2500, Bread: 18000 },
        amount: 4113,
        lines: [["Sugar", 2500, 2613], ["Rice", 1500, 500], ["Bread", 2000, 1000]]
      }, `${at}: the saved sale and the stock left`);

      await app.click("^Copy receipt$");
      await until("window.__copied", `${at}: the copied receipt`);
      const receipt = await app.evaluate("window.__copied");
      for (const line of ["Sugar × 2.5 kg: GH₵26.13", "Rice × 1.5 kg: GH₵5.00", "Bread × 2: GH₵10.00", "Total: GH₵41.13"]) {
        assert.ok(receipt.split("\n").includes(line), `${at}: "${line}" in the receipt:\n${receipt}`);
      }
    }
  });
});
