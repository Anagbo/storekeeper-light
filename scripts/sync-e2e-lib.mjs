// Shared helpers of the local end-to-end scripts (scripts/sync-e2e.mjs, scripts/sync-e2e-chaos.mjs).
// Not part of the test suite. Each simulated device has its own fake IndexedDB and device id.
import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { createId } from "../src/lib/ids.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce } from "../src/sync/push.js";

export const BASE = (process.argv[2] || process.env.SYNC_E2E_URL || "http://localhost:8080").replace(/\/+$/, "");
export const COUNTRY = "GH";
export const COST_KEYS = ["cost_price_pesewas", "costPricePesewas", "cost_at_sale_pesewas", "unitCostPesewas", "paystackPayoutNumber", "paystackPayoutNetwork"];
export const TABLES = ["transactions", "payments", "stockEvents", "debts", "customers", "products", "suppliers", "reminders", "signatures", "shop"];

export const phone = () => `02${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

const results = [];
export function check(label, ok, detail = "") {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  return Boolean(ok);
}

// Prints the summary and exits: 0 when every check passed.
export function finish() {
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
  process.exit(failed ? 1 : 0);
}

export async function http(path, { method = "POST", body, token } = {}) {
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

export async function serverUp() {
  try {
    return (await fetch(`${BASE}/healthz/live`)).ok;
  } catch {
    return false;
  }
}

// A sign-in by raw HTTP (not src/sync/auth.js, which holds one session per process). A temp PIN is
// changed first when the server asks (403 pin_change_required); change-pin answers with a Session.
export async function signIn({ phone: authPhone, pin, newPin, deviceId, deviceName }) {
  try {
    return await http("/auth/login", { body: { phone: authPhone, pin, deviceId, deviceName } });
  } catch (error) {
    if (error.body?.error !== "pin_change_required" || !newPin) throw error;
    return http("/auth/change-pin", { body: { phone: authPhone, pin, newPin, deviceId, deviceName } });
  }
}

// push's send and pull's fetchPage for a raw session. `onPage` sees every pull reply.
export function rawTransport(session, { onPage } = {}) {
  return {
    actorId: session.userId,
    send: (body) => http("/sync/push", { body, token: session.accessToken }),
    fetchPage: async ({ shopId, since, limit }) => {
      const page = await http(`/sync/pull?${new URLSearchParams({ shopId, since: String(since), limit: String(limit) })}`, { method: "GET", token: session.accessToken });
      onPage?.(page);
      return page;
    }
  };
}

// A device: its own IndexedDB, its own device id, the shop's database inside it.
export async function makeDevice(label, shopId, deviceId = createId()) {
  const database = createShopDatabase(shopId, { name: `e2e-${label}`, indexedDB: new IDBFactory(), IDBKeyRange });
  database.deviceId = deviceId;
  database.installId = createId();
  await database.open();
  return { label, database, deviceId };
}

export async function on(device, work) {
  setCurrentShopDatabase(device.database);
  try {
    return await work();
  } finally {
    setCurrentShopDatabase(null);
  }
}

// Push until the outbox is empty (or nothing more goes), then pull. Throws on a failure.
export async function sync(device, shopId, transport, { quiet = false } = {}) {
  for (let round = 0; round < 50; round += 1) {
    const pushed = await pushOnce(shopId, { send: transport.send, actorId: transport.actorId ?? null, database: device.database });
    if (pushed.error) throw pushed.error;
    if (!pushed.remaining || !pushed.sent) break;
  }
  const pulled = await pullOnce(shopId, { fetchPage: transport.fetchPage, database: device.database });
  if (pulled.error) throw pulled.error;
  const rejected = await device.database.syncRejected.toArray();
  if (rejected.length && !quiet) console.log(`      ${device.label}: rejected so far`, rejected.map(({ table, reason }) => `${table}:${reason}`).join(", "));
}

export async function balances(device) {
  const customers = await device.database.customers.toArray();
  const debts = await device.database.debts.toArray();
  const products = await device.database.products.toArray();
  return {
    customers: Object.fromEntries(customers.map((customer) => [customer.id, customer.totalDebtPesewas ?? 0]).sort()),
    debts: Object.fromEntries(debts.map((debt) => [debt.id, debt.amountPesewas ?? 0]).sort()),
    onHand: Object.fromEntries(products.filter((product) => product.trackStock).map((product) => [product.id, product.onHandMilli ?? 0]).sort())
  };
}

export async function counts(device) {
  return Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, await device.database.table(table).count()])));
}

export function costKeysIn(value, path = "") {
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
