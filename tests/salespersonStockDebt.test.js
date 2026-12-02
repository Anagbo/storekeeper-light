import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { OWNER_ONLY_ROUTES } from "../src/pos/ownerRoutes.js";
import { becomeRole, freshShop, goTo, has, openAs, refusesSave } from "./helpers/roleApp.js";

let m;
let shopId;
let sugar;
let debtId;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  sugar = await m.products.createProduct({ name: "Sugar", price: "5" });
  await m.stock.setTrackStock(sugar.id, true);
  for (const amountPesewas of [5000, 3000]) {
    const customer = await m.db.customers.toCollection().first();
    await m.debtLedger.recordManualDebt({ name: "Esi", amountPesewas, ...(customer && { customerId: customer.id }) });
  }
  debtId = (await m.db.debts.toCollection().first()).id;
});

const person = async () => {
  const debt = await m.db.debts.get(debtId);
  return { debtId, customerId: debt.customerId, customerName: "Esi" };
};

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";
  test(`stock and debt, ${where}: Count stock, Add debt, Add to debt and corrections`, async () => {
    const app = await openAs(m, shopId, "salesperson", { width });
    const owner = await openAs(m, shopId, "owner", { width });
    for (const [route, params, label] of [
      ["MyItems", undefined, "Count stock"],
      ["PeopleWhoOweYou", undefined, /Add debt/],
      ["DebtorDetail", await person(), /Add to debt/],
      ["DebtorDetail", await person(), /Correct (balance|this entry)/]
    ]) {
      await becomeRole(m, shopId, "salesperson");
      await goTo(app, "MyItems");
      await goTo(app, route, params);
      assert.equal(has(app, label), false, `${route} ${label}`);
      await becomeRole(m, shopId, "owner");
      await goTo(owner, "MyItems");
      await goTo(owner, route, params);
      assert.equal(has(owner, label), true, `owner: ${route} ${label}`);
    }
    app.restoreConsole();
  });

  test(`stock and debt, ${where}: no Undo after a payment; the receipt does not wait`, async () => {
    const saved = await m.debts.recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 100 }] });
    const result = { ...saved, undoExpiresAt: Date.now() + 60_000 };
    const app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "PaymentReceived", result);
    assert.equal(app.route, "PaymentReceived");
    assert.equal(has(app, /Undo/), false);
    assert.doesNotMatch(app.text(), /undo/i);
    app.restoreConsole();
    const owner = await openAs(m, shopId, "owner", { width });
    await goTo(owner, "PaymentReceived", result);
    assert.equal(has(owner, /Undo/), true);
    owner.restoreConsole();
  });
}

test("stock and debt: every owner-only screen goes Home for a salesperson; the owner opens Count stock", async () => {
  const app = await openAs(m, shopId, "salesperson");
  for (const [route, params] of [...OWNER_ONLY_ROUTES.stockAndDebt.map((name) => [name, {}]), ["WhoOwesYou", { manualDebt: true }], ["NewPerson", { manualDebt: true }]]) {
    await goTo(app, "MyItems");
    await goTo(app, route, params);
    assert.equal(app.route, "Home", route);
  }
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await goTo(owner, "CountStock");
  assert.equal(owner.route, "CountStock");
  owner.restoreConsole();
});

test("stock and debt: the saves are refused for a salesperson and allowed for the owner", async () => {
  const [arrived] = await m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 4000 }] });
  const count = { productId: sugar.id, countedQuantityMilli: 3000 };
  const adjust = { productId: sugar.id, signedQuantityMilli: -1000, reason: "damaged" };
  const debt = await m.db.debts.get(debtId);
  const correction = { debtId, expectedUpdatedAt: debt.updatedAt, newBalancePesewas: 100, reasonCode: "other", reasonNote: "x" };
  const { collectionId } = await m.debts.recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 100 }] });
  await becomeRole(m, shopId, "salesperson");
  await refusesSave(m, () => m.stock.recordStockCount(count), "count");
  await refusesSave(m, () => m.stock.recordStockCounts({ counts: [count] }), "counts");
  await refusesSave(m, () => m.stock.addStockCount(count), "add count");
  await refusesSave(m, () => m.stock.recordStockAdjust(adjust), "adjust");
  await refusesSave(m, () => m.stock.reverseStockEvent({ stockEventId: arrived.id }), "reverse");
  await refusesSave(m, () => m.stock.setTrackStock(sugar.id, false), "track");
  await refusesSave(m, () => m.debtLedger.correctDebtBalance(correction), "correct");
  await refusesSave(m, () => m.debtLedger.recordManualDebt({ name: "Yaw", amountPesewas: 100 }), "add debt");
  await refusesSave(m, () => m.debts.undoDebtCollection({ collectionId }), "undo");
  await becomeRole(m, shopId, "owner");
  await m.debts.undoDebtCollection({ collectionId });
  await m.stock.recordStockCounts({ counts: [count] });
  await m.stock.recordStockAdjust(adjust);
});

test("stock and debt: a salesperson still sells, sells on credit and takes a payment", async () => {
  await becomeRole(m, shopId, "salesperson");
  const debtsBefore = await m.db.debts.count();
  await m.sales.recordCashSale({ amountPesewas: 500 });
  await m.debts.recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 100 }] });
  await m.debts.recordCreditSale({ amountPesewas: 700, name: "Kojo", creditReason: "x" });
  assert.equal(await m.db.transactions.where("type").equals("sale").count(), 2);
  assert.equal(await m.db.debts.count(), debtsBefore + 1);
});
