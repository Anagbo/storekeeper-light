import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { pushRoute, POS_ROUTES, createRouteState, backRoute } from "../src/pos/routes.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

const sourcePaths = {
  sell: new URL("../src/pos/Sell.jsx", import.meta.url),
  cart: new URL("../src/pos/SellWithItems.jsx", import.meta.url),
  review: new URL("../src/pos/ReviewAndPay.jsx", import.meta.url)
};

before(async () => {
  await db.open();
});

beforeEach(async () => {
  await db.transactions.clear();
});

after(async () => {
  db.close();
  await db.delete();
});

test("sell-flow screens 15, 20 and 55 expose the required contracts", async () => {
  const [sell, cartScreen, reviewScreen, cartParts, reviewSave] = await Promise.all([
    ...Object.values(sourcePaths),
    // 20's cart and 55's save live in shared parts since the wide D9 screen (23 Nov 2026).
    new URL("../src/pos/SellItemsParts.jsx", import.meta.url),
    new URL("../src/pos/useItemsSaleSave.js", import.meta.url)
  ].map((url) => readFile(url, "utf8")));
  const cart = cartScreen + cartParts;
  const review = reviewScreen + reviewSave;

  // one_path_select_first 1 (ITEM 27): 15 never saves; Next opens 55.
  assert.doesNotMatch(sell, /onNavigate\("SaleRecorded"/);
  assert.match(sell, /onNavigate\("ReviewAndPay"/);
  assert.match(sell, /onNavigate\("SellWithItems"/);
  // canGoOn is canSave on a sale without items, and the whole cart's total on the pay step
  // (sell_items_first 7 and 8, 12 Dec 2026).
  assert.match(sell, /const canGoOn = payStep \? Number\.isSafeInteger\(payPesewas\) && payPesewas > 0 : canSave;/);
  assert.match(sell, /const nextDisabled = !canGoOn;/);
  assert.match(sell, /if \(!canGoOn\) return/);
  assert.match(cart, /name: "Other amount"/);
  assert.match(cart, /subtitle: "From Sell"/);
  assert.match(cart, /return normalizeSaleItems\(\[\{/);
  assert.match(cart, /onNavigate\("ReviewAndPay"/);
  // V2-2: 20's Next is drawn by SellBar, so its disabled state is passed as nextDisabled (same condition); V2-3
  // names it once, as the sheet's reopen waits for the same condition.
  assert.match(cart, /nextDisabled = !cart\.length \|\| result === undefined \|\| needsItem/);
  assert.match(cart, /nextDisabled=\{nextDisabled\}/);
  assert.match(review, /t\("review\.title"\)/);
  assert.match(review, /t\("review\.howPaid"\)/);
  assert.match(review, /onNavigate\("SplitPayment"/);
  assert.match(review, /onNavigate\("WhoOwesYou"/);
  assert.match(review, /onSaveSale/);
});

// one_path_select_first 1 and 8 (ITEM 27; replaces the SELL AMOUNT RULE tile test): 15 has no payment row.
// At GH₵0.00 Next is disabled with the reason “Type an amount first.” and a tap goes nowhere; after a
// typed 5 Next opens 55 with the amount and no lines.
test("15 Sell: no payment row; at GH₵0.00 Next is disabled with its reason; a typed 5 enables it and opens 55", async () => {
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const went = [];
  const view = render({ type: Sell, props: { params: {}, onNavigate: (...a) => went.push(a), onUpdateParams() {} } });
  const host = (label) => {
    let found = null;
    for (const node of walk(view.tree)) {
      if (node.type !== "button") continue;
      if (label instanceof RegExp ? label.test(textOf(node).trim()) : textOf(node).trim() === label || node.props["aria-label"] === label) found = node;
    }
    return found;
  };
  for (const label of ["Cash", "MoMo", "Owe", "Split", "Split payment", "Done"]) assert.equal(host(label), null, `no ${label} on 15`);
  const next = host(/^Next · /);
  assert.equal(textOf(next).trim(), "Next · ₵0.00");
  assert.equal(next.props.disabled, true);
  assert.equal(next.props["aria-describedby"], "sell-done-why");
  assert.match(textOf(view.tree), /Type an amount first\./);
  assert.doesNotMatch(textOf(view.tree), /Then press Done or Enter/);
  next.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(went, [], "a tap on the disabled Next goes nowhere");
  host("5").props.onClick({ preventDefault() {}, stopPropagation() {} });
  view.rerender();
  const enabled = host(/^Next · /);
  assert.notEqual(enabled.props.disabled, true);
  assert.doesNotMatch(textOf(view.tree), /Type an amount first/);
  enabled.props.onClick();
  assert.deepEqual(went, [["ReviewAndPay", { amountPesewas: 500, saleItems: [] }]]);
});

test("journey C carries the typed amount through the cart and review into screen 30", async () => {
  const otherAmount = saleLine({ productId: null, name: "Other amount", unitPricePesewas: 500 }, { saved: true });
  const bread = saleLine({ productId: productIdFor(1), name: "Bread", quantity: 2, unitPricePesewas: 400 }, { saved: true });
  const sell = createRouteState(POS_ROUTES.Sell, { amountPesewas: 500, saleItems: [] });
  const cart = pushRoute(sell, POS_ROUTES.SellWithItems, { amountPesewas: 500, saleItems: [otherAmount] });
  const review = pushRoute(cart, POS_ROUTES.ReviewAndPay, {
    amountPesewas: 1300,
    saleItems: [otherAmount, bread]
  });

  assert.equal(review.current, POS_ROUTES.ReviewAndPay);
  assert.equal(review.params.saleItems[0].name, "Other amount");
  assert.equal(backRoute(review).current, POS_ROUTES.SellWithItems);
  assert.deepEqual(backRoute(review).params.saleItems, [otherAmount]);

  const transaction = await recordCashSale({
    amountPesewas: 1300,
    cashReceivedPesewas: 1300,
    momoReceivedPesewas: 0,
    saleItems: review.params.saleItems,
    now: 123
  });
  assert.equal(transaction.payment_method, "cash");
  // Each saved line also carries its cost snapshot (null here: no cost set); the item line also
  // carries stockBeforeMilli: null (not a tracked item), the Other amount line has no item.
  assert.deepEqual(JSON.parse(transaction.items_json), [
    { ...otherAmount, cost_at_sale_pesewas: null },
    { ...bread, cost_at_sale_pesewas: null, stockBeforeMilli: null }
  ]);
});

test("a sale without items completes directly from screen 15", async () => {
  const transaction = await recordCashSale({
    amountPesewas: 500,
    cashReceivedPesewas: 500,
    momoReceivedPesewas: 0,
    saleItems: [],
    now: 456
  });

  assert.equal(transaction.amountPesewas, 500);
  assert.deepEqual(JSON.parse(transaction.items_json), []);
  assert.equal(await db.transactions.count(), 1);
});
