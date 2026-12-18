import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";

after(async () => { db.close(); await db.delete(); });

test("fresh sale follows the active catalogue, mode changes and returns preserve the amount", async () => {
  await setPreference("posSetupCompleted", true);
  for (const width of [340, 768, 1280]) {
    await db.products.clear();
    const item = await createProduct({ name: "Rice", pricePesewas: 400 });
    // layout_v2 point 7 (V2-2): phone 20 waits for the best-seller order too (no sales: an empty map).
    setLiveQuery((deps, query) => String(query).includes("db.products.toArray") ? { products: [item] }
      : String(query).includes("bestSellerSince") ? new Map() : undefined);
    const app = await openPosApp({ width });
    try {
      await app.toSell();
      assert.equal(app.route, "SellWithItems");
      await app.tap("Sell by amount");
      await app.keys(["3"]);
      await app.tap("Sell with items");
      // Phone: the lines live in the sale sheet (wiring 20 SALE SHEET), opened from its summary row.
      if (/\d+ items? in this sale/.test(app.text())) await app.tap("Show this sale");
      assert.match(app.text(), /Other amount/);
      await app.tap("Sell by amount");
      assert.equal(app.params.amountPesewas, 300);
      // one_path_select_first (ITEM 27): Owe is chosen on 55 (D9 on wide); Back goes 17 > 55 > 15.
      await app.tap("Owe");
      assert.equal(app.route, "WhoOwesYou");
      await app.phoneBack();
      await app.phoneBack();
      assert.equal(app.route, "Sell");
      assert.equal(app.params.amountPesewas, 300);
      await app.goHome();
      await app.toSell();
      assert.equal(app.route, "SellWithItems");
      // layout_v2 point 6: on the phone the Money tab is a tab switch, and the sale follows you (the typed
      // amount is the Other amount line); on wide Home is still a screen that leaves the draft as before.
      assert.equal(app.params.amountPesewas, width < 768 ? 300 : undefined);
      await app.goHome();
      await db.products.update(item.id, { deletedAt: Date.now() });
      setLiveQuery(() => undefined);
      await app.toSell();
      assert.equal(app.route, "Sell");
      // The switch's name is an aria-label, not page text: look for the radiogroup itself.
      // sell_items_first 1 (changed 12 Dec 2026, ITEM 14): the switch ALWAYS shows on 15, also with no item.
      assert.equal([...walk(app.view.tree)].some((node) => node.props?.role === "radiogroup"), true, "the switch shows without an active item");
      await app.goHome();
      await db.products.clear();
      await app.toSell();
      assert.equal(app.route, "Sell");
    } finally { app.restoreConsole(); }
  }
});
