// Sync end-to-end, the hard cases: the real local backend against the situations most likely to
// break sync. Not part of the test suite (docs: scripts/sync-e2e.mjs is the plain run).
//
//   1. Start the backend on http://localhost:8080 (its own repo; a fresh database is best).
//   2. node scripts/sync-e2e-chaos.mjs      (or: node scripts/sync-e2e-chaos.mjs http://host:port)
//
// One shop, registered through src/sync/auth.js on device A (the owner's phone). Other devices sign
// in by raw HTTP with their own device id: C (a second owner device), and per scenario a phone with a
// wrong clock, a salesperson's till and a device that joins the shop. Each scenario prints PASS or
// FAIL per check; a scenario that throws is one FAIL and the next one still runs. Exit code 0 only
// when every check passed.
import "fake-indexeddb/auto";
import { appDb, getDevice } from "../src/db/appDb.js";
import { getMeta } from "../src/db/meta.js";
import { createShopDatabase } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { putThing } from "../src/db/envelope.js";
import { createProduct, removeProduct, restoreProduct, updateProduct } from "../src/db/products.js";
import { recordReminderSent } from "../src/db/reminders.js";
import { recordCashSale } from "../src/db/sales.js";
import { updateShopFields } from "../src/db/shops.js";
import { signCreditEvent } from "../src/db/signatures.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { recordExpense, recordSupplierPayment } from "../src/db/suppliers.js";
import { getSupplierBalances } from "../src/utils/suppliers.js";
import { createId } from "../src/lib/ids.js";
import { toInternationalPhone } from "../src/lib/phoneNumber.js";
import { addStaff, getAuthState, registerShop, resetAuthMemory, setApiUrl, setAuthFetch, syncTransport } from "../src/sync/auth.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { joinShop } from "../src/sync/join.js";
import { pushOnce } from "../src/sync/push.js";
import { deriveSyncStatus, readSyncCounts } from "../src/sync/status.js";
import { BASE, COUNTRY, balances, check, costKeysIn, counts, finish, http, makeDevice, on, phone, rawTransport, serverUp, signIn, sync } from "./sync-e2e-lib.mjs";

const OWNER_PIN = "482916";
const STAFF_TEMP_PIN = "735102";
const STAFF_PIN = "619274";

// Field clocks are Date.now(): a short wait makes "later" really later.
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (value) => JSON.stringify(value);

// Every device pushes and pulls, twice, so each one has what the others pushed.
async function settle(ctx, devices) {
  for (let round = 0; round < 2; round += 1) {
    for (const device of devices) await sync(device, ctx.shopId, device.transport, { quiet: true });
  }
}

// Another owner device: its own database, device id and session.
async function ownerDevice(ctx, label) {
  const device = await makeDevice(label, ctx.shopId);
  const session = await signIn({ phone: ctx.ownerAuthPhone, pin: OWNER_PIN, deviceId: device.deviceId, deviceName: `E2E ${label}` });
  device.session = session;
  device.transport = rawTransport(session);
  return device;
}

async function setup() {
  await setApiUrl(BASE);
  const shopId = createId();
  const ownerPhone = phone();
  const staffPhone = phone();
  const { deviceId } = await getDevice();
  const a = await makeDevice("A-owner", shopId, deviceId);
  await putThing(a.database.shop, { id: shopId, shopId, name: "E2E Chaos Provisions", country: COUNTRY, currency: "GHS", currencyExponent: 2, createdAt: Date.now(), v: 1, deletedAt: null });
  await registerShop({ name: "Ama Owner", userId: (await getMeta(a.database)).localOwnerActorId, shopId, shopName: "E2E Chaos Provisions", phone: ownerPhone, pin: OWNER_PIN, country: COUNTRY, deviceName: "E2E owner phone" });
  await addStaff(shopId, { name: "Kofi Sales", phone: staffPhone, tempPin: STAFF_TEMP_PIN, country: COUNTRY });
  a.transport = syncTransport;
  const ctx = {
    shopId,
    a,
    ownerAuthPhone: toInternationalPhone(ownerPhone, COUNTRY),
    staffAuthPhone: toInternationalPhone(staffPhone, COUNTRY),
    devices: [a]
  };
  ctx.c = await ownerDevice(ctx, "C-tablet");
  ctx.devices.push(ctx.c);
  await settle(ctx, [ctx.a, ctx.c]);
  return ctx;
}

