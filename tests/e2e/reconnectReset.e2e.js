// End-to-end: "Connect my shop again" and the resend against the REAL backend after a database reset.
// Not part of test:fast, test:slow or npm test (the file names do not end in .test.js). Run by hand.
//
// Three phones (OWNER, SALESPERSON, PHONE_B) each run in their own worker thread
// (tests/e2e/phoneWorker.js) with fake-indexeddb and the app's real sync code; the network is the real
// fetch to E2E_API_URL. Phase 1 seeds a new E2E shop and syncs it, then the script WAITS while you reset
// the database. Phase 2 checks the reset is noticed, reconnects the shop and compares what comes back.
// The script never touches the database itself. PINs the server checks (the ones a person chooses) are fixed strong ones, temporary PINs are made per run, and none is ever printed; tokens and
// recovery codes never leave the workers.
//
// HOW TO RUN (Windows PowerShell)
// 1. Backend (JDK 21), in C:\Users\anagb\storekeeper-backend, on a branch with the A4-1c, G2 and
//    requireItems branches merged, the same way as for phone tests:
//      .\mvnw.cmd quarkus:dev
//    Wait for "Listening on: http://localhost:8080".
// 2. In this repo, in a second window:
//      node tests/e2e/reconnectReset.e2e.js
//    Another address: $env:E2E_API_URL = "http://localhost:8080"; node tests/e2e/reconnectReset.e2e.js
// 3. At the pause, reset the database. Assumed setup: the dev database from compose-dev-db.yml
//    (container storekeeper-dev-db-1, volume storekeeper-dev-db, started by quarkus:dev):
//      a. Stop quarkus:dev (q, or Ctrl+C in its window).
//      b. docker rm -f storekeeper-dev-db-1
//         docker volume rm storekeeper-dev-db
//      c. .\mvnw.cmd quarkus:dev   (Flyway builds the empty schema at startup)
//    With your own Postgres instead: stop the backend, DROP DATABASE and CREATE DATABASE (same name and
//    owner), start the backend again. Either way the backend MUST be restarted after the reset.
//    Then press Enter here.
// Sign-in has rate limits (60 a quarter hour per address): wait 15 minutes between many reruns.
// Exit code 0 when every step passes, 1 otherwise.
import { randomInt } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Worker } from "node:worker_threads";

const API_URL = (process.env.E2E_API_URL || "http://localhost:8080").trim().replace(/\/+$/, "");
const RUN = Date.now().toString(36).toUpperCase();
const results = [];

// --- Output (no PINs, tokens or codes; phone numbers masked) ---

