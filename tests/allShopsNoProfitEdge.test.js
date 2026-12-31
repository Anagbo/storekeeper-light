import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { saleLine } from "./helpers/builders.js";
import { GOOD_LAYOUT, layoutOf, openWalk, sizeName, SIZES } from "./helpers/roleWalk.js";

// My money, All shops, when one shop has no profit yet (sales, no cost, no stock bought): the profit is the other shop's
// alone, the money figures and the rows have both, at every size. SHOP_PROFIT_SHOTS_DIR=<folder> takes pictures.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SHOP_PROFIT_SHOTS_DIR || "";
const LONG_SHOP = "Adum Central Market Provisions and Cosmetics shop";

const line = (cost) => JSON.stringify([saleLine({ productId: "p-1", name: "Rice", unitPricePesewas: 1_000_000, quantity: 300, ...(cost && { cost }) }, { saved: true })]);
const sale = (id, amountPesewas, items) => `{ id: "${id}", type: "sale", amountPesewas: ${amountPesewas}, total_amount: ${amountPesewas}, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: ${amountPesewas}, momoReceivedPesewas: 0, items_json: ${JSON.stringify(items)}, createdAt: Date.now(), updatedAt: Date.now() }`;

// mine: what the open shop has. The other shop has one sale with no cost.
const seed = (mine) => `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop(${JSON.stringify(LONG_SHOP)});
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
  ${mine}
  const { createShopDatabase } = await import("./src/db/db.js");
  const adum = createShopDatabase(other.id);
  await adum.open();
  await adum.transactions.put(${sale("0190aaaa-0000-7000-8000-0000000000a1", 300_000_000, line())});
  adum.close();`;

const SEEDS = {
  // Cash-based: stock was bought, no cost is known.
  cash: seed(`await recordCashSale({ amountPesewas: 200000 });
    await recordExpense({ amountPesewas: 90000, paidAmountPesewas: 90000, category: "stock", paidWith: "cash" });`),
  // Counted: every line of the open shop has its cost.
  counted: seed(`await db.transactions.put(${sale("0190aaaa-0000-7000-8000-0000000000b2", 300_000_000, line(400_000))});`)
};

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

const READ = `(() => {
  const text = (selector) => document.querySelector(selector)?.innerText.replace(/\\s+/g, " ") ?? null;
  const block = document.querySelector("[data-profit-block]"), box = block.getBoundingClientRect(), lines = {};
  for (const card of block.children) { const r = card.getBoundingClientRect(); (lines[Math.round(r.top)] ??= []).push(r.right); }
  return {
    items: text("[data-profit-view=items]"), estimated: text("[data-profit-view=estimated]"), hero: text("[data-block=money-left]"), moneyIn: text("[data-card=money-in]"),
    rows: [...document.querySelectorAll("[data-shop-row]")].map((row) => row.innerText.replace(/\\s+/g, " ")),
    gaps: Object.values(lines).map((rights) => Math.round(box.right - Math.max(...rights))).filter((gap) => gap > 1)
  };
})()`;

async function toAllShops(app, shop, size, at) {
  await openWalk(app, shop, size);
  await app.tab("Money");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-dropdown]") && !!document.querySelector("[data-card=money-in]")`), `${at}: My money`);
  await app.evaluate(`(document.querySelector("[data-shop-dropdown]").click(), true)`);
  await app.click("^All shops$");
  await waitFor(() => app.evaluate(`document.querySelectorAll("[data-shop-row]").length === 2 && !!document.querySelector("[data-profit-block]")`), `${at}: both shops`);
  await sleep(300);
}

for (const size of SIZES) {
  test(`All shops at ${sizeName(size)}: the profit leaves out the shop with No profit yet; the money has both`, { skip: SKIP, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      const name = sizeName(size).replace(" ", "-");
      for (const shop of ["cash", "counted"]) {
        const at = `${name} ${shop}`;
        await toAllShops(app, shop, size, at);
        const seen = await app.evaluate(READ);
        assert.equal(seen.rows.length, 2, `${at}: a row for each shop`);
        assert.ok(seen.rows.some((row) => row.includes(LONG_SHOP.slice(0, 12)) && row.includes("3,000,000.00")), `${at}: the shop without profit has its money (${seen.rows})`);
        if (shop === "cash") {
          assert.match(seen.moneyIn, /3,002,000\.00/, `${at}: Money in of both`);
          assert.equal(seen.items, null, `${at}: nothing counted`);
          assert.match(seen.estimated, /1,100\.00/, `${at}: the other shop's estimate alone`);
          assert.match(seen.estimated, /2,000\.00/, `${at}: the sum under it is of that shop`);
          assert.doesNotMatch(seen.estimated, /3,00\d,\d{3}\.\d\d|No profit yet/, `${at}: never the old estimate of the other`);
        } else {
          assert.match(seen.moneyIn, /6,000,000\.00/, `${at}: Money in of both`);
          assert.match(seen.items, /1,800,000\.00.*1 of 2/, `${at}: the counted profit, and the lines of both`);
          assert.match(seen.estimated, /1,800,000\.00/, `${at}: the estimate is the costed shop's`);
          assert.doesNotMatch(seen.estimated, /4,800,000\.00/, `${at}: not its sales on top`);
        }
        assert.deepEqual(seen.gaps, [], `${at}: the profit cards fill their lines`);
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `${at}: nothing sticks out or is cut`);
        if (shop === "cash") await shot(app, `all-shops-${shop}-${name}`);
        await app.evaluate(`(document.querySelector("[data-profit-block]").scrollIntoView({ block: "end" }), true)`);
        await sleep(250);
        await shot(app, `all-shops-${shop}-profit-${name}`);
      }
    });
  });
}