// 1. Both owner devices edit a product's price offline: the later edit wins on both, and the name
// changed on the other device (a different field) is kept.
async function sameFieldTwoDevicesOffline(ctx) {
  const { a, c } = ctx;
  const sugar = await on(a, () => createProduct({ name: "Sugar", price: "10", cost: "8" }));
  await settle(ctx, [a, c]);
  await on(a, () => updateProduct(sugar.id, { name: "Sugar 1kg", price: "11" }));
  await tick();
  await on(c, () => updateProduct(sugar.id, { name: "Sugar", price: "12" }));
  // The later edit is pushed first, the older one arrives after it.
  await sync(c, ctx.shopId, c.transport, { quiet: true });
  await settle(ctx, [a, c]);
  const [onA, onC] = [await a.database.products.get(sugar.id), await c.database.products.get(sugar.id)];
  check("1 the later price wins on both devices", onA?.defaultPricePesewas === 1200 && onC?.defaultPricePesewas === 1200, `A=${onA?.defaultPricePesewas} C=${onC?.defaultPricePesewas}`);
  check("1 the name changed on the other device is kept", onA?.name === "Sugar 1kg" && onC?.name === "Sugar 1kg", `A=${onA?.name} C=${onC?.name}`);
  check("1 the cost nobody changed stays", onA?.cost_price_pesewas === 800 && onC?.cost_price_pesewas === 800);
}

// 2. The same push request sent again (as a phone whose reply got lost would): exactly the same body,
// and the same records under a new batchId. Nothing is counted twice anywhere.
async function repeatedBatch(ctx) {
  const { a, c } = ctx;
  const sent = [];
  const recording = { send: (body) => { sent.push(structuredClone(body)); return c.transport.send(body); }, fetchPage: c.transport.fetchPage };
  const debtId = await on(c, async () => {
    const { debtId: id } = await recordCreditSale({ name: "Esi", phone: phone(), amountPesewas: 4000 });
    await recordDebtCollection({ debtId: id, parts: [{ paymentMethod: "cash", amountPesewas: 1500 }] });
    await recordCashSale({ amountPesewas: 700 });
    return id;
  });
  await sync(c, ctx.shopId, recording, { quiet: true });
  await settle(ctx, [a, c]);
  const before = { a: [await balances(a), await counts(a)], c: [await balances(c), await counts(c)] };
  check("2 the batch went once", sent.length > 0 && (await a.database.debts.get(debtId))?.amountPesewas === 2500, `batches=${sent.length}`);
  const replies = [];
  for (const body of sent) replies.push(await c.transport.send(body));
  for (const body of sent) replies.push(await c.transport.send({ ...body, batchId: createId() }));
  const rejected = replies.flatMap((reply) => reply.rejected ?? []);
  check("2 the replays are accepted, nothing rejected", rejected.length === 0, text(rejected.slice(0, 3)));
  await settle(ctx, [a, c]);
  const after = { a: [await balances(a), await counts(a)], c: [await balances(c), await counts(c)] };
  check("2 balances on A did not change", text(after.a[0]) === text(before.a[0]));
  check("2 counts on A did not change", text(after.a[1]) === text(before.a[1]), text(after.a[1]));
  check("2 balances and counts on C did not change", text(after.c) === text(before.c));
  check("2 Esi still owes 25 on both", (await a.database.debts.get(debtId))?.amountPesewas === 2500 && (await c.database.debts.get(debtId))?.amountPesewas === 2500);
}

const DAY_MS = 86_400_000;

// The phone's clock for the length of `work`: every Date.now() the app makes reads `clock(real)`.
async function withClock(clock, work) {
  const real = Date.now;
  Date.now = () => clock(real());
  try {
    return await work();
  } finally {
    Date.now = real;
  }
}

