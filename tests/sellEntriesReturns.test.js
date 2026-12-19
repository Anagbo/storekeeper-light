import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { walk } from "./helpers/renderJsx.js";

// rules_global.sell_items_first 2: every FRESH entry to Sell opens the items screen when the shop has an
// active item (the receipt's New sale, the end of Who is selling? (87) when it came from Sell); a RETURN
// with a draft (back from Split, Add items, 87 from 15) lands where the person was and keeps the draft.
const KOFI = { userId: "c3", name: "Kofi", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 };
let m;
let app;
afterEach(() => {
  app?.restoreConsole();
  app = null;
  m?.sellingAs.resetSellingAs();
});

async function shopWithItem(role = "owner", width) {
  let shopId;
  ({ m, shopId } = await freshShop());
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  await m.products.createProduct({ name: "Rice", pricePesewas: 400 });
  app = await openAs(m, shopId, role, { width });
  return app;
}

// The app opens on Sell (layout_v2 point 2), so each entry here goes away first and comes back, as the Sell tab does.
async function sell(width) {
  reloadQueries();
  await app.toHome();
  if (width >= 768) await app.side("Sell");
  else await app.toSell();
  reloadQueries();
  await app.settle();
}

async function amountOnKeypad(digit) {
  await app.tap("Sell by amount");
  await app.keys([digit]);
  assert.equal(app.route, "Sell");
}

// V2-4: on the phone the cash sale itself returns to Sell with the strip (no 30, no New sale); that return is a
// fresh entry too, so it opens on Items. Wide keeps 30 and its New sale.
for (const width of [340, 1280]) {
  test(`${width}px: ${width < 768 ? "the return to Sell after a cash sale" : "the receipt's New sale"} is a fresh entry on Items`, async () => {
    await shopWithItem("owner", width);
    await sell(width);
    assert.equal(app.route, "SellWithItems");
    await amountOnKeypad("5");
    await app.tap(/^Done/);
    if (width < 768) {
      reloadQueries();
      await app.settle();
      app.expectSaleStrip("the cash sale");
    } else {
      assert.equal(app.route, "SaleRecorded");
      await app.tap(/New sale/);
      reloadQueries();
      await app.settle();
    }
    assert.equal(app.route, "SellWithItems", "Sell opens on Items");
    assert.equal(app.params.amountPesewas, undefined, "nothing of the saved sale");
  });
}

test("returns from Split and from Add items land on 15 with the amount kept", async () => {
  await shopWithItem("owner");
  await sell(340);
  await amountOnKeypad("5");
  // one_path_select_first (ITEM 27): Split is chosen on 55; Back goes 16 > 55 > 15.
  await app.tap("Split");
  assert.equal(app.route, "SplitPayment");
  await app.phoneBack();
  assert.equal(app.route, "ReviewAndPay", "back from Split");
  await app.phoneBack();
  assert.equal(app.route, "Sell", "back from 55");
  assert.equal(app.params.amountPesewas, 500);
  await app.tap(/^(Sell with items|Items, \d+ added)$/);
  assert.equal(app.route, "SellWithItems");
  await app.phoneBack();
  assert.equal(app.route, "Sell", "back from Add items");
  assert.equal(app.params.amountPesewas, 500);
});

test("shared phone: Sell asks Who is selling? first, then opens on Items; Close opens nothing; Switch on 15 keeps the draft", async () => {
  await shopWithItem("salesperson");
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [KOFI] });
  reloadQueries();
  await app.settle();
  const asking = () => [...walk(app.view.tree)].some((node) => node.type?.name === "WhoIsSelling");

  await sell(340);
  assert.equal(asking(), true, "87 asks first");
  app.expectAtHome();
  m.sellingAs.closeWhoIsSelling();
  await app.settle();
  app.expectAtHome("Close: nothing opened");

  await sell(340);
  assert.equal(asking(), true);
  m.sellingAs.chooseSeller(KOFI);
  reloadQueries();
  await app.settle();
  assert.equal(app.route, "SellWithItems", "the end of 87 from Sell opens on Items");

  await amountOnKeypad("5");
  await app.tap("Switch");
  assert.equal(asking(), true, "Switch on 15 asks again");
  m.sellingAs.chooseSeller(KOFI);
  await app.settle();
  assert.equal(app.route, "Sell", "a return from 87 stays on 15");
  assert.equal(app.params.amountPesewas, 500);
});
