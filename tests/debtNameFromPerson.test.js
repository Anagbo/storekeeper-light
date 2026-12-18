import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { correctDebtBalance, recordManualDebt, updateCustomerProfile } from "../src/db/debtLedger.js";
import { setPreference } from "../src/db/preferences.js";
import { debtPersonName } from "../src/lib/debtName.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { loadKnownCustomers } from "../src/pos/duplicatePerson.js";
import { getUrgentCustomerDebts } from "../src/pos/money.js";
import { groupUnpaidDebts } from "../src/pos/owed.js";
import { getLargestUnpaidBalances } from "../src/utils/debtBalances.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";
import { debt, openingCredit, person } from "./helpers/builders.js";

// A3 item 3 (backlog L85): a debt keeps no copy of the person's name. Every place that shows or uses
// a debt's name reads the person (customerId -> customers); an older debt that still carries a copy
// shows the person's current name, and its copy is used only when the person is missing.

globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps.map((dep) => (typeof dep === "number" && dep > 1e12 ? "now" : dep)))}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

const DAY = 86_400_000;

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.products, db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

const hasCopy = (record) => "customerName" in record || "customer_name" in record;

// The names the list readers give for every open debt.
async function namesShown() {
  const [debts, customers] = await Promise.all([db.debts.where("status").equals("unpaid").toArray(), db.customers.toArray()]);
  return {
    owed: groupUnpaidDebts(debts, customers).map((row) => row.customerName),
    urgent: getUrgentCustomerDebts(debts, new Date(), customers).map((row) => row.customerName),
    largest: getLargestUnpaidBalances(debts, customers).map((row) => row.customerName),
    known: (await loadKnownCustomers()).filter((row) => row.totalDebtPesewas > 0).map((row) => row.name)
  };
}

test("a new debt (credit sale, added on top, Add to debt) has no name copy and shows the person's name everywhere", async () => {
  const sale = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 1500, now: Date.now() - 2 * DAY });
  await recordCreditSale({ customerId: sale.customerId, name: "Ama Mensah", amountPesewas: 500, now: Date.now() - DAY });
  const manual = await recordManualDebt({ name: "Kofi Boateng", amountPesewas: 700, note: "", now: Date.now() - DAY });
  const debts = await db.debts.toArray();
  assert.equal(debts.length, 2);
  for (const record of debts) assert.equal(hasCopy(record), false, "no customerName or customer_name on the debt");
  assert.ok(manual);
  assert.deepEqual(await namesShown(), {
    owed: ["Ama Mensah", "Kofi Boateng"],
    urgent: ["Ama Mensah", "Kofi Boateng"],
    largest: ["Ama Mensah", "Kofi Boateng"],
    known: ["Ama Mensah", "Kofi Boateng"]
  });
});

test("renaming the person shows the new name on every debt reader and rewrites no debt", async () => {
  const { customerId } = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 1500, now: Date.now() - 2 * DAY });
  const before = await db.debts.toArray();
  await updateCustomerProfile({ customerId, name: "Ama Owusu" });
  assert.deepEqual(await db.debts.toArray(), before, "the debt is not touched (same updatedAt, same fields)");
  const shown = await namesShown();
  for (const names of Object.values(shown)) assert.deepEqual(names, ["Ama Owusu"]);
  // A correction made after the rename names the person as they are now.
  const [open] = before;
  await correctDebtBalance({ debtId: open.id, expectedUpdatedAt: open.updatedAt, newBalancePesewas: 1000, reasonCode: "wrong_amount" });
  const correction = (await db.transactions.toArray()).find((row) => row.type === "debt_adjustment");
  assert.equal(correction.customer_name, "Ama Owusu");
});

test("renaming the person: Home, Owed (32), the person’s page (43) and Collect (25) show the new name", async () => {
  const { customerId, debtId } = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 1500, now: Date.now() - 20 * DAY, dueDate: new Date(Date.now() - 10 * DAY).toISOString().slice(0, 10) });
  await updateCustomerProfile({ customerId, name: "Ama Owusu" });
  const app = await openPosApp();
  after(() => app.restoreConsole());
  app.expectAtStart();
  await app.toHome();
  assert.match(app.text(), /Ama Owusu/, "Home Collect first");
  assert.doesNotMatch(app.text(), /Mensah/);
  const home = () => [...walk(app.view.tree)].find((node) => node.type?.name === "Home");
  home().props.onNavigate("DebtorDetail", { debtId });
  await app.settle();
  assert.equal(app.route, "DebtorDetail");
  assert.match(app.text(), /Ama Owusu/, "43");
  assert.doesNotMatch(app.text(), /Mensah/);
  await app.goHome();
  home().props.onNavigate("CollectPayment", { debtId });
  await app.settle();
  assert.equal(app.route, "CollectPayment");
  assert.match(app.text(), /Ama Owusu/, "25");
  assert.doesNotMatch(app.text(), /Mensah/);
  await app.goHome();
  await app.tab("Owed");
  assert.match(app.text(), /Ama Owusu/, "32");
  assert.doesNotMatch(app.text(), /Mensah/);
});

test("an old debt that still carries a copy shows the person's current name", async () => {
  const ama = person({ name: "Ama Owusu" });
  await db.customers.add(ama);
  const old = debt({ amountPesewas: 900, customerId: ama.id, customerName: "Ama Mensah" });
  assert.equal(old.customer_name, "Ama Mensah");
  await db.debts.add(old);
  await db.transactions.add(openingCredit(old));
  assert.equal(debtPersonName(old, ama), "Ama Owusu");
  const shown = await namesShown();
  for (const names of Object.values(shown)) assert.deepEqual(names, ["Ama Owusu"]);
});

test("a debt whose person is missing falls back to its copy", async () => {
  const orphan = debt({ amountPesewas: 900, customerName: "Yaw Old" });
  await db.debts.add(orphan);
  assert.equal(await db.customers.get(orphan.customerId), undefined);
  assert.equal(debtPersonName(orphan, undefined), "Yaw Old");
  assert.equal(debtPersonName({ customer_name: " Yaw Old " }, null), "Yaw Old", "the snake_case copy too");
  const shown = await namesShown();
  assert.deepEqual(shown.owed, ["Yaw Old"]);
  assert.deepEqual(shown.urgent, ["Yaw Old"]);
  assert.deepEqual(shown.largest, ["Yaw Old"]);
  assert.deepEqual(shown.known, ["Yaw Old"]);
  // No copy and no person: nothing to show (the lists say Unnamed customer, as before).
  assert.equal(debtPersonName({ customerId: "gone" }, null), "");
});
