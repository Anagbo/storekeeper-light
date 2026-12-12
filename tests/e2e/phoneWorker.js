// One phone for tests/e2e/reconnectReset.e2e.js, run as a worker thread. Each worker loads its own
// copy of the app modules, so it has its own fake-indexeddb, its own device id and its own sign-in
// (src/sync/auth.js keeps the session in module state, one per process). The main script sends one
// command at a time and gets back counts, hashes, ids and error codes only: never a PIN, a token or a
// recovery code. The real fetch goes to E2E_API_URL through the app's own sync code.
import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import { getDevice } from "../../src/db/appDb.js";
import { db } from "../../src/db/db.js";
import { updateThing } from "../../src/db/envelope.js";
import { getMeta } from "../../src/db/meta.js";
import { createProduct } from "../../src/db/products.js";
import { recordCashSale } from "../../src/db/sales.js";
import { createShop, openShop } from "../../src/db/shops.js";
import { recordStockArrived } from "../../src/db/stock.js";
import { recordCreditSale, recordDebtCollection } from "../../src/db/debts.js";
import { recordExpense } from "../../src/db/suppliers.js";
import { getShopState } from "../../src/db/shopState.js";
import { createId } from "../../src/lib/ids.js";
import { toInternationalPhone } from "../../src/lib/phoneNumber.js";
import {
  ApiError, authErrorKind, authorizedRequest, changePin, getAuthState, login, registerShop, setApiUrl, syncTransport
} from "../../src/sync/auth.js";
import { startShopSync, stopShopSync } from "../../src/sync/engine.js";
import { pullOnce } from "../../src/sync/pull.js";
import { readSyncState } from "../../src/sync/push.js";
import { canReconnect, reconnectOwner, reconnectShop } from "../../src/sync/reconnect.js";
import { resendProgress, startResend } from "../../src/sync/resend.js";
import { chooseSeller } from "../../src/sync/sellingAs.js";
import { isSharedPhone, sellerListOf } from "../../src/sync/sellerList.js";
import { addPhoneSeller, setPhoneShared, setSellerPin } from "../../src/sync/sharedPhone.js";
import { afterSignIn } from "../../src/sync/signInFlow.js";
import { EVENT_TABLES, THING_TABLES } from "../../src/sync/syncedTables.js";
import { canonicalJson, eventToWire } from "../../src/sync/wire.js";

const COUNTRY = "GH";
const SALE_TYPES = new Set(["sale", "installment_sale"]);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);

// --- Errors leave the worker as status, code and kind only (never a body that could echo a PIN) ---

function failure(error) {
  if (error instanceof ApiError) return { status: error.status, code: error.code, kind: authErrorKind(error) };
  return { status: 0, code: "", kind: authErrorKind(error), message: String(error?.message ?? error).slice(0, 200) };
}

async function attempt(work) {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, ...failure(error) };
  }
}

// --- Sync ---

const shopId = () => getShopState().shopId;
const engine = () => startShopSync(shopId());

async function syncUntilDone({ reason = "manual", rounds = 40 } = {}) {
  let last = null;
  for (let round = 0; round < rounds; round += 1) {
    last = await engine().run(reason);
    await engine().idle();
    const waiting = await db.outbox.count();
    if (!last?.error && waiting === 0) break;
    if (last?.skipped || (last?.error && (last.error.status === 401 || last.error.status === 403))) break;
    await pause(250);
  }
  return {
    waiting: await db.outbox.count(),
    rejected: await rejectedList(),
    lastError: last?.error ? failure(last.error) : null,
    skipped: last?.skipped ?? null
  };
}

async function rejectedList() {
  return (await db.syncRejected.toArray()).map(({ recordId, table, reason }) => ({ recordId, table, reason }));
}

async function waitForResend({ timeoutMs = 180_000 } = {}) {
  const until = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < until) {
    last = await engine().run("resend");
    await engine().idle();
    const progress = await resendProgress(db);
    if (progress.remaining === 0 && (await db.outbox.count()) === 0) break;
    if (last?.error && (last.error.status === 401 || last.error.status === 403)) break;
    await pause(300);
  }
  return {
    progress: await resendProgress(db),
    waiting: await db.outbox.count(),
    rejected: await rejectedList(),
    lastError: last?.error ? failure(last.error) : null
  };
}

// --- Summaries of a record set (the server's pull or the phone's own records) ---

function eventShape(e) {
  return {
    id: e.id, shopId: e.shopId, deviceId: e.deviceId, actorId: e.actorId, soldBy: e.soldBy ?? null, type: e.type,
    v: e.v, createdAt: e.createdAt, reversalOf: e.reversalOf ?? null, payload: e.payload ?? {}
  };
}