// 3. A phone whose clock is 7 days ahead, and one set before 2020, each make a sale next to a normal
// one. The server refuses the two (future_time, invalid); they land in syncRejected, the status
// shows them, the outbox is not stuck, and the normal sale reaches the owner.
async function wrongClock(ctx) {
  const { a } = ctx;
  const d = await ownerDevice(ctx, "D-clock");
  ctx.devices.push(d);
  await sync(d, ctx.shopId, d.transport, { quiet: true });
  const ids = await on(d, async () => ({
    normal: (await recordCashSale({ amountPesewas: 500 })).id,
    ahead: (await withClock((now) => now + 7 * DAY_MS, () => recordCashSale({ amountPesewas: 600 }))).id,
    before2020: (await withClock(() => Date.UTC(2019, 5, 1), () => recordCashSale({ amountPesewas: 650 }))).id
  }));
  await sync(d, ctx.shopId, d.transport, { quiet: true });
  const rejected = await d.database.syncRejected.toArray();
  const reasonOf = (id) => rejected.find((row) => row.recordId === id)?.reason ?? "";
  check("3 the sale 7 days ahead is rejected as future_time", reasonOf(ids.ahead) === "future_time", `reason=${reasonOf(ids.ahead) || "none"}`);
  check("3 the sale before 2020 is rejected as invalid", reasonOf(ids.before2020) === "invalid", `reason=${reasonOf(ids.before2020) || "none"}`);
  check("3 the normal sale is not rejected", !reasonOf(ids.normal));
  const counts3 = await readSyncCounts(d.database);
  const status = deriveSyncStatus({ auth: { state: "signedIn" }, counts: counts3 });
  check("3 the status shows 2 rejected and nothing stuck pending", status.rejected === 2 && status.pending === 0, `pending=${status.pending} rejected=${status.rejected}`);
  check("3 the phone keeps all three sales", Boolean(await d.database.transactions.get(ids.ahead)) && Boolean(await d.database.transactions.get(ids.before2020)) && Boolean(await d.database.transactions.get(ids.normal)));
  await sync(a, ctx.shopId, a.transport, { quiet: true });
  check("3 the owner's phone has the normal sale", Boolean(await a.database.transactions.get(ids.normal)));
  check("3 the owner's phone has neither refused sale", !(await a.database.transactions.get(ids.ahead)) && !(await a.database.transactions.get(ids.before2020)));
}

// 4. The connection breaks during a push after the server stored part of it: first only half of the
// batch reaches the server and the phone gets no reply; then the whole batch reaches it and the
// reply is lost again; the third try goes through. No duplicates, nothing lost.
async function brokenPush(ctx) {
  const { a, c } = ctx;
  const made = await on(c, async () => {
    const sales = [];
    for (const amount of [110, 220, 330, 440, 550, 660]) sales.push((await recordCashSale({ amountPesewas: amount })).id);
    const { debtId } = await recordCreditSale({ name: "Yaw", phone: phone(), amountPesewas: 3000 });
    await recordDebtCollection({ debtId, parts: [{ paymentMethod: "momo", amountPesewas: 1000 }] });
    return { sales, debtId };
  });
  const half = (list) => list.slice(0, Math.ceil(list.length / 2));
  let calls = 0;
  const breaking = {
    actorId: c.transport.actorId,
    fetchPage: c.transport.fetchPage,
    async send(body) {
      calls += 1;
      if (calls === 1) {
        await c.transport.send({ ...body, events: half(body.events), things: half(body.things) });
        throw new Error("connection reset (after half the batch)");
      }
      if (calls === 2) {
        await c.transport.send(body);
        throw new Error("connection reset (reply lost)");
      }
      return c.transport.send(body);
    }
  };
  const outboxBefore = await c.database.outbox.count();
  const first = await pushOnce(ctx.shopId, { send: breaking.send, actorId: c.transport.actorId, database: c.database });
  const second = await pushOnce(ctx.shopId, { send: breaking.send, actorId: c.transport.actorId, database: c.database });
  check("4 both broken pushes keep every row in the outbox", Boolean(first.error) && Boolean(second.error) && (await c.database.outbox.count()) === outboxBefore, `outbox=${await c.database.outbox.count()} of ${outboxBefore}`);
  await sync(c, ctx.shopId, breaking, { quiet: true });
  check("4 the retry empties the outbox", (await c.database.outbox.count()) === 0);
  await settle(ctx, [a, c]);
  const salesOnA = await a.database.transactions.where("id").anyOf(made.sales).toArray();
  check("4 each sale is on A once", salesOnA.length === made.sales.length && salesOnA.reduce((sum, sale) => sum + sale.amountPesewas, 0) === 2310, `found ${salesOnA.length}`);
  check("4 Yaw owes 20 on both", (await a.database.debts.get(made.debtId))?.amountPesewas === 2000 && (await c.database.debts.get(made.debtId))?.amountPesewas === 2000);
  check("4 counts match on A and C", text(await counts(a)) === text(await counts(c)), text(await counts(a)));
  check("4 balances match on A and C", text(await balances(a)) === text(await balances(c)));
  check("4 nothing was rejected on C", (await c.database.syncRejected.count()) === 0);
}

