// Client sync 2, step 6: local end-to-end check against a real backend. Not part of the test suite.
//
//   1. Start the backend on http://localhost:8080 (its own repo; a fresh database is best).
//   2. node scripts/sync-e2e.mjs            (or: node scripts/sync-e2e.mjs http://host:port)
//
// It registers a shop and its owner (through src/sync/auth.js), creates a salesperson, and runs two
// simulated devices, each with its own fake IndexedDB: device A (owner) and device B (salesperson).
// Both make sales, debts, collections and stock changes offline, then sync (push, then pull) in
// turns. It prints whether balances, on-hand quantities and record counts match on both devices,
// and whether any pull to the salesperson carried a cost field. Exit code 0 when all checks pass.
import "fake-indexeddb/auto";
import { appDb, getDevice } from "../src/db/appDb.js";
import { getMeta } from "../src/db/meta.js";
import { putThing } from "../src/db/envelope.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { createId } from "../src/lib/ids.js";
import { toInternationalPhone } from "../src/lib/phoneNumber.js";
import { addStaff, registerShop, setApiUrl, syncTransport } from "../src/sync/auth.js";
import { BASE, COUNTRY, balances, check, costKeysIn, counts, finish, makeDevice, on, phone, rawTransport, serverUp, signIn, sync } from "./sync-e2e-lib.mjs";

const OWNER_PIN = "482916";
const STAFF_TEMP_PIN = "735102";
const STAFF_PIN = "619274";

async function main() {
  console.log(`Sync end-to-end against ${BASE}`);
  if (!(await serverUp())) {
    console.error(`No backend answers at ${BASE}. Start it first (see the comment at the top of this file).`);
    process.exit(2);
  }
  await setApiUrl(BASE);
  const shopId = createId();
  const ownerPhone = phone();
  const staffPhone = phone();

  // Device A: the owner's phone, where the shop is made.
  const { deviceId: ownerDeviceId } = await getDevice();
  const a = await makeDevice("A-owner", shopId, ownerDeviceId);
  const now = Date.now();
  await putThing(a.database.shop, { id: shopId, shopId, name: "E2E Provisions", country: COUNTRY, currency: "GHS", currencyExponent: 2, createdAt: now, v: 1, deletedAt: null });

  const registered = await registerShop({ name: "Ama Owner", userId: (await getMeta(a.database)).localOwnerActorId, shopId, shopName: "E2E Provisions", phone: ownerPhone, pin: OWNER_PIN, country: COUNTRY, deviceName: "E2E owner phone" });
  check("register-shop returns tokens and a recovery code", Boolean(registered.recoveryCode), `needsRecoveryCode=${registered.needsRecoveryCode}`);
  await addStaff(shopId, { name: "Kofi Sales", phone: staffPhone, tempPin: STAFF_TEMP_PIN, country: COUNTRY });
  const ownerTransport = syncTransport;

  // Device B: the salesperson's phone. Its own session (raw HTTP), its own device id. Auth phones are
  // international (+233…); the temp PIN must be changed first (403 pin_change_required), and
  // change-pin answers with a Session.
  const b = await makeDevice("B-sales", shopId, createId());
  const staffAuthPhone = toInternationalPhone(staffPhone, COUNTRY);
  const staffSession = await signIn({ phone: staffAuthPhone, pin: STAFF_TEMP_PIN, newPin: STAFF_PIN, deviceId: b.deviceId, deviceName: "E2E till" });
  check("salesperson signs in (temp PIN changed)", Boolean(staffSession?.accessToken), `role=${staffSession?.role ?? "?"}`);
  const costLeaks = [];
  const staffTransport = rawTransport(staffSession, { onPage: (page) => costLeaks.push(...costKeysIn(page)) });

  // Round 1: the owner sets up stock and a credit; both phones sync.
  const setup = await on(a, async () => {
    const rice = await createProduct({ name: "Rice", price: "9", cost: "7" });
    await setTrackStock(rice.id, true);
    await recordStockIn({ productId: rice.id, quantityMilli: 10_000, unitCostPesewas: 700 });
    const { debtId } = await recordCreditSale({ name: "Ama", phone: phone(), amountPesewas: 6000 });
    await recordCashSale({ amountPesewas: 900, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 1000, unit: "piece", unitPricePesewas: 900, total_amount: 900 }] });
    return { riceId: rice.id, debtId };
  });
  await sync(a, shopId, ownerTransport);
  await sync(b, shopId, staffTransport);

  // Round 2: offline on both phones.
  await on(a, async () => {
    await recordDebtCollection({ debtId: setup.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }] });
    await recordStockIn({ productId: setup.riceId, quantityMilli: 2000, unitCostPesewas: 750 });
    await recordCashSale({ amountPesewas: 1800, saleItems: [{ productId: setup.riceId, name: "Rice", quantityMilli: 2000, unit: "piece", unitPricePesewas: 900, total_amount: 1800 }] });
  });
  await on(b, async () => {
    await recordDebtCollection({ debtId: setup.debtId, parts: [{ paymentMethod: "momo", amountPesewas: 500 }] });
    await recordCashSale({ amountPesewas: 2700, saleItems: [{ productId: setup.riceId, name: "Rice", quantityMilli: 3000, unit: "piece", unitPricePesewas: 900, total_amount: 2700 }] });
    await recordCreditSale({ name: "Kwame", phone: phone(), amountPesewas: 3000 });
  });

  // Sync in turns until both have everything.
  for (const device of [a, b, a, b]) await sync(device, shopId, device === a ? ownerTransport : staffTransport);

  const [balanceA, balanceB] = [await balances(a), await balances(b)];
  const [countA, countB] = [await counts(a), await counts(b)];
  check("debt balances match", JSON.stringify(balanceA.debts) === JSON.stringify(balanceB.debts), JSON.stringify(balanceA.debts));
  check("customer balances match", JSON.stringify(balanceA.customers) === JSON.stringify(balanceB.customers));
  check("Ama owes 4 500 on both", balanceA.debts[setup.debtId] === 4500 && balanceB.debts[setup.debtId] === 4500);
  check("on-hand matches", JSON.stringify(balanceA.onHand) === JSON.stringify(balanceB.onHand), JSON.stringify(balanceA.onHand));
  check("rice on hand is 6 on both", balanceA.onHand[setup.riceId] === 6000 && balanceB.onHand[setup.riceId] === 6000);
  check("record counts match", JSON.stringify(countA) === JSON.stringify(countB), JSON.stringify(countA));
  check("outboxes are empty", (await a.database.outbox.count()) === 0 && (await b.database.outbox.count()) === 0);
  check("nothing was rejected", (await a.database.syncRejected.count()) === 0 && (await b.database.syncRejected.count()) === 0);
  check("the salesperson never received a cost field", costLeaks.length === 0, costLeaks.slice(0, 5).join(", "));
  const riceOnB = await b.database.products.get(setup.riceId);
  check("the salesperson's rice has no cost price", riceOnB && !("cost_price_pesewas" in riceOnB));

  a.database.close();
  b.database.close();
  appDb.close();
  finish();
}

main().catch((error) => {
  console.error("The end-to-end run stopped:", error);
  process.exit(1);
});
