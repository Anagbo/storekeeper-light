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
    setLiveQuery((deps, query) => String(query).includes("db.products.toArray") ? { products: [item] } : undefined);
    const app = await openPosApp({ width });
    try {
      await app.tap("Sell");
      assert.equal(app.route, "SellWithItems", `${width}: opens on Items`);
      await app.tap("Sell by amount");
      await app.keys(["5"]);
      // On 15 Cash is the only payment that stays selected; MoMo opens 61 and Back returns with the draft.
      await app.tap("MoMo");
      assert.equal(app.route, "MoMoChoice");
      await app.phoneBack();
      assert.equal(app.route, "Sell", `${width}: back from MoMo lands on 15`);
      assert.equal(app.params.amountPesewas, 500, `${width}: amount kept after MoMo`);
      await app.tap("Sell with items");
      assert.notEqual(app.route, "Sell", `${width}: on the items side`);
      await app.tap("Sell by amount");
      assert.equal(app.route, "Sell");
      assert.equal(app.params.amountPesewas, 500, `${width}: amount kept`);
      assert.notEqual(app.params.paymentMethod, "momo", `${width}: the payment choice is still Cash`);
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
      if (width < 768) {
        await app.tap(/^Next/);
        assert.equal(hasSwitch(app), false, `${width}: the pay step (${app.route}) has no switch`);
      }
    } finally { app.restoreConsole(); }
  }
});