// 5. A new device signs in as the owner and joins the shop (src/sync/join.js): it ends with the same
// balances, on-hand quantities and record counts as the owner's phone.
async function joinTheShop(ctx) {
  const { a, c } = ctx;
  await settle(ctx, [a, c]);
  const joinDeviceId = createId();
  const session = await signIn({ phone: ctx.ownerAuthPhone, pin: OWNER_PIN, deviceId: joinDeviceId, deviceName: "E2E new phone" });
  check("5 the new device's session lists the shop", session.shopIds?.includes(ctx.shopId), `role=${session.role}`);
  const row = await joinShop(ctx.shopId, { fetchPage: rawTransport(session).fetchPage, open: false });
  check("5 joinShop adds the shop with its name", row?.id === ctx.shopId && row.name === "E2E Chaos Provisions", `name=${row?.name}`);
  // joinShop closes the database it filled; open it again to compare.
  const database = createShopDatabase(ctx.shopId);
  await database.open();
  const joined = { label: "J-join", database };
  ctx.devices.push(joined);
  const [balanceA, balanceJ] = [await balances(a), await balances(joined)];
  check("5 debt balances match", text(balanceJ.debts) === text(balanceA.debts));
  check("5 customer balances match", text(balanceJ.customers) === text(balanceA.customers));
  check("5 on-hand matches", text(balanceJ.onHand) === text(balanceA.onHand));
  check("5 record counts match", text(await counts(joined)) === text(await counts(a)), `A=${text(await counts(a))} J=${text(await counts(joined))}`);
  check("5 nothing was rejected while joining", (await database.syncRejected.count()) === 0);
}

// 6. C edits a product, then A removes it (both offline); the tombstone reaches the server first and
// the older edit after it. The tombstone wins on both; the edited price (another field) is kept.
// Then C restores it (deletedAt null, newer), and the restore wins over the tombstone on both.
async function deleteAndRestore(ctx) {
  const { a, c } = ctx;
  const milo = await on(a, () => createProduct({ name: "Milo", price: "14" }));
  await settle(ctx, [a, c]);
  await on(c, () => updateProduct(milo.id, { name: "Milo", price: "15" }));
  await tick();
  await on(a, () => removeProduct(milo.id));
  await sync(a, ctx.shopId, a.transport, { quiet: true });
  await settle(ctx, [c, a]);
  let [onA, onC] = [await a.database.products.get(milo.id), await c.database.products.get(milo.id)];
  check("6 the tombstone beats the older edit on both", Number.isFinite(onA?.deletedAt) && onA.deletedAt === onC?.deletedAt, `A=${onA?.deletedAt} C=${onC?.deletedAt}`);
  check("6 the older edit's price is still merged", onA?.defaultPricePesewas === 1500 && onC?.defaultPricePesewas === 1500, `A=${onA?.defaultPricePesewas} C=${onC?.defaultPricePesewas}`);
  await tick();
  await on(c, () => restoreProduct(milo.id));
  await settle(ctx, [c, a]);
  [onA, onC] = [await a.database.products.get(milo.id), await c.database.products.get(milo.id)];
  check("6 the newer restore beats the tombstone on both", onA?.deletedAt === null && onC?.deletedAt === null, `A=${onA?.deletedAt} C=${onC?.deletedAt}`);
}