function check(step, label, ok, detail = "") {
  results.push({ step, label, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}  ${label}${detail ? `  (${detail})` : ""}`);
  return Boolean(ok);
}

function info(step, text) {
  console.log(`INFO  ${step}  ${text}`);
}

const mask = (phone) => `${phone.slice(0, 3)}****${phone.slice(-3)}`;
const answer = (reply) => (reply?.ok ? "ok" : `${reply?.status ?? "?"} ${reply?.code || reply?.message || ""} -> ${reply?.kind ?? "?"}`.trim());

// --- Test data made per run ---

function digits(count) {
  let text = "";
  while (text.length < count) text += String(randomInt(10));
  return text;
}

// A PIN the server takes: not one digit repeated, not a straight run.
function pin(length) {
  for (;;) {
    const value = digits(length);
    const steps = [...value].slice(1).map((d, i) => Number(d) - Number(value[i]));
    if (new Set(value).size > 2 && !steps.every((s) => s === 1) && !steps.every((s) => s === -1)) return value;
  }
}

const phoneNumber = () => `024${digits(7)}`;

// --- Phones ---

class Phone {
  constructor(name) {
    this.name = name;
    this.nextId = 1;
    this.pending = new Map();
    this.worker = new Worker(new URL("./phoneWorker.js", import.meta.url), { workerData: { apiUrl: API_URL } });
    this.ready = new Promise((resolve, reject) => {
      this.worker.once("error", reject);
      this.worker.on("message", (message) => {
        if (message.ready) return resolve();
        const call = this.pending.get(message.id);
        if (!call) return;
        this.pending.delete(message.id);
        if (message.ok) call.resolve(message.value);
        else call.reject(Object.assign(new Error(`${name}: ${answer(message.error)}`), { reply: message.error }));
      });
    });
    this.worker.on("error", (error) => {
      for (const call of this.pending.values()) call.reject(new Error(`${name} stopped: ${error.message}`));
      this.pending.clear();
    });
  }

  async call(cmd, args) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, cmd, args });
    });
  }

  stop() {
    return this.worker.terminate();
  }
}

// --- Comparing two record sets ---

function compareSets(before, after) {
  const beforeIds = Object.keys(before.records);
  const afterIds = new Set(Object.keys(after.records));
  const missing = beforeIds.filter((id) => !afterIds.has(id));
  const extra = [...afterIds].filter((id) => !before.records[id]);
  const changed = [];
  const changedFields = new Set();
  const actorChanged = [];
  for (const id of beforeIds) {
    const a = before.records[id];
    const b = after.records[id];
    if (!b) continue;
    if (a.hash !== b.hash) {
      changed.push(`${a.type}${a.payloadType ? `:${a.payloadType}` : ""}`);
      for (const field of new Set([...Object.keys(a.fields ?? {}), ...Object.keys(b.fields ?? {})])) {
        if (a.fields?.[field] !== b.fields?.[field]) changedFields.add(field);
      }
    }
    if (a.kind === "event" && (a.actorId !== b.actorId || a.soldBy !== b.soldBy)) actorChanged.push(id);
  }
  return { missing, extra, changed, changedFields: [...changedFields].sort(), actorChanged };
}

const sameCounts = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const sameTotals = (a, b) => a.salesPesewas === b.salesPesewas && a.paidAtSalePesewas === b.paidAtSalePesewas && a.signedPesewas === b.signedPesewas;
const totalsText = (t) => `sales ${t.salesPesewas}, paid at sale ${t.paidAtSalePesewas}, owed movements ${t.signedPesewas} pesewas`;

async function waitForEnter(text) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  await prompt.question(`\n${text}\n`);
  prompt.close();
}

// --- The run ---

async function main() {
  console.log(`E2E reconnect after a reset, run ${RUN}, server ${API_URL}`);
  try {
    const health = await fetch(`${API_URL}/healthz/live`);
    if (!check("0", "backend answers /healthz/live", health.ok, `HTTP ${health.status}`)) return;
  } catch (error) {
    check("0", "backend answers /healthz/live", false, `no answer: ${error.cause?.code ?? error.message}`);
    return;
  }

  const shopName = `E2E Shop ${RUN}`;
  const ownerPhone = phoneNumber();
  const sellerPhone = phoneNumber();
  const otherPhone = phoneNumber();
  const OLD_PIN = "482910";
  const NEW_PIN = "739105";
  const TEMP_PIN = pin(6);
  const TEMP_PIN_2 = pin(6);
  const SELLER_OWN_PIN = "614027";
  const SELLER_OWN_PIN_2 = "827036";
  const TEMP_PIN_3 = pin(6);
  const STRANGER_OWN_PIN = "351862";
  const SELLER_PICK_PIN = pin(4);
  info("1", `shop "${shopName}", owner ${mask(ownerPhone)}, salesperson ${mask(sellerPhone)}`);

  const owner = new Phone("OWNER");
  const seller = new Phone("SALESPERSON");
  const phones = [owner, seller];
  try {
    // ---------------- PHASE 1 ----------------
    // 1. Register, add the salesperson, their first sign-in, shared phone.
    const { shopId, userId: ownerUserId } = await owner.call("createLocalShop", { shopName });
    const registered = await owner.call("registerOwner", { name: "E2E Owner", phone: ownerPhone, pin: OLD_PIN });
    check("1", "owner registers the shop through registerShop", registered.userId === ownerUserId && registered.sync.waiting === 0,
      `waiting ${registered.sync.waiting}, rejected ${registered.sync.rejected.length}`);
    const added = await owner.call("addStaff", { name: "E2E Seller", phone: sellerPhone, tempPin: TEMP_PIN });
    const sellerUserId = added.userId;
    check("1", "owner adds a salesperson (staff-create)", Boolean(sellerUserId));
    const sellerDevice = await seller.call("device");
    const firstSignIn = await seller.call("salespersonSignIn", { phone: sellerPhone, tempPin: TEMP_PIN, newPin: SELLER_OWN_PIN });
    check("1", "salesperson: temp PIN asks for a new PIN", firstSignIn.tempPinAnswer.code === "pin_change_required", answer(firstSignIn.tempPinAnswer));
    check("1", "salesperson signs in with own PIN and joins the shop", firstSignIn.userId === sellerUserId && firstSignIn.shopId === shopId);
    await owner.call("shareWithSeller", { deviceId: sellerDevice.deviceId, userId: sellerUserId, sellerPin: SELLER_PICK_PIN });
    const chosen = await seller.call("chooseSelfAsSeller");
    check("1", "salesperson phone is shared and the salesperson is chosen as seller", chosen.shared && chosen.onList);

    // 2. Records.
    const seeded = await owner.call("seedOwner", { cashSales: 39, priceUpdates: 20 });
    info("2", `owner: 6 items with cost, 2 stock arrivals, 39 cash/MoMo/split sales, 1 credit sale with a collection, 2 expenses, 20 price edits (debt ${seeded.debtId ? "made" : "missing"})`);
    const sellerSales = await seller.call("seedSales", { count: 15 });
    check("2", "salesperson records 15 sales", sellerSales.ids.length === 15);

    // 3. Sync both phones until nothing waits, twice round so each pulls the other's records.
    let ownerSync, sellerSync;
    for (let round = 0; round < 2; round += 1) {
      sellerSync = await seller.call("syncUntilDone");
      ownerSync = await owner.call("syncUntilDone");
    }
    check("3", "owner phone: nothing waiting, nothing refused", ownerSync.waiting === 0 && ownerSync.rejected.length === 0,
      `waiting ${ownerSync.waiting}, refused ${ownerSync.rejected.map((r) => r.reason).join(",") || 0}`);
    check("3", "salesperson phone: nothing waiting, nothing refused", sellerSync.waiting === 0 && sellerSync.rejected.length === 0,
      `waiting ${sellerSync.waiting}, refused ${sellerSync.rejected.map((r) => r.reason).join(",") || 0}`);
    const seedSet = await owner.call("serverSet");
    const sellerSalesOnServer = sellerSales.ids.filter((id) => {
      const r = seedSet.records[id];
      return r && r.actorId === sellerUserId && r.soldBy === sellerUserId;
    });
    check("3", "server holds the salesperson's 15 sales with actorId and soldBy", sellerSalesOnServer.length === 15, `${sellerSalesOnServer.length} of 15`);
    check("3", "server counts: 6 products, 2 stock events, 2 expenses",
      seedSet.counts["thing:product"] === 6 && seedSet.counts.stockEvent === 2 && seedSet.counts["transaction:expense"] === 2,
      JSON.stringify(seedSet.counts));
    check("3", "no record twice on the server", seedSet.duplicates.length === 0);
    info("3", `server set: ${Object.keys(seedSet.records).length} records, latestSeq ${seedSet.latestSeq}, epoch ${seedSet.serverEpoch ? "set" : "MISSING"}; ${totalsText(seedSet.totals)}`);
    check("3", "the pull reply carries latestSeq and serverEpoch", Number.isSafeInteger(seedSet.latestSeq) && Boolean(seedSet.serverEpoch));

    // Three salesperson sales that never reach the old server (held through the reset).
    await seller.call("stopSync");
    const unsent = await seller.call("seedSales", { count: 3 });
    const sellerBefore = await seller.call("localSet");
    check("3", "salesperson phone holds 3 unsent sales", sellerBefore.waiting === 3, `waiting ${sellerBefore.waiting}`);
    await owner.call("stopSync");
    const ownerBefore = await owner.call("localSet");

    // 4. The reset.
    await waitForEnter([
      "==========================================================================",
      "Stop the backend. Drop and recreate the database (or delete the volume).",
      "Start the backend again. Then press Enter.",
      "  (dev database: docker rm -f storekeeper-dev-db-1; docker volume rm storekeeper-dev-db;",
      "   then .\\mvnw.cmd quarkus:dev and wait for \"Listening on\")",
      "=========================================================================="
    ].join("\n"));
    try {
      const health = await fetch(`${API_URL}/healthz/live`);
      check("4", "backend is back", health.ok, `HTTP ${health.status}`);
    } catch (error) {
      check("4", "backend is back", false, `no answer: ${error.cause?.code ?? error.message}`);
      return;
    }

    // ---------------- PHASE 2 ----------------
    // 5. Owner pull with the old cursor.
    const oldPull = await owner.call("pullWithOldCursor");
    if (oldPull.result.ok) {
      const detected = oldPull.epochAfter !== oldPull.epochBefore || oldPull.cursorAfter < oldPull.cursorBefore || oldPull.pullPending;
      check("5", "owner pull notices the reset (epoch changed or cursor back to 0)", detected,
        `cursor ${oldPull.cursorBefore} -> ${oldPull.cursorAfter}, epoch ${oldPull.epochBefore === oldPull.epochAfter ? "same" : "changed"}`);
    } else {
      info("5", `the server refused the old session's pull (${answer(oldPull.result)}): the reset cannot be seen from a pull before reconnecting; the epoch check runs on the salesperson phone in step 10`);
      check("5", "the refused pull leaves the cursor and epoch as they were", oldPull.cursorAfter === oldPull.cursorBefore && oldPull.epochAfter === oldPull.epochBefore);
    }
    check("5", "owner phone keeps every record and every waiting row",
      oldPull.transactionsAfter === oldPull.transactionsBefore && oldPull.waiting === ownerBefore.waiting,
      `transactions ${oldPull.transactionsBefore} -> ${oldPull.transactionsAfter}`);

    // 6. Old PIN: answered like a wrong PIN; reconnect offered only for the remembered number.
    const oldPin = await owner.call("trySignIn", { phone: ownerPhone, pin: OLD_PIN });
    check("6", "sign-in with the real number and the old PIN is wrongPhoneOrPin", !oldPin.ok && oldPin.kind === "wrongPhoneOrPin", answer(oldPin));
    const offerSame = await owner.call("canReconnectWith", { typedPhone: ownerPhone });
    check("6", "canReconnect is true for the owner's number", offerSame.canReconnect, `remembered owner ${offerSame.rememberedOwner ? "yes" : "no"}`);
    const otherTry = await owner.call("trySignIn", { phone: otherPhone, pin: OLD_PIN });
    info("6", `sign-in with a different number: ${answer(otherTry)}`);
    const offerOther = await owner.call("canReconnectWith", { typedPhone: otherPhone });
    check("6", "canReconnect is false for a different number", !offerOther.canReconnect);

    // 7. Reconnect and resend.
    const reconnected = await owner.call("reconnect", { name: "E2E Owner", pin: NEW_PIN });
    check("7", "reconnectShop succeeds", reconnected.reply.ok && reconnected.reply.value.userId === ownerUserId, answer(reconnected.reply));
    check("7", "resend finishes (remaining 0)", reconnected.after.progress.remaining === 0 && reconnected.after.waiting === 0,
      `total ${reconnected.after.progress.total}, remaining ${reconnected.after.progress.remaining}${reconnected.after.lastError ? `, last error ${answer(reconnected.after.lastError)}` : ""}`);
    check("7", "no record refused", reconnected.after.rejected.length === 0,
      reconnected.after.rejected.map((r) => `${r.table}:${r.reason}`).slice(0, 5).join(", "));

    // 8. A fresh phone signed in as the owner sees exactly the old set.
    const phoneB = new Phone("PHONE_B");
    phones.push(phoneB);
    await phoneB.call("signInOnly", { phone: ownerPhone, pin: NEW_PIN });
    const restored = await phoneB.call("serverSet", { id: shopId });
    const diff = compareSets(seedSet, restored);
    check("8", "same ids as before the reset", diff.missing.length === 0 && diff.extra.length === 0, `missing ${diff.missing.length}, extra ${diff.extra.length}`);
    check("8", "same content hash for every record", diff.changed.length === 0,
      diff.changed.length ? `${diff.changed.length} differ: ${[...new Set(diff.changed)].join(", ")}; fields ${diff.changedFields.join(", ")}` : "");
    check("8", "every record keeps its actorId and soldBy", diff.actorChanged.length === 0, `${diff.actorChanged.length} changed`);
    const restoredSellerSales = sellerSales.ids.filter((id) => restored.records[id]?.actorId === sellerUserId && restored.records[id]?.soldBy === sellerUserId);
    check("8", "the salesperson's 15 sales are back with their actorId and soldBy", restoredSellerSales.length === 15, `${restoredSellerSales.length} of 15`);
    check("8", "counts per type match", sameCounts(seedSet.counts, restored.counts), JSON.stringify(restored.counts));
    check("8", "nothing duplicated", restored.duplicates.length === 0);
    const ownerLocal = await owner.call("localSet");
    check("8", "money totals equal the owner phone's local totals", sameTotals(restored.totals, ownerLocal.totals) && sameTotals(restored.totals, seedSet.totals),
      `server ${totalsText(restored.totals)}; phone ${totalsText(ownerLocal.totals)}`);
    check("8", "a new serverEpoch", restored.serverEpoch && restored.serverEpoch !== seedSet.serverEpoch);

    // 9. The same restore again: idempotent.
    const again = await owner.call("resendAgain");
    check("9", "second resend finishes with nothing refused", again.after.progress.remaining === 0 && again.after.rejected.length === 0,
      `queued ${again.started.queued}, refused ${again.after.rejected.length}${again.after.lastError ? `, last error ${answer(again.after.lastError)}` : ""}`);
    const twice = await phoneB.call("serverSet", { id: shopId });
    const diffTwice = compareSets(restored, twice);
    check("9", "server still holds each id once, unchanged", twice.duplicates.length === 0 && diffTwice.missing.length === 0 &&
      diffTwice.extra.length === 0 && diffTwice.changed.length === 0, `records ${Object.keys(twice.records).length}, changed ${diffTwice.changed.length}`);

    // A new owner sale after the restore: its sequence number is the test of the salesperson's pull.
    const marker = await owner.call("seedSales", { count: 1 });
    await owner.call("syncUntilDone");
    const withMarker = await phoneB.call("serverSet", { id: shopId });
    const markerId = marker.ids[0];
    const markerSeq = withMarker.records[markerId]?.seq ?? null;
    info("9", `marker sale seq ${markerSeq ?? "?"}, salesperson's old cursor ${sellerBefore.cursor}, latestSeq now ${withMarker.latestSeq}`);

    // 10. The salesperson phone.
    const sellerTry = await seller.call("syncUntilDone", { rounds: 1 });
    info("10", `salesperson sync with the old session: ${sellerTry.lastError ? answer(sellerTry.lastError) : sellerTry.skipped ? `skipped (${sellerTry.skipped})` : "no error"}`);
    const sellerHeld = await seller.call("localSet");
    check("10", "salesperson's unsent sales stay on the phone, not wiped", sellerHeld.waiting === 3 &&
      unsent.ids.every((id) => sellerHeld.records[id]), `waiting ${sellerHeld.waiting}`);
    const sellerOldPin = await seller.call("trySignIn", { phone: sellerPhone, pin: SELLER_OWN_PIN });
    check("10", "salesperson sign-in before being added again is refused as wrongPhoneOrPin", !sellerOldPin.ok && sellerOldPin.kind === "wrongPhoneOrPin", answer(sellerOldPin));

    // Added again, first with the original user id in the request.
    let readded;
    try {
      readded = await owner.call("addStaff", { name: "E2E Seller", phone: sellerPhone, tempPin: TEMP_PIN_2, keepUserId: sellerUserId });
      info("10", readded.userId === sellerUserId
        ? "staff-create used the original userId sent in the request"
        : "staff-create does not take a userId: it accepted the request and made a new user id");
    } catch (error) {
      info("10", `staff-create with a userId field was refused (${answer(error.reply)}): it does not accept one; adding without it`);
      readded = await owner.call("addStaff", { name: "E2E Seller", phone: sellerPhone, tempPin: TEMP_PIN_2 });
    }
    check("10", "owner adds the salesperson again", Boolean(readded.userId));

    // Someone else, with another number, the same flow on this phone: still refused (one phone, one person).
    const strangerPhone = phoneNumber();
    await owner.call("addStaff", { name: "E2E Other Seller", phone: strangerPhone, tempPin: TEMP_PIN_3 });
    let stranger;
    try {
      stranger = { ok: true, value: await seller.call("salespersonSignIn", { phone: strangerPhone, tempPin: TEMP_PIN_3, newPin: STRANGER_OWN_PIN }) };
    } catch (error) {
      stranger = { ok: false, ...(error.reply ?? { message: error.message }) };
    }
    check("10", "a different number with the same flow is still refused (phone_used_by_other)", !stranger.ok && stranger.code === "phone_used_by_other", answer(stranger));
    const afterStranger = await seller.call("localSet");
    check("10", "the refusal leaves the held sales as they were", afterStranger.waiting === 3 && unsent.ids.every((id) => afterStranger.records[id]?.actorId === sellerUserId));

    // The same salesperson, same number: the sign-in now succeeds and the phone adopts the held sales.
    let secondSignIn;
    try {
      secondSignIn = await seller.call("salespersonSignIn", { phone: sellerPhone, tempPin: TEMP_PIN_2, newPin: SELLER_OWN_PIN_2 });
    } catch (error) {
      check("10", "salesperson signs in again (temp PIN, then own PIN)", false, answer(error.reply ?? { message: error.message }));
      throw error;
    }
    check("10", "salesperson signs in again (temp PIN, then own PIN)", secondSignIn.userId === readded.userId && secondSignIn.shopId === shopId,
      secondSignIn.sync.lastError ? `sync: ${answer(secondSignIn.sync.lastError)}` : "");
    const sellerAfter = await seller.call("localSet");
    check("10", "salesperson phone took the new serverEpoch", sellerAfter.serverEpoch === withMarker.serverEpoch && sellerAfter.serverEpoch !== sellerBefore.serverEpoch);
    const markerOnSeller = await seller.call("idsPresent", { ids: [markerId] });
    check("10", "salesperson phone has the owner's new sale (pull restarted from 0)", Boolean(markerOnSeller[markerId]),
      markerSeq !== null && markerSeq <= sellerBefore.cursor ? "its seq is below the old cursor" : "its seq is not below the old cursor: this check alone does not prove the restart");
    const sellerView = await seller.call("serverSet");
    const viewIds = Object.keys(sellerView.records);
    const present = await seller.call("idsPresent", { ids: viewIds });
    const absent = viewIds.filter((id) => !present[id]);
    check("10", "salesperson phone ends with the full set it may see", absent.length === 0, `${viewIds.length} records, ${absent.length} missing`);
    check("10", "owner-only fields stripped (no cost on the pull or on the phone)", sellerView.costFields.length === 0 && sellerAfter.productCosts === 0,
      sellerView.costFields.join(", "));
    const heldNow = await seller.call("eventsById", { ids: unsent.ids });
    const heldReasons = sellerAfter.rejected.filter((r) => unsent.ids.includes(r.recordId)).map((r) => r.reason);
    check("10", "the phone adopted the 3 held sales (new actorId and soldBy)",
      unsent.ids.every((id) => heldNow[id]?.actorId === readded.userId && heldNow[id]?.soldBy === readded.userId));
    check("10", "the held sales are sent: nothing waiting, nothing refused", sellerAfter.waiting === 0 && heldReasons.length === 0,
      `waiting ${sellerAfter.waiting}, refused ${heldReasons.join(", ") || 0}`);
    const ownerView = await phoneB.call("serverSet", { id: shopId });
    const heldOnServer = unsent.ids.filter((id) => ownerView.records[id]?.actorId === readded.userId && ownerView.records[id]?.soldBy === readded.userId);
    check("10", "the 3 held sales are on the server once, with the new actorId and soldBy", heldOnServer.length === 3 && ownerView.duplicates.length === 0,
      `${heldOnServer.length} of 3, duplicates ${ownerView.duplicates.length}`);

    // 11. A restore push from a salesperson.
    const notOwner = await seller.call("restorePushAsMe");
    check("11", "restore push with the salesperson's fresh token is 403 owner_only", !notOwner.ok && notOwner.status === 403 && notOwner.code === "owner_only", answer(notOwner));
  } catch (error) {
    check("!", "unexpected stop", false, error.message);
  } finally {
    await Promise.all(phones.map((phone) => phone.stop()));
  }
}

await main();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed${failed.length ? `: ${failed.map((r) => `${r.step} ${r.label}`).join("; ")}` : ""}`);
process.exit(failed.length ? 1 : 0);
