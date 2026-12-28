import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  chooseSaleCustomer, chooseSaleLevel, clearSaleDraft, getSaleDraft, keepSaleLevel, patchSaleDraft, removeSaleCustomer,
  resetSaleDraft, saleCustomerOf, saleDraftProgress, saleLevelSetBy, showLastSale, withoutSaleCustomer, withSaleCustomer,
  withSaleLevel
} from "../src/pos/saleDraft.js";
import { absorbSaleDraft, dropSaleDraft, openedSell, withStoredKept } from "../src/pos/saleDraftRoutes.js";
import { createRouteState, POS_ROUTES } from "../src/pos/routes.js";
import { effectiveLevelId } from "../src/lib/itemPrice.js";
import { loadAuth, resetAuthMemory } from "../src/sync/auth.js";
import { updateShopState } from "../src/db/shopState.js";
import { appDb } from "../src/db/appDb.js";
import { chooseSeller, resetSellingAs, switchSeller } from "../src/sync/sellingAs.js";

// Price levels on Sell, part 1: the customer and the level kept on the sale draft.
beforeEach(() => resetSaleDraft());

const LEVELS = [{ id: "base", isBase: true }, { id: "whole" }, { id: "dist" }, { id: "old", archivedAt: 5 }];
const ama = { id: "c-ama", name: "Ama", priceLevelId: "whole" };
const kofi = { id: "c-kofi", name: "Kofi" };
const chosen = { customerId: "c-ama", priceLevelId: "whole" };
const none = { customerId: null, priceLevelId: null };

test("a new draft has no customer and the base level", () => {
  assert.deepEqual(saleCustomerOf(), none);
});

test("a customer brings their level; another one too; an archived or unknown one is the base level", () => {
  assert.deepEqual(withSaleCustomer(ama, LEVELS), chosen);
  assert.deepEqual(withSaleCustomer(kofi, LEVELS), { customerId: "c-kofi", priceLevelId: "base" });
  assert.deepEqual(withSaleCustomer({ ...kofi, priceLevelId: "old" }, LEVELS), { customerId: "c-kofi", priceLevelId: "base" });
  chooseSaleCustomer(ama, LEVELS);
  assert.deepEqual(saleCustomerOf(), chosen);
  chooseSaleCustomer(kofi, LEVELS);
  assert.deepEqual(saleCustomerOf(), { customerId: "c-kofi", priceLevelId: "base" });
});

test("with no base level record the base is stored as nothing, never a guessed id", () => {
  chooseSaleCustomer(kofi, [{ id: "whole" }]);
  assert.deepEqual(saleCustomerOf(), { customerId: "c-kofi", priceLevelId: null });
  chooseSaleLevel("whole");
  chooseSaleLevel(null);
  assert.equal(saleCustomerOf().priceLevelId, null);
  assert.deepEqual(Object.keys(getSaleDraft().saleCustomer), ["customerId"]);
});

test("removing the customer keeps the level; a level chosen by hand keeps the customer", () => {
  assert.deepEqual(withoutSaleCustomer(chosen), { customerId: null, priceLevelId: "whole" });
  assert.deepEqual(withSaleLevel(chosen, "dist"), { customerId: "c-ama", priceLevelId: "dist" });
  chooseSaleCustomer(ama, LEVELS);
  removeSaleCustomer();
  assert.deepEqual(saleCustomerOf(), { customerId: null, priceLevelId: "whole" });
  chooseSaleCustomer(ama, LEVELS);
  chooseSaleLevel("dist");
  assert.deepEqual(saleCustomerOf(), { customerId: "c-ama", priceLevelId: "dist" });
});

test("a level archived while the draft holds it reads as the base and stays stored", () => {
  chooseSaleCustomer(ama, LEVELS);
  const later = LEVELS.map((level) => (level.id === "whole" ? { ...level, archivedAt: 9 } : level));
  assert.equal(effectiveLevelId(saleCustomerOf().priceLevelId, later), "base");
  assert.equal(saleCustomerOf().priceLevelId, "whole");
});