const STROKES = [[[100, 200], [180, 260], [260, 210], [340, 280]]];
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// 7. The records no earlier run filled: a signature (attach once; a second signature for the same
// credit from the other device is a visible conflict), a reminder, a supplier with a payment, and a
// debt with an instalment plan paid in parts from both devices.
async function recordsThatWereEmpty(ctx) {
  const { a, c } = ctx;
  // A credit big enough to need a signature, and an instalment plan of 3 × 20.
  const credit = await on(a, () => recordCreditSale({ name: "Akosua", phone: phone(), amountPesewas: 6000 }));
  const plan = await on(a, () => recordCreditSale({
    name: "Abena",
    phone: phone(),
    amountPesewas: 6000,
    installmentPlan: { isInstallmentPlan: true, installmentAmount: 2000, frequency: "weekly", nextDueDate: isoDate(Date.now() + 7 * DAY_MS), installmentsRemaining: 3 }
  }));
  await settle(ctx, [a, c]);

  // Signature: both devices sign the same credit offline.
  await on(a, () => signCreditEvent({ transactionId: credit.transactionId, strokes: STROKES }));
  await tick();
  await on(c, () => signCreditEvent({ transactionId: credit.transactionId, strokes: STROKES }));
  // Reminder (A), supplier with a payment (C), the plan paid in parts on both.
  const reminder = await on(a, () => recordReminderSent({ customerId: plan.customerId, customerName: "Abena" }));
  const supplier = await on(c, async () => {
    const expense = await recordExpense({ amountPesewas: 5000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Mensah Wholesale", phone: phone() } });
    await recordSupplierPayment({ supplierId: expense.supplierId, amountPesewas: 2000, paidWith: "cash" });
    return expense.supplierId;
  });
  await on(a, () => recordDebtCollection({ debtId: plan.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }] }));
  await on(c, () => recordDebtCollection({ debtId: plan.debtId, parts: [{ paymentMethod: "momo", amountPesewas: 1000 }] }));
  await settle(ctx, [a, c]);

  const signed = async (device) => device.database.signatures.where("[targetType+targetId]").equals(["transaction", credit.transactionId]).count();
  const conflicts = async (device) => (await device.database.syncRejected.toArray()).filter((row) => row.table === "signatures").map((row) => row.reason);
  const [signedA, signedC] = [await signed(a), await signed(c)];
  const [conflictA, conflictC] = [await conflicts(a), await conflicts(c)];
  check("7 each device holds one signature for the credit", signedA === 1 && signedC === 1, `A=${signedA} C=${signedC}`);
  check("7 the second signature is a visible conflict", conflictA.length + conflictC.length > 0, `A=${conflictA.join(",") || "none"} C=${conflictC.join(",") || "none"}`);

  check("7 the reminder reached C", Boolean(await c.database.reminders.get(reminder.id)));

  const supplierBalance = async (device) => getSupplierBalances(await device.database.transactions.toArray(), await device.database.suppliers.toArray()).find((row) => row.id === supplier)?.balancePesewas;
  const [owedA, owedC] = [await supplierBalance(a), await supplierBalance(c)];
  check("7 the supplier reached A", Boolean(await a.database.suppliers.get(supplier)));
  check("7 the supplier balance is 30 on both", owedA === 3000 && owedC === 3000, `A=${owedA} C=${owedC}`);

  const planOf = async (device) => {
    const debt = await device.database.debts.get(plan.debtId);
    return { amountPesewas: debt?.amountPesewas, isInstallmentPlan: debt?.isInstallmentPlan, installmentsRemaining: debt?.installmentsRemaining, totalInstallments: debt?.totalInstallments, installmentPaymentCarryPesewas: debt?.installmentPaymentCarryPesewas, nextDueDate: debt?.nextDueDate };
  };
  const [planA, planC] = [await planOf(a), await planOf(c)];
  check("7 Abena owes 30 on both", planA.amountPesewas === 3000 && planC.amountPesewas === 3000, `A=${planA.amountPesewas} C=${planC.amountPesewas}`);
  check("7 isInstallmentPlan is equal on both", planA.isInstallmentPlan === planC.isInstallmentPlan && planA.isInstallmentPlan === true, `A=${planA.isInstallmentPlan} C=${planC.isInstallmentPlan}`);
  check("7 plan progress is equal on both", text(planA) === text(planC), `A=${text(planA)} C=${text(planC)}`);
}

