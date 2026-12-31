import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { currentShopDatabase } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { recordReturn, undoReturn } from "../src/db/returns.js";
import { recordCashSale } from "../src/db/sales.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, currentShopId, getShopRecord, startShops, updateShopFields } from "../src/db/shops.js";
import { recordStockArrived } from "../src/db/stock.js";
import { returnsSettingsOf } from "../src/pos/returns/returnRules.js";
import { resetAuthMemory } from "../src/sync/auth.js";
import { resetSellerListMemory, writeStoredSellers } from "../src/sync/sellerList.js";
import { chooseSeller, resetSellingAs } from "../src/sync/sellingAs.js";
import { toWire } from "../src/sync/wire.js";
import { buildBackup, importDatabaseFromJson, validateBackupData } from "../src/utils/backup.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { saleLine } from "./helpers/builders.js";

// Returns (2.5.0): the two saves, the owner's two settings, and a backup with returns in it.
let database;
let bread;

beforeEach(async () => {
  resetAuthMemory();
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  database = currentShopDatabase();
  resetSellerListMemory();
  resetSellingAs();
  bread = await createProduct({ name: "Bread", pricePesewas: 1200, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 0 } });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 10_000 }] });
});

const sixBreads = () => [saleLine({ productId: bread.id, name: "Bread", quantity: 6, unitPricePesewas: 1200 })];
const soldForCash = (now) => recordCashSale({ amountPesewas: 7200, saleItems: sixBreads(), ...(now && { now }) });
const lines = (quantity, destination = "shelf") => [{ lineIndex: 0, quantityMilli: quantity * 1000, destination }];
const onHand = async () => (await database.products.get(bread.id)).onHandMilli;
const count = () => database.transactions.where("type").anyOf("return", "return_undo").count();

test("a cash sale: money back, the goods on the shelf, and undone again", async () => {
  const sold = await soldForCash();
  const returned = await recordReturn({ saleId: sold.id, lines: lines(2), method: "momo" });
  assert.deepEqual([returned.offDebtPesewas, returned.paidBackPesewas, returned.paidBackMethod], [0, 2400, "momo"]);
  assert.equal(await onHand(), 6000);
  await recordReturn({ saleId: sold.id, lines: lines(1, "damaged"), method: "cash" });
  assert.equal(await onHand(), 6000);
  await assert.rejects(undoReturn(returned.id), { code: "notNewest" });
  await assert.rejects(recordReturn({ saleId: sold.id, lines: lines(4), method: "cash" }), { code: "tooMany", lineIndex: 0 });
  const [, last] = await database.transactions.where("type").equals("return").sortBy("createdAt");
  await undoReturn(last.id);
  await undoReturn(returned.id);
  assert.equal(await onHand(), 4000);
  await assert.rejects(undoReturn(returned.id), { code: "notNewest" });
  assert.equal(await count(), 4, "what was refused was not saved");
  assert.deepEqual((await checkLedgerConsistency(database)).issues, []);
});

test("a credit sale paid in part: what is owed first, the rest is paid back; the same tap twice is one return", async () => {
  const { transactionId, debtId, customerId } = await recordCreditSale({ amountPesewas: 7200, name: "Ama", saleItems: sixBreads() });
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 6000 }] });
  const save = () => recordReturn({ saleId: transactionId, lines: lines(2), method: "cash", attemptId: "one" });
  const returned = await save();
  assert.equal((await save()).id, returned.id);
  assert.equal(await count(), 1);
  assert.deepEqual([returned.offDebtPesewas, returned.paidBackPesewas, returned.debtId], [1200, 1200, debtId]);
  assert.deepEqual([(await database.debts.get(debtId)).amountPesewas, (await database.customers.get(customerId)).totalDebtPesewas], [0, 0]);
  // All of the next one is paid back: it names the person, and no debt.
  const next = await recordReturn({ saleId: transactionId, lines: lines(1), method: "cash" });
  assert.deepEqual([next.customerId, "debtId" in next, next.signedAmountPesewas], [customerId, false, 0]);
  await assert.rejects(recordReturn({ saleId: transactionId, lines: lines(4), method: "cash" }), { code: "tooMany" });
  assert.deepEqual((await checkLedgerConsistency(database)).issues, []);
});