test("alone it is no sale in progress; emptying the cart keeps it", () => {
  chooseSaleCustomer(ama, LEVELS);
  assert.equal(saleDraftProgress(), null);
  patchSaleDraft("SellWithItems", { saleItems: [{ productId: "p1", quantityMilli: 1000, unit: "piece" }] });
  patchSaleDraft("SellWithItems", { saleItems: undefined });
  assert.deepEqual(saleCustomerOf(), chosen);
});

test("a change of route state (the back key, a tab) leaves it in the store", () => {
  chooseSaleCustomer(ama, LEVELS);
  const state = createRouteState(POS_ROUTES.SellWithItems);
  absorbSaleDraft(withStoredKept(state));
  openedSell(state, true);
  assert.deepEqual(saleCustomerOf(), chosen);
});

test("it ends on a saved sale, on a saved credit sale and on Leave", () => {
  const ends = [
    () => absorbSaleDraft(createRouteState(POS_ROUTES.SaleRecorded, { transaction: { id: "t1" } })),
    () => absorbSaleDraft(createRouteState(POS_ROUTES.CreditSaved, {})),
    () => showLastSale({ id: "t2", amountPesewas: 100 }),
    () => dropSaleDraft(),
    () => clearSaleDraft()
  ];
  for (const end of ends) {
    chooseSaleCustomer(ama, LEVELS);
    end();
    assert.deepEqual(saleCustomerOf(), none, String(end));
  }
});

test("who set the level: default, a customer or a hand; kept by Keep and Remove, ended with the draft", () => {
  assert.equal(saleLevelSetBy(), "default");
  chooseSaleCustomer(ama, LEVELS);
  assert.equal(saleLevelSetBy(), "customer");
  chooseSaleLevel("dist");
  assert.equal(saleLevelSetBy(), "hand");
  keepSaleLevel(kofi);
  assert.deepEqual([saleLevelSetBy(), saleCustomerOf()], ["hand", { customerId: "c-kofi", priceLevelId: "dist" }]);
  removeSaleCustomer();
  assert.equal(saleLevelSetBy(), "hand");
  chooseSaleCustomer(ama, LEVELS);
  assert.equal(saleLevelSetBy(), "customer");
  for (const end of [() => showLastSale({ id: "t3", amountPesewas: 100 }), () => dropSaleDraft()]) {
    chooseSaleLevel("dist");
    end();
    assert.equal(saleLevelSetBy(), "default", String(end));
  }
});

test("30 in view mode (an earlier sale) keeps it", () => {
  chooseSaleCustomer(ama, LEVELS);
  absorbSaleDraft(createRouteState(POS_ROUTES.SaleRecorded, { viewSaleId: "t1" }));
  assert.deepEqual(saleCustomerOf(), chosen);
});

test("another shop, or a sign-out, finds it empty", async () => {
  updateShopState({ shopId: "shop-1" });
  chooseSaleCustomer(ama, LEVELS);
  updateShopState({ shopId: "shop-2" });
  assert.deepEqual(saleCustomerOf(), none, "shop switch");
  await appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: ["shop-2"] });
  resetAuthMemory();
  await loadAuth();
  chooseSaleCustomer(ama, LEVELS);
  assert.deepEqual(saleCustomerOf(), chosen);
  resetAuthMemory();
  assert.deepEqual(saleCustomerOf(), none, "sign-out");
});

test("on a shared phone it stays with the cart when the seller changes, as the draft does", () => {
  updateShopState({ shopId: "shop-1" });
  chooseSeller({ userId: "s-kofi", name: "Kofi" }, "shop-1");
  chooseSaleCustomer(ama, LEVELS);
  switchSeller();
  chooseSeller({ userId: "s-esi", name: "Esi" }, "shop-1");
  assert.deepEqual(saleCustomerOf(), chosen);
  resetSellingAs();
});