// 8. A salesperson's till syncs: no cost and no payout field ever reaches it; its own sale reaches
// the owner, whose profit for that line (no cost on it) should be marked estimated.
async function salesperson(ctx) {
  const { a, c } = ctx;
  await updateShopFields({ paystackPayoutNumber: "0241234567", paystackPayoutNetwork: "MTN" }, { database: a.database });
  const bread = await on(a, async () => {
    const product = await createProduct({ name: "Bread", price: "12", cost: "9" });
    await setTrackStock(product.id, true);
    await recordStockIn({ productId: product.id, quantityMilli: 5000, unitCostPesewas: 900 });
    return product;
  });
  await settle(ctx, [a, c]);

  const s = await makeDevice("S-till", ctx.shopId);
  ctx.devices.push(s);
  const session = await signIn({ phone: ctx.staffAuthPhone, pin: STAFF_TEMP_PIN, newPin: STAFF_PIN, deviceId: s.deviceId, deviceName: "E2E till" });
  check("8 the salesperson signs in", session?.role === "salesperson", `role=${session?.role}`);
  const leaks = [];
  s.transport = rawTransport(session, { onPage: (page) => leaks.push(...costKeysIn(page)) });
  await sync(s, ctx.shopId, s.transport, { quiet: true });
  check("8 no cost or payout field reached the till", leaks.length === 0, leaks.slice(0, 5).join(", "));
  const breadOnS = await s.database.products.get(bread.id);
  const shopOnS = await s.database.shop.get(ctx.shopId);
  check("8 the till has the bread without its cost", Boolean(breadOnS) && !("cost_price_pesewas" in breadOnS));
  check("8 the till's shop has no payout number or network", Boolean(shopOnS) && !("paystackPayoutNumber" in shopOnS) && !("paystackPayoutNetwork" in shopOnS));

  // The till's first pull already holds scenario 7's second signature as a conflict: only rows set
  // aside after the sale count against it.
  const rejectedBefore = await s.database.syncRejected.count();
  const sale = await on(s, () => recordCashSale({ amountPesewas: 1200, saleItems: [{ productId: bread.id, name: "Bread", quantityMilli: 1000, unit: "piece", unitPricePesewas: 1200, total_amount: 1200 }] }));
  await sync(s, ctx.shopId, s.transport, { quiet: true });
  const rejectedAfter = (await s.database.syncRejected.toArray()).slice(rejectedBefore);
  const pendingAfter = await s.database.outbox.count();
  check("8 the till's sale was accepted", rejectedAfter.length === 0 && pendingAfter === 0, `pending=${pendingAfter} rejected=${text(rejectedAfter.map(({ table, recordId, reason }) => ({ table, recordId, reason })))}`);
  await sync(a, ctx.shopId, a.transport, { quiet: true });
  const saleOnA = await a.database.transactions.get(sale.id);
  check("8 the till's sale reached the owner", Boolean(saleOnA));
  check("8 the owner's bread on hand counts the till's sale", (await a.database.products.get(bread.id))?.onHandMilli === 4000);
  const profit = getItemProfit(saleOnA ? [saleOnA] : []);
  check("8 the line's unknown cost is not counted as zero", profit.totalLines === 1 && profit.countedLines === 0, text(profit));
  // Known gap, not a failure: the client has no estimate (and no label) for a line without cost yet.
  console.log("SKIP  8 estimated profit label (known gap: no UI/estimate yet, see backlog)");
}