test("a salesperson: only while the switch is on and within the days; never the undo", async () => {
  const old = await soldForCash(Date.now() - 15 * 86_400_000);
  const recent = await soldForCash();
  await rememberShopAccounts([currentShopId()], { userId: "u-1", role: "salesperson" }, { replace: true });
  const give = (sold) => recordReturn({ saleId: sold.id, lines: lines(1), method: "cash" });
  await assert.rejects(give(recent), { code: "notAllowed" });
  await rememberShopAccounts([currentShopId()], { userId: "u-1", role: "owner" }, { replace: true });
  await updateShopFields({ returnsSalespersonsAllowed: true });
  const byOwner = await give(old);
  await rememberShopAccounts([currentShopId()], { userId: "u-1", role: "salesperson" }, { replace: true });
  await assert.rejects(give(old), { code: "tooOld" });
  assert.equal((await give(recent)).type, "return");
  await assert.rejects(undoReturn(byOwner.id), { name: "OwnerOnlyError" });
});

test("a shared phone: somebody else chosen on it is not the owner", async () => {
  const sold = await soldForCash();
  const kofi = { userId: "c3", name: "Kofi", pinSet: true, pinVersion: 1 };
  await writeStoredSellers(database, { shared: true, sellers: [kofi] });
  chooseSeller(kofi, currentShopId());
  await assert.rejects(recordReturn({ saleId: sold.id, lines: lines(1), method: "cash" }), { code: "notAllowed" });
  await updateShopFields({ returnsSalespersonsAllowed: true });
  const returned = await recordReturn({ saleId: sold.id, lines: lines(1), method: "cash" });
  assert.equal(returned.soldBy, "c3");
  await assert.rejects(undoReturn(returned.id), { name: "OwnerOnlyError" });
  resetSellingAs();
});

// As it leaves the phone: through JSON, where a number that is none becomes null.
const sent = (record) => JSON.parse(JSON.stringify(toWire("transactions", record)[0]));

test("every return that is saved goes out with amountPesewas: whole pesewas, off the debt and paid back together", async () => {
  const cash = await soldForCash();
  await recordReturn({ saleId: cash.id, lines: lines(2), method: "cash" });
  await recordReturn({ saleId: cash.id, lines: lines(1, "damaged"), method: "momo" });
  const { transactionId, debtId } = await recordCreditSale({ amountPesewas: 7200, name: "Ama", saleItems: sixBreads() });
  await recordReturn({ saleId: transactionId, lines: lines(1) }); // all off the debt
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 5000 }] });
  await recordReturn({ saleId: transactionId, lines: lines(1), method: "cash" }); // part off the debt, part paid back
  await recordReturn({ saleId: transactionId, lines: lines(1), method: "cash" }); // all paid back
  // Refunds that have to be rounded, and a line without an item.
  const rice = await createProduct({ name: "Rice", pricePesewas: 333, stock: { trackStock: true, unit: "kg", countedQuantityMilli: 0 } });
  const mixed = await recordCashSale({ amountPesewas: 800, saleItems: [
    saleLine({ productId: rice.id, name: "Rice", unit: "kg", quantityMilli: 1500, unitPricePesewas: 333 }),
    saleLine({ productId: null, name: "Other amount", unitPricePesewas: 300 })
  ] });
  await recordReturn({ saleId: mixed.id, lines: [{ lineIndex: 0, quantityMilli: 700, destination: "shelf" }], method: "cash" });
  await recordReturn({ saleId: mixed.id, lines: [{ lineIndex: 0, quantityMilli: 800, destination: "damaged" }, { lineIndex: 1, quantityMilli: 1000 }], method: "cash" });

  const payloads = (await database.transactions.where("type").equals("return").toArray()).map((record) => sent(record).payload);
  assert.equal(payloads.length, 7);
  for (const payload of payloads) {
    assert.ok(Number.isSafeInteger(payload.amountPesewas), `amountPesewas is ${JSON.stringify(payload.amountPesewas)}`);
    assert.equal(payload.amountPesewas, payload.offDebtPesewas + payload.paidBackPesewas);
  }
  const split = payloads.map(({ offDebtPesewas, paidBackPesewas }) => `${offDebtPesewas > 0}/${paidBackPesewas > 0}`);
  assert.deepEqual([...new Set(split)].sort(), ["false/true", "true/false", "true/true"]);
});

