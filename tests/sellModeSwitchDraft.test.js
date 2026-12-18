import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";

// rules_global.sell_items_first 1: Items and Amount keep the draft (amount, payment choice, items).
after(async () => { db.close(); await db.delete(); });

// The switch's name is an aria-label (not in the page text): look for the radiogroup itself.
const hasSwitch = (app) => [...walk(app.view.tree)].some((node) => node.props?.role === "radiogroup" && node.props["aria-label"] === "How are you selling?");

test("the switch keeps the amount and the payment choice both ways; with items Amount is the pay step with the switch", async () => {
  await setPreference("posSetupCompleted", true);
  for (const width of [340, 1280]) {
    await db.products.clear();
    const item = await createProduct({ name: "Rice", pricePesewas: 400 });
    // V2-2: 20 also reads the last 30 days of sales for the best-seller order (none here: A to Z).
    setLiveQuery((deps, query) => String(query).includes("db.products.toArray") ? { products: [item] } : String(query).includes("bestSellerSince") ? new Map() : undefined);
    const app = await openPosApp({ width });
    try {
      await app.toSell();
      assert.equal(app.route, "SellWithItems", `${width}: opens on Items`);
      await app.tap("Sell by amount");
      await app.keys(["5"]);
      // one_path_select_first (ITEM 27): 15 has no payment row; Next opens 55 (D9 on wide) and Back returns
      // to 15 with the draft.
      await app.tap(/^Next · /);
      assert.notEqual(app.route, "Sell", `${width}: Next leaves 15`);
      await app.phoneBack();
      assert.equal(app.route, "Sell", `${width}: back from 55 lands on 15`);
      assert.equal(app.params.amountPesewas, 500, `${width}: amount kept after 55`);
      await app.tap("Sell with items");
      assert.notEqual(app.route, "Sell", `${width}: on the items side`);
      await app.tap("Sell by amount");
      assert.equal(app.route, "Sell");
      assert.equal(app.params.amountPesewas, 500, `${width}: amount kept`);
      assert.equal(hasSwitch(app), true, `${width}: no item in the sale, the switch shows on 15`);

      await app.tap("Sell with items");
      await app.tap(/^R?Rice/);
      if (app.route === "HowManyItem") await app.tap("Add 1");
      // With items in the cart Amount is what Back on 20 does: 15 with the cart kept for the items side.
      await app.tap("Sell by amount");
      assert.equal(app.route, "Sell", `${width}: Amount with items goes to 15`);
      assert.equal(app.params.amountPesewas, 500);
      // sell_items_first 1, 7 and 8 (12 Dec 2026): with items in the sale 15 is the pay step and the switch
      // still shows; Items returns to the items side.
      assert.equal(hasSwitch(app), true, `${width}: 15 with items still has the switch`);
      await app.tap(/^(Sell with items|Items, \d+ added)$/);
      // Phone: the lines live in the sale sheet (wiring 20 SALE SHEET), opened from its summary row.
      if (/\d+ items? in this sale/.test(app.text())) await app.tap("Show this sale");
      assert.match(app.text(), /Rice/, `${width}: the item is still in the cart`);
      assert.match(app.text(), /Other amount/, `${width}: the typed amount is the Other amount line`);
      // Phone: Next opens the pay step, which has no switch. Wide pays on the combined screen itself.
      // layout_v2 point 8 step b (V2-3): the pay step is a sheet over 20 (20 stays below it, inert, with its switch).
      if (width < 768) {
        await app.tap(/^Next/);
        const sheet = [...walk(app.view.tree)].find((node) => node.props?.["data-charge-sheet"] !== undefined);
        assert.ok(sheet, `${width}: the pay step is the Review and pay sheet`);
        assert.equal([...walk(sheet)].some((node) => node.props?.role === "radiogroup"), false, `${width}: the pay step (${app.route}) has no switch`);
      }
    } finally { app.restoreConsole(); }
  }
});