function costFields(value, path = "", found = new Set()) {
  if (typeof value === "string" && value.startsWith("[") && /cost/i.test(value)) {
    try {
      costFields(JSON.parse(value), path, found);
    } catch {
      // Not JSON: no field names inside.
    }
    return found;
  }
  if (!value || typeof value !== "object") return found;
  for (const [key, inner] of Object.entries(value)) {
    if (/cost/i.test(key) && inner !== null && inner !== undefined) found.add(key);
    costFields(inner, key, found);
  }
  return found;
}

// One short hash per field, so a mismatch can name the fields that differ (never their values).
function fieldHashes(shape, inner) {
  const fields = {};
  for (const [key, value] of Object.entries(shape)) {
    if (key === inner) for (const [field, nested] of Object.entries(value ?? {})) fields[`${inner}.${field}`] = hash(nested ?? null);
    else fields[key] = hash(value ?? null);
  }
  return fields;
}

function summarize(events, things) {
  const records = {};
  const duplicates = [];
  const counts = {};
  const totals = { salesPesewas: 0, paidAtSalePesewas: 0, signedPesewas: 0 };
  const leaks = new Set();
  const bump = (key) => { counts[key] = (counts[key] ?? 0) + 1; };
  for (const raw of events) {
    const e = eventShape(raw);
    if (records[e.id]) duplicates.push(e.id);
    const payloadType = e.type === "transaction" ? e.payload.type : null;
    records[e.id] = { hash: hash(e), fields: fieldHashes(e, "payload"), kind: "event", type: e.type, payloadType, actorId: e.actorId, soldBy: e.soldBy, seq: raw.seq ?? null };
    bump(payloadType ? `transaction:${payloadType}` : e.type);
    if (SALE_TYPES.has(payloadType)) {
      totals.salesPesewas += e.payload.total_amount ?? 0;
      totals.paidAtSalePesewas += (e.payload.cashReceivedPesewas ?? 0) + (e.payload.momoReceivedPesewas ?? 0);
    }
    if (Number.isSafeInteger(e.payload.signedAmountPesewas)) totals.signedPesewas += e.payload.signedAmountPesewas;
    for (const field of costFields(e.payload)) leaks.add(`${e.type}.${field}`);
  }
  for (const t of things) {
    if (records[t.id]) duplicates.push(t.id);
    const shape = { id: t.id, kind: t.kind, data: t.data ?? {}, deletedAt: t.deletedAt ?? null };
    records[t.id] = { hash: hash(shape), fields: fieldHashes(shape, "data"), kind: "thing", type: t.kind, updatedAt: t.updatedAt ?? null, seq: t.seq ?? null };
    bump(`thing:${t.kind}`);
    for (const field of costFields(t.data)) leaks.add(`${t.kind}.${field}`);
  }
  return { records, duplicates, counts, totals, costFields: [...leaks].sort() };
}

// The whole server set for a shop as this phone's account may see it: a raw pull from 0 with the
// app's transport (nothing is written to the phone; PHONE_B passes the shop id, it has no shop).
async function serverSet({ id = shopId() } = {}) {
  const events = [];
  const things = [];
  let since = 0;
  let latestSeq = null;
  let serverEpoch = null;
  for (let page = 0; page < 200; page += 1) {
    const reply = await syncTransport.fetchPage({ shopId: id, since, limit: 500 });
    events.push(...(reply.events ?? []));
    things.push(...(reply.things ?? []));
    latestSeq = reply.latestSeq ?? latestSeq;
    serverEpoch = reply.serverEpoch ?? serverEpoch;
    if (!reply.hasMore || reply.cursor === since) break;
    since = reply.cursor;
  }
  return { ...summarize(events, things), latestSeq, serverEpoch };
}

// This phone's own records in wire form. Things are listed by id only (their wire form is a change).
async function localSet() {
  const events = [];
  for (const table of Object.keys(EVENT_TABLES)) {
    for (const record of await db[table].toArray()) events.push(eventToWire(table, record));
  }
  const summary = summarize(events, []);
  const thingIds = {};
  for (const table of Object.keys(THING_TABLES)) {
    for (const record of await db[table].toArray()) thingIds[record.id] = table;
  }
  const products = await db.products.toArray();
  const state = await readSyncState(db);
  return {
    ...summary,
    thingIds,
    productCosts: products.filter((p) => p.cost_price_pesewas !== undefined && p.cost_price_pesewas !== null).length,
    waiting: await db.outbox.count(),
    rejected: await rejectedList(),
    cursor: state.cursor ?? 0,
    serverEpoch: state.serverEpoch ?? null,
    resend: await resendProgress(db)
  };
}

// --- Seeding (the app's own write paths) ---

const PRODUCTS = [
  ["E2E Milo 400g", 4500, 3800], ["E2E Sugar 1kg", 1800, 1400], ["E2E Rice 5kg", 9500, 8200],
  ["E2E Oil 1L", 3200, 2600], ["E2E Soap bar", 700, 450], ["E2E Sardines", 1500, 1100]
];