test("an undo goes out with type, returnId and saleId only, and soldBy beside them on a shared phone", async () => {
  const sold = await soldForCash();
  const undone = async () => {
    const returned = await recordReturn({ saleId: sold.id, lines: lines(1), method: "cash" });
    return { returned, wire: sent(await undoReturn(returned.id)) };
  };
  const envelope = ["actorId", "createdAt", "deviceId", "id", "payload", "reversalOf", "shopId", "type", "v"];
  const alone = await undone();
  assert.deepEqual(alone.wire.payload, { type: "return_undo", returnId: alone.returned.id, saleId: sold.id });
  assert.deepEqual(Object.keys(alone.wire).sort(), envelope);
  // A shared phone with its owner chosen on it.
  const ama = { userId: alone.returned.actorId, name: "Ama", pinSet: true, pinVersion: 1 };
  await writeStoredSellers(database, { shared: true, sellers: [ama] });
  chooseSeller(ama, currentShopId());
  const shared = await undone();
  assert.deepEqual(shared.wire.payload, { type: "return_undo", returnId: shared.returned.id, saleId: sold.id });
  assert.deepEqual(Object.keys(shared.wire).sort(), [...envelope, "soldBy"].sort());
  assert.equal(shared.wire.soldBy, ama.userId);
  resetSellingAs();
});

test("the two settings: absent is off and 14 days; both go out with the shop and come back in a backup", async () => {
  assert.deepEqual(returnsSettingsOf(await getShopRecord()), { returnsSalespersonsAllowed: false, returnsDays: 14 });
  assert.deepEqual(returnsSettingsOf({ returnsSalespersonsAllowed: "yes", returnsDays: 2.5 }), { returnsSalespersonsAllowed: false, returnsDays: 14 });
  await updateShopFields({ returnsSalespersonsAllowed: true, returnsDays: 30 });
  assert.deepEqual(returnsSettingsOf(await getShopRecord()), { returnsSalespersonsAllowed: true, returnsDays: 30 });
  const queued = (await database.outbox.toArray()).filter((row) => row.table === "shop").flatMap((row) => row.fields);
  assert.ok(queued.includes("returnsSalespersonsAllowed") && queued.includes("returnsDays"));
  const backup = await buildBackup();
  assert.ok(validateBackupData(backup));
  for (const wrong of [{ returnsDays: "14" }, { returnsDays: -1 }, { returnsSalespersonsAllowed: 1 }]) {
    assert.throws(() => validateBackupData({ ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, ...wrong } } }), TypeError);
  }
});

test("a backup with returns restores on a new phone; one that was refused is sent anew and counts", async () => {
  const sold = await soldForCash();
  const returned = await recordReturn({ saleId: sold.id, lines: lines(2), method: "cash" });
  await undoReturn((await recordReturn({ saleId: sold.id, lines: lines(1), method: "cash" })).id);
  const backup = await buildBackup();
  backup.data.transactions = backup.data.transactions.map((record) => (record.id === returned.id ? { ...record, refused: true } : record));
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  database = currentShopDatabase();
  assert.equal(await count(), 3);
  assert.equal("refused" in await database.transactions.get(returned.id), false);
  assert.equal(await onHand(), 6000);
  assert.ok((await database.outbox.toArray()).some((row) => row.recordId === returned.id));
});
