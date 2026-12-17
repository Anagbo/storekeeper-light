import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { clearSaleDraft, getSaleDraft, patchSaleDraft, resetSaleDraft, saleDraftProgress, saleDraftFor, setKeptDrafts, keptDraftsOf } from "../src/pos/saleDraft.js";
import { absorbSaleDraft, withSaleDraft, withStoredKept } from "../src/pos/saleDraftRoutes.js";
import { createRouteState, pushRoute, POS_ROUTES } from "../src/pos/routes.js";

// layout_v2 point 6: the sale in progress lives in one store, not in the route params.
beforeEach(() => resetSaleDraft());

const bread = { productId: "p1", name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500, total_amount: 500 };

test("values are kept per screen, merged by patch and removed by undefined", () => {
  patchSaleDraft("Sell", { amountText: "12", amountPesewas: 1200 });
  patchSaleDraft("SellWithItems", { amountPesewas: 500, saleItems: [bread] });
  patchSaleDraft("Sell", { creditReason: "Rice for the week" });
  assert.deepEqual(saleDraftFor("Sell"), { amountText: "12", amountPesewas: 1200, creditReason: "Rice for the week" });
  assert.equal(saleDraftFor("SellWithItems").amountPesewas, 500);
  patchSaleDraft("Sell", { creditReason: undefined });
  assert.equal("creditReason" in saleDraftFor("Sell"), false);
  clearSaleDraft();
  assert.deepEqual(getSaleDraft(), {});
});

test("the Sell tab badge: the item count, a dot for a keypad amount, nothing when empty", () => {
  assert.equal(saleDraftProgress(), null);
  patchSaleDraft("Sell", { amountText: "0", amountPesewas: 0 });
  assert.equal(saleDraftProgress(), null);
  patchSaleDraft("Sell", { amountText: "5", amountPesewas: 500 });
  assert.deepEqual(saleDraftProgress(), { kind: "amount", count: 0 });
  patchSaleDraft("SellWithItems", { saleItems: [bread, { ...bread, productId: "p2" }] });
  assert.deepEqual(saleDraftProgress(), { kind: "items", count: 2 });
  // The Other amount line is the keypad amount, not an item.
  clearSaleDraft();
  patchSaleDraft("SellWithItems", { saleItems: [{ ...bread, productId: null }] });
  assert.equal(saleDraftProgress(), null);
  // Lines kept for 20 while 15 shows the keypad are the same cart.
  setKeptDrafts({ SellWithItems: { key: "sale-cart", draft: { saleItems: [bread] } } });
  assert.deepEqual(saleDraftProgress(), { kind: "items", count: 1 });
});

test("a draft value in a route state goes to the store and leaves the params", () => {
  const sell = pushRoute(createRouteState(POS_ROUTES.Sell, { amountText: "7", amountPesewas: 700 }), POS_ROUTES.ReviewAndPay, { amountPesewas: 700, saleItems: [], paymentChoice: "momo" });
  const absorbed = absorbSaleDraft(sell);
  assert.deepEqual(absorbed.history[0].params, {});
  assert.deepEqual(absorbed.params, { amountPesewas: 700, saleItems: [] });
  assert.deepEqual(saleDraftFor("Sell"), { amountText: "7", amountPesewas: 700 });
  assert.deepEqual(saleDraftFor("ReviewAndPay"), { paymentChoice: "momo" });
  // The screen is drawn with its values, and the route functions see them in the params of the whole stack.
  assert.equal(withSaleDraft(absorbed).params.paymentChoice, "momo");
  assert.equal(withStoredKept(absorbed).history[0].params.amountText, "7");
});

test("a saved sale ends the draft; kept drafts follow the route functions", () => {
  patchSaleDraft("Sell", { amountText: "9", amountPesewas: 900 });
  setKeptDrafts({ NewPerson: { key: "k", draft: { newPersonName: "Ama" } } });
  assert.equal(keptDraftsOf().NewPerson.draft.newPersonName, "Ama");
  absorbSaleDraft(createRouteState(POS_ROUTES.SaleRecorded, { transaction: { id: "t1" } }));
  assert.deepEqual(getSaleDraft(), {});
});