// 9. Device A runs the real sync engine (src/sync/engine.js) on src/sync/auth.js. The access token
// ends (the server's 15-minute lifetime cannot be shortened from here, so it is simulated twice: the
// token is cleared from memory, as after a reload; and the server is sent a token it refuses, 401):
// each time exactly one refresh happens and sync goes on. Then the owner revokes A from another
// device: A's sync ends with the status signedOut and its sale is still on the phone.
async function refreshAndRevoke(ctx) {
  const { a, c } = ctx;
  let refreshes = 0;
  let spoilNextPush = false;
  setAuthFetch((url, init = {}) => {
    if (String(url).endsWith("/v1/auth/refresh")) refreshes += 1;
    if (spoilNextPush && String(url).endsWith("/v1/sync/push")) {
      spoilNextPush = false;
      return fetch(url, { ...init, headers: { ...init.headers, authorization: "Bearer expired-token" } });
    }
    return fetch(url, init);
  });
  const engine = createSyncEngine({ shopId: ctx.shopId, database: a.database });
  try {
    // The token cleared from memory.
    resetAuthMemory();
    const first = await on(a, () => recordCashSale({ amountPesewas: 810 }));
    const run1 = await engine.run("manual");
    check("9 a cleared token: one refresh, sync goes on", run1.ok === true && refreshes === 1, `refreshes=${refreshes} error=${run1.error?.message ?? ""}`);
    // A token the server refuses.
    refreshes = 0;
    spoilNextPush = true;
    const second = await on(a, () => recordCashSale({ amountPesewas: 820 }));
    const run2 = await engine.run("manual");
    check("9 a refused token: one refresh, sync goes on", run2.ok === true && refreshes === 1, `refreshes=${refreshes} error=${run2.error?.message ?? ""}`);
    await sync(c, ctx.shopId, c.transport, { quiet: true });
    check("9 both sales reached C", Boolean(await c.database.transactions.get(first.id)) && Boolean(await c.database.transactions.get(second.id)));

    // The owner revokes A from another device.
    const revoker = await signIn({ phone: ctx.ownerAuthPhone, pin: OWNER_PIN, deviceId: createId(), deviceName: "E2E revoker" });
    const revoked = await http(`/devices/${encodeURIComponent(a.deviceId)}/revoke`, { token: revoker.accessToken });
    check("9 the revoke is accepted", revoked?.deviceBlocked === true, text(revoked));
    const third = await on(a, () => recordCashSale({ amountPesewas: 830 }));
    let run3 = await engine.run("manual");
    let path = "with the token in memory";
    if (getAuthState().state === "signedIn") {
      // The access token still worked: as when it ends, the next run refreshes.
      resetAuthMemory();
      run3 = await engine.run("manual");
      path = "at the next refresh";
    }
    const status = deriveSyncStatus({ auth: getAuthState(), counts: await readSyncCounts(a.database) });
    check("9 the revoked device ends with the status signedOut", getAuthState().state === "signedOut" && status.state === "signedOut", `${path}; auth=${getAuthState().state} status=${status.state}`);
    check("9 the engine waits for a sign-in", engine.getStatus().waitingFor === "signIn" && !run3.ok, `waitingFor=${engine.getStatus().waitingFor}`);
    check("9 the sale made before the end is still on the phone", Boolean(await a.database.transactions.get(third.id)));
  } finally {
    engine.stop();
    setAuthFetch((...args) => globalThis.fetch(...args));
  }
}

const SCENARIOS = [
  ["1 same field, two devices offline", sameFieldTwoDevicesOffline],
  ["2 repeated batch", repeatedBatch],
  ["3 clock a week ahead, clock before 2020", wrongClock],
  ["4 connection breaks mid-push", brokenPush],
  ["5 join a shop", joinTheShop],
  ["6 delete and restore", deleteAndRestore],
  ["7 records that were empty before", recordsThatWereEmpty],
  ["8 salesperson", salesperson],
  ["9 refresh and a revoked device", refreshAndRevoke]
];

async function main() {
  console.log(`Sync chaos end-to-end against ${BASE}`);
  if (!(await serverUp())) {
    console.error(`No backend answers at ${BASE}. Start it first (see the comment at the top of this file).`);
    process.exit(2);
  }
  const ctx = await setup();
  for (const [title, run] of SCENARIOS) {
    console.log(`\n--- ${title}`);
    try {
      await run(ctx);
    } catch (error) {
      check(`${title}: the scenario ran to the end`, false, String(error?.stack ?? error).split("\n").slice(0, 3).join(" | "));
    }
  }
  console.log("");
  for (const device of ctx.devices) device.database.close();
  appDb.close();
  finish();
}

main().catch((error) => {
  console.error("The chaos run stopped:", error);
  process.exit(1);
});