function itemLine(product, quantity = 1) {
  return { productId: product.id, name: product.name, quantityMilli: quantity * 1000, unit: "piece", unitPricePesewas: product.defaultPricePesewas };
}

async function seedOwner({ cashSales = 39, priceUpdates = 20 } = {}) {
  const products = [];
  for (const [name, pricePesewas, costPricePesewas] of PRODUCTS) {
    products.push(await createProduct({ name, pricePesewas, costPricePesewas, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000 } }));
  }
  await recordStockArrived({ lines: [{ productId: products[0].id, quantityMilli: 24_000, unitCostPesewas: 3800 }] });
  await recordStockArrived({ lines: [{ productId: products[1].id, quantityMilli: 50_000, unitCostPesewas: 1450 }] });
  const start = Date.now() - cashSales * 60_000;
  for (let i = 0; i < cashSales; i += 1) {
    const product = products[i % products.length];
    const withItems = i % 3 === 0;
    const amountPesewas = withItems ? product.defaultPricePesewas * (1 + (i % 2)) : 500 + i * 125;
    const method = i % 4;
    await recordCashSale({
      amountPesewas,
      cashReceivedPesewas: method === 1 ? 0 : method === 2 ? amountPesewas - 300 : amountPesewas,
      momoReceivedPesewas: method === 1 ? amountPesewas : method === 2 ? 300 : 0,
      saleItems: withItems ? [itemLine(product, 1 + (i % 2))] : [],
      attemptId: createId(),
      now: start + i * 60_000
    });
  }
  const due = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const credit = await recordCreditSale({
    amountPesewas: 9500, name: "E2E Credit Customer", phone: "", dueDate: due, initialPaymentPesewas: 1500,
    paymentMethod: "cash", note: "Rice on credit", saleItems: [itemLine(products[2])], attemptId: createId()
  });
  await recordDebtCollection({ debtId: credit.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 3000 }], attemptId: createId() });
  await recordExpense({ amountPesewas: 2000, paidAmountPesewas: 2000, category: "transport", note: "E2E trotro", paidWith: "cash" });
  await recordExpense({ amountPesewas: 15_000, paidAmountPesewas: 15_000, category: "rent", note: "E2E stall rent", paidWith: "momo" });
  // Many small edits, each synced on its own: the old server's sequence then runs well past the number
  // of distinct records, so a restored server's new records get sequence numbers below the old cursor.
  for (let i = 0; i < priceUpdates; i += 1) {
    await updateThing(db.products, products[4].id, { defaultPricePesewas: 700 + (i + 1) * 10 });
    await syncUntilDone();
  }
  return { products: products.length, debtId: credit.debtId };
}

async function seedSales({ count, startAt = Date.now() - count * 30_000 }) {
  const ids = [];
  for (let i = 0; i < count; i += 1) {
    const amountPesewas = 300 + i * 50;
    const momo = i % 3 === 0;
    const sale = await recordCashSale({
      amountPesewas, cashReceivedPesewas: momo ? 0 : amountPesewas, momoReceivedPesewas: momo ? amountPesewas : 0,
      attemptId: createId(), now: startAt + i * 30_000
    });
    ids.push(sale?.id ?? sale?.transaction?.id ?? null);
  }
  return { count, ids: ids.filter(Boolean) };
}

// --- Commands ---

