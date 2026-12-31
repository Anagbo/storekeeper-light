import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { currentShopDatabase } from "../src/db/db.js";
import { addEvent, isAboutPerson, requeueAll } from "../src/db/envelope.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { resetSellerListMemory, writeStoredSellers } from "../src/sync/sellerList.js";
import { chooseSeller, resetSellingAs } from "../src/sync/sellingAs.js";
import { toWire } from "../src/sync/wire.js";
import { productIdFor, sale, saleLine } from "./helpers/builders.js";

// Returns (2.5.0): the two records as they are stored and sent (tests/fixtures/contract/README.md "Returns").
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/events/${name}.json`, import.meta.url), "utf8"));
const RETURN = fixture("transaction-return");
const UNDO = fixture("transaction-return-undo");
let database;

const line = (overrides = {}) => ({ lineIndex: 0, productId: productIdFor(1), quantityMilli: 1000, refundPesewas: 1200, destination: "shelf", ...overrides });

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  database = currentShopDatabase();
  resetSellerListMemory();
  resetSellingAs();
});

test("a return goes out as the contract's, with the amount every other record has", async () => {
  const { payload } = RETURN;
  const record = returnRecord({
    sale: { id: payload.saleId, customerId: payload.customerId, debtId: payload.debtId },
    lines: JSON.parse(payload.lines_json), offDebtPesewas: 700, paidBackPesewas: 500, paidBackMethod: "cash", now: RETURN.createdAt
  });
  await addEvent(database.transactions, record);
  const [wire] = toWire("transactions", record);
  assert.equal(wire.type, "transaction");
  assert.equal(wire.createdAt, RETURN.createdAt);
  assert.equal(wire.reversalOf, null);
  const { amountPesewas, ...rest } = wire.payload;
  assert.deepEqual(rest, payload);
  assert.equal(amountPesewas, 1200, "off the debt and paid back together");
});

test("an undo carries the return and the sale, nothing else", async () => {
  const record = returnUndoRecord({ returned: { id: UNDO.payload.returnId, type: "return", saleId: UNDO.payload.saleId }, now: UNDO.createdAt });
  await addEvent(database.transactions, record);
  const [wire] = toWire("transactions", record);
  assert.deepEqual(wire.payload, UNDO.payload);
  assert.equal(wire.reversalOf, null);
  assert.throws(() => returnUndoRecord({ returned: sale() }), TypeError, "a sale is not undone with it");
});

test("no debt: no customer, no debt, nothing signed; no money back: no method", () => {
  const paid = returnRecord({ sale: sale(), lines: [line()], paidBackPesewas: 1200, paidBackMethod: "momo" });
  assert.deepEqual([paid.signedAmountPesewas, "customerId" in paid, "debtId" in paid], [0, false, false]);
  assert.equal(Object.is(paid.signedAmountPesewas, -0), false);
  const owed = returnRecord({ sale: { id: "s", customerId: "c", debtId: "d" }, lines: [line()], offDebtPesewas: 1200 });
  assert.equal("paidBackMethod" in owed, false);
});

test("a cost never gets in, and a line without an item has no destination", () => {
  const { lines_json: json, ...record } = returnRecord({
    sale: sale(), paidBackPesewas: 1500, paidBackMethod: "cash",
    lines: [line({ cost_at_sale_pesewas: 900 }), line({ lineIndex: 1, productId: undefined, refundPesewas: 300 })]
  });
  assert.equal(/cost/i.test(json + JSON.stringify(Object.keys(record))), false);
  assert.deepEqual(JSON.parse(json)[1], { lineIndex: 1, productId: null, quantityMilli: 1000, refundPesewas: 300 });
});

test("what does not add up, or goes nowhere, is refused before it is saved", () => {
  const good = { sale: { id: "s", customerId: "c", debtId: "d" }, lines: [line()], paidBackPesewas: 1200, paidBackMethod: "cash" };
  assert.ok(returnRecord(good));
  for (const [name, wrong] of Object.entries({
    "no lines": { lines: [] },
    "201 lines": { lines: Array.from({ length: 201 }, () => line({ refundPesewas: 0 })), paidBackPesewas: 0 },
    "money that does not add up": { paidBackPesewas: 1100 },
    "no method": { paidBackMethod: "card" },
    "no destination": { lines: [line({ destination: undefined })] },
    "nothing returned": { lines: [line({ quantityMilli: 0 })] },
    "a debt nobody has": { sale: sale(), offDebtPesewas: 1200, paidBackPesewas: 0 }
  })) assert.throws(() => returnRecord({ ...good, ...wrong }), TypeError, name);
});

test("a return off a debt must name the person; one without a debt need not", async () => {
  assert.equal(isAboutPerson("transactions", { type: "return", debtId: "d" }), true);
  assert.equal(isAboutPerson("transactions", { type: "return" }), false);
  await assert.rejects(addEvent(database.transactions, { type: "return", saleId: "s", debtId: "d", lines_json: "[]" }), /customerId/);
  assert.equal(await database.transactions.count(), 0);
});

test("both are queued with who made them and who sold, and sent again after a server reset", async () => {
  const kofi = { userId: "c3", name: "Kofi", pinSet: true, pinVersion: 1 };
  await writeStoredSellers(database, { shared: true, sellers: [kofi] });
  chooseSeller(kofi, currentShopId());
  const sold = sale({ items: [saleLine({ unitPricePesewas: 1200 }, { saved: true })] });
  const returned = returnRecord({ sale: sold, lines: [line()], paidBackPesewas: 1200, paidBackMethod: "cash" });
  await addEvent(database.transactions, returned);
  const undo = returnUndoRecord({ returned });
  await addEvent(database.transactions, undo);
  resetSellingAs();

  // A new shop queues its own shop record too.
  const queued = (await database.outbox.toArray()).filter((row) => row.table === "transactions");
  assert.deepEqual(queued.map((row) => [row.recordId, row.kind]).sort(), [[returned.id, "event"], [undo.id, "event"]].sort());
  for (const record of [returned, undo]) {
    assert.equal(record.soldBy, "c3");
    assert.ok(record.actorId && record.id && record.deviceId && record.shopId);
    assert.equal("soldBy" in toWire("transactions", record)[0].payload, false, "next to the payload, not in it");
  }
  await database.outbox.clear();
  await requeueAll(database);
  const again = (await database.outbox.toArray()).filter((row) => row.table === "transactions").map((row) => row.recordId).sort();
  assert.deepEqual(again, [returned.id, undo.id].sort());
});
