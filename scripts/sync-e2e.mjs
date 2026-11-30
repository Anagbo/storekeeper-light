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
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { appDb, getDevice } from "../src/db/appDb.js";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { putThing } from "../src/db/envelope.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { createId } from "../src/lib/ids.js";
import { toInternationalPhone } from "../src/lib/phoneNumber.js";
import { addStaff, registerShop, setApiUrl, syncTransport } from "../src/sync/auth.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce } from "../src/sync/push.js";

const BASE = (process.argv[2] || process.env.SYNC_E2E_URL || "http://localhost:8080").replace(/\/+$/, "");
const COUNTRY = "GH";
const OWNER_PIN = "482916";
const STAFF_TEMP_PIN = "735102";
const STAFF_PIN = "619274";
const COST_KEYS = ["cost_price_pesewas", "costPricePesewas", "cost_at_sale_pesewas", "unitCostPesewas", "paystackPayoutNumber", "paystackPayoutNetwork"];
const TABLES = ["transactions", "payments", "stockEvents", "debts", "customers", "products", "suppliers", "reminders", "signatures", "shop"];

const phone = () => `02${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const results = [];
const check = (label, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

async function http(path, { method = "POST", body, token } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method,
    headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(`${method} ${path} answered ${response.status}: ${text}`);
    error.status = response.status;
    error.body = json;
    throw error;
  }
  return json;
}

async function serverUp() {
  try {
    return (await fetch(`${BASE}/healthz/live`)).ok;
  } catch {
    return false;
  }
}

// A device: its own IndexedDB, its own device id, the shop's database inside it.
async function makeDevice(label, shopId, deviceId) {
  const database = createShopDatabase(shopId, { name: `e2e-${label}`, indexedDB: new IDBFactory(), IDBKeyRange });
  database.deviceId = deviceId;
  database.installId = createId();
  await database.open();
  return { label, database, deviceId };
}

async function on(device, work) {
  setCurrentShopDatabase(device.database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

async function sync(device, shopId, transport) {
  for (let round = 0; round < 50; round += 1) {
    const pushed = await pushOnce(shopId, { send: transport.send, database: device.database });
    if (pushed.error) throw pushed.error;
    if (!pushed.remaining || !pushed.sent) break;
  }
  const pulled = await pullOnce(shopId, { fetchPage: transport.fetchPage, database: device.database });
  if (pulled.error) throw pulled.error;
  const rejected = await device.database.syncRejected.toArray();
  if (rejected.length) console.log(`      ${device.label}: rejected so far`, rejected.map(({ table, reason }) => `${table}:${reason}`).join(", "));
}

async function balances(device) {
  const customers = await device.database.customers.toArray();
  const debts = await device.database.debts.toArray();
  const products = await device.database.products.toArray();
  return {
    customers: Object.fromEntries(customers.map((customer) => [customer.id, customer.totalDebtPesewas ?? 0]).sort()),
    debts: Object.fromEntries(debts.map((debt) => [debt.id, debt.amountPesewas ?? 0]).sort()),
    onHand: Object.fromEntries(products.filter((product) => product.trackStock).map((product) => [product.id, product.onHandMilli ?? 0]).sort())
  };
}

async function counts(device) {
  return Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, await device.database.table(table).count()])));
}

function costKeysIn(value, path = "") {
  if (typeof value === "string" && value.startsWith("[")) {
    try {
      return costKeysIn(JSON.parse(value), path);
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.flatMap((inner, index) => costKeysIn(inner, `${path}[${index}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [
    ...(COST_KEYS.includes(key) ? [`${path}.${key}`] : []),
    ...costKeysIn(inner, `${path}.${key}`)
  ]);
}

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

  const registered = await registerShop({ name: "Ama Owner", shopId, shopName: "E2E Provisions", phone: ownerPhone, pin: OWNER_PIN, country: COUNTRY, deviceName: "E2E owner phone" });
  check("register-shop returns tokens and a recovery code", Boolean(registered.recoveryCode), `needsRecoveryCode=${registered.needsRecoveryCode}`);
  await addStaff(shopId, { name: "Kofi Sales", phone: staffPhone, tempPin: STAFF_TEMP_PIN, country: COUNTRY });
  const ownerTransport = syncTransport;

  // Device B: the salesperson's phone. Its own session (raw HTTP), its own device id. Auth phones are
  // international (+233…); the temp PIN must be changed first (403 pin_change_required), and
  // change-pin answers with a Session.
  const b = await makeDevice("B-sales", shopId, createId());
  const staffAuthPhone = toInternationalPhone(staffPhone, COUNTRY);
  let staffSession;
  try {
    staffSession = await http("/auth/login", { body: { phone: staffAuthPhone, pin: STAFF_TEMP_PIN, deviceId: b.deviceId, deviceName: "E2E till" } });
  } catch (error) {
    if (error.body?.error !== "pin_change_required") throw error;
    staffSession = await http("/auth/change-pin", { body: { phone: staffAuthPhone, pin: STAFF_TEMP_PIN, newPin: STAFF_PIN, deviceId: b.deviceId, deviceName: "E2E till" } });
  }
  check("salesperson signs in (temp PIN changed)", Boolean(staffSession?.accessToken), `role=${staffSession?.role ?? "?"}`);
  const costLeaks = [];
  const staffTransport = {
    send: (body) => http("/sync/push", { body, token: staffSession.accessToken }),
    fetchPage: async ({ shopId: id, since, limit }) => {
      const page = await http(`/sync/pull?${new URLSearchParams({ shopId: id, since: String(since), limit: String(limit) })}`, { method: "GET", token: staffSession.accessToken });
      costLeaks.push(...costKeysIn(page));
      return page;
    }
  };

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
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error("The end-to-end run stopped:", error);
  process.exit(1);
});