const commands = {
  async device() {
    return { deviceId: (await getDevice()).deviceId, shopId: shopId() ?? null, auth: { state: getAuthState().state, userId: getAuthState().userId, role: getAuthState().role } };
  },

  async createLocalShop({ shopName }) {
    const shop = await createShop(shopName, { country: COUNTRY });
    await openShop(shop.id);
    return { shopId: shop.id, userId: (await getMeta()).localOwnerActorId };
  },

  async registerOwner({ name, phone, pin }) {
    const id = shopId();
    const { localOwnerActorId: userId } = await getMeta();
    const shopName = (await db.shop.get(id))?.name ?? "";
    await registerShop({ name, userId, shopId: id, shopName, phone, pin, country: COUNTRY });
    return { shopId: id, userId, sync: await syncUntilDone({ reason: "signIn" }) };
  },

  // staff-create; with keepUserId the request also names the old user id (the contract has no such
  // field: the reply's userId shows whether the server used it).
  async addStaff({ name, phone, tempPin, keepUserId = null }) {
    const body = { name, phone: toInternationalPhone(phone, COUNTRY), tempPin, ...(keepUserId && { userId: keepUserId }) };
    const reply = await authorizedRequest(`/shops/${encodeURIComponent(shopId())}/staff`, { body });
    return { userId: reply?.userId ?? null };
  },

  async shareWithSeller({ deviceId, userId, sellerPin }) {
    await setPhoneShared(shopId(), deviceId, true);
    await addPhoneSeller(shopId(), deviceId, userId);
    await setSellerPin(shopId(), deviceId, userId, sellerPin);
    return { shared: true };
  },

  // Sign in with the temp PIN (pin_change_required), choose the own PIN, then what the app does after
  // a sign-in (join and open the shop, or sync the open one).
  async salespersonSignIn({ phone, tempPin, newPin }) {
    const first = await attempt(() => login({ phone, pin: tempPin, country: COUNTRY }));
    const reply = await changePin({ phone, pin: tempPin, newPin, country: COUNTRY });
    const after = await afterSignIn(reply);
    if (after.sync) await after.sync;
    const sync = await syncUntilDone({ reason: "signIn" });
    return { tempPinAnswer: first.ok ? { ok: true } : { status: first.status, code: first.code }, userId: reply.userId, shopId: shopId(), joined: after.joined, sync };
  },

  // The shared phone's list is read at every sync; then the signed-in salesperson is chosen as seller.
  async chooseSelfAsSeller() {
    await syncUntilDone();
    const { userId, name } = getAuthState();
    const list = sellerListOf(shopId());
    const onList = Boolean(list.sellers?.some((seller) => seller.userId === userId));
    if (isSharedPhone(shopId()) && onList) chooseSeller({ userId, name }, shopId());
    return { shared: isSharedPhone(shopId()), onList };
  },

  seedOwner,
  seedSales,
  syncUntilDone,
  serverSet,
  localSet,

  stopSync() {
    stopShopSync();
    return { stopped: true };
  },

  // Step 5: one pull with the phone's saved cursor and epoch, as the engine would run it.
  async pullWithOldCursor() {
    const before = await readSyncState(db);
    const local = await db.transactions.count();
    const result = await attempt(async () => {
      const pulled = await pullOnce(shopId(), { fetchPage: syncTransport.fetchPage, database: db });
      if (pulled.error) throw pulled.error;
      return { pulled: pulled.pulled ?? null };
    });
    const after = await readSyncState(db);
    return {
      result, cursorBefore: before.cursor ?? 0, epochBefore: before.serverEpoch ?? null, cursorAfter: after.cursor ?? 0,
      epochAfter: after.serverEpoch ?? null, pullPending: after.pullPending ?? false, transactionsBefore: local,
      transactionsAfter: await db.transactions.count(), waiting: await db.outbox.count()
    };
  },

  async trySignIn({ phone, pin }) {
    return attempt(async () => {
      await login({ phone, pin, country: COUNTRY });
      return { signedIn: true };
    });
  },

  async canReconnectWith({ typedPhone }) {
    const rememberedOwner = await reconnectOwner();
    return { canReconnect: canReconnect({ typedPhone, rememberedOwner }), rememberedOwner: Boolean(rememberedOwner) };
  },

  async reconnect({ name, pin }) {
    const reply = await attempt(async () => {
      const answer = await reconnectShop({ name, pin });
      return { userId: answer?.userId ?? null };
    });
    return { reply, after: await waitForResend() };
  },

  async resendAgain() {
    const started = await startResend(db);
    return { started, after: await waitForResend() };
  },

  async signInOnly({ phone, pin }) {
    const reply = await login({ phone, pin, country: COUNTRY });
    return { userId: reply.userId, shopIds: reply.shopIds };
  },

  // Step 11: one of this phone's own sales sent as a restore push with this phone's token.
  async restorePushAsMe() {
    const sale = (await db.transactions.toArray()).find((t) => t.type === "sale");
    const { deviceId } = await getDevice();
    return attempt(() => authorizedRequest("/sync/push", {
      body: { deviceId, batchId: createId(), shopId: shopId(), restore: true, events: sale ? [eventToWire("transactions", sale)] : [], things: [] }
    }));
  },

  async idsPresent({ ids }) {
    const present = {};
    for (const id of ids) {
      let where = null;
      for (const table of [...Object.keys(EVENT_TABLES), ...Object.keys(THING_TABLES)]) {
        if (await db[table].get(id)) {
          where = table;
          break;
        }
      }
      present[id] = where;
    }
    return present;
  },

  async eventsById({ ids }) {
    const found = {};
    for (const id of ids) {
      const row = await db.transactions.get(id);
      found[id] = row ? { actorId: row.actorId, soldBy: row.soldBy ?? null } : null;
    }
    return found;
  }
};

await setApiUrl(workerData.apiUrl);
parentPort.on("message", async ({ id, cmd, args }) => {
  try {
    const value = await commands[cmd](args ?? {});
    parentPort.postMessage({ id, ok: true, value });
  } catch (error) {
    parentPort.postMessage({ id, ok: false, error: failure(error) });
  }
});
parentPort.postMessage({ ready: true });
