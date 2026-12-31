import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { SCREEN_SYMBOL, screenMoney } from "./helpers/money.js";

// Sign-in item 6: Not sent (79) from syncRejected, and the support number for "Send this list to support".

let app;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/notSentEntry.js");
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await app.startShops();
  let value;
  setLiveQuery((_deps, query) => {
    query().then((next) => { value = next; });
    return value;
  });
});

afterEach(() => setLiveQuery(null));

async function settle(view, rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

const cards = (view) => [...walk(view.tree)].filter((node) => node.props?.["data-not-sent-card"] !== undefined);
const buttonIn = (node, label) => [...walk(node)].find((child) => child.type === "button" && textOf(child) === label);

test("support number: any international number, digits only; empty, junk, too short, too long and national 0… hide it", () => {
  for (const value of ["+233598368442", "233598368442", " +233 59 836 8442 ", "+39 345-123 4567", "39 3451234567"]) {
    const digits = value.replace(/[\s-]/g, "").replace(/^\+/, "");
    assert.equal(app.supportWhatsAppNumber(value), "+" + digits, value);
  }
  for (const value of ["", undefined, "call us", "+1234567", "+1234567890123456", "0598368442"]) assert.equal(app.supportWhatsAppNumber(value), "", String(value));
  assert.equal(app.supportWhatsAppNumber("+12345678"), "+12345678", "8 digits is the shortest");
  assert.equal(app.supportWhatsAppNumber("+123456789012345"), "+123456789012345", "15 digits is the longest");
});

test("the reasons in plain words, by the server's code", () => {
  assert.equal(app.notSentReason({ reason: "future_time", table: "transactions" }), "date");
  assert.equal(app.notSentReason({ reason: "time_before_2020", table: "transactions" }), "date");
  assert.equal(app.notSentReason({ reason: "non_integer_money", table: "transactions" }), "money");
  assert.equal(app.notSentReason({ reason: "invalid_money", table: "debts" }), "money");
  assert.equal(app.notSentReason({ reason: "conflict", table: "signatures" }), "signature");
  assert.equal(app.notSentReason({ reason: "conflict", table: "transactions" }), "other");
  assert.equal(app.notSentReason({ reason: "unknown_type", table: "reminders" }), "other");
  assert.equal(app.notSentReason({ reason: "invalid_quantity", table: "transactions" }), "quantity");
});

test("79: invalid_quantity has its own plain line with Try again; an unknown reason still falls through to other", async () => {
  await refused("invalid_quantity");
  await refused("something_new");
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const [quantity, unknown] = cards(view);
  assert.ok(textOf(quantity).includes("One item quantity is not valid. Check the item and try again."));
  assert.ok(buttonIn(quantity, "Try again"));
  assert.doesNotMatch(textOf(quantity), /invalid_quantity|quantityMilli/);
  assert.ok(textOf(unknown).includes("The server did not accept this record. Send this list to support."));
});

test("79: invalid_actor and owner_only have their own line, Try again and no server code", async () => {
  const lines = {
    invalid_actor: "Another person made this record, so it cannot be sent from your account.",
    owner_only: "Only the shop owner can make this record, so it was not sent."
  };
  for (const reason of Object.keys(lines)) await refused(reason);
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const shown = cards(view);
  assert.equal(shown.length, 2);
  for (const line of Object.values(lines)) assert.ok(shown.some((card) => textOf(card).includes(line)), line);
  for (const card of shown) {
    assert.ok(buttonIn(card, "Try again"));
    assert.doesNotMatch(textOf(card), /invalid_actor|owner_only/);
  }
});

test("79: invalid_soldBy (shared phone) says the person was never on this phone’s seller list, with Try again", async () => {
  assert.equal(app.notSentReason({ reason: "invalid_soldBy", table: "transactions" }), "soldBy");
  await refused("invalid_soldBy");
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const [card] = cards(view);
  assert.ok(textOf(card).includes("This person was never on this phone’s seller list."));
  assert.ok(buttonIn(card, "Try again"));
  assert.doesNotMatch(textOf(card), /invalid_soldBy/);
});

async function refused(reason) {
  const sale = await app.recordCashSale({ amountPesewas: 4500, cashReceivedPesewas: 4500 });
  const database = app.currentShopDatabase();
  await database.outbox.clear();
  const id = await database.syncRejected.add({ recordId: sale.id, table: "transactions", reason, at: Date.now() });
  return { sale, id, database };
}

test("79: a card per refused record with type, amount, date and time and its reason; nothing hidden or deleted", async () => {
  const { database } = await refused("future_time");
  await database.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const [sale, signature] = cards(view);
  assert.match(textOf(view.tree), /These records are saved on this phone, but the server did not accept them\. Nothing is lost\./);
  assert.match(textOf(sale), /^Sale/);
  assert.match(textOf(sale), /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/, "no comma between the date and the time (sweep_30b point 43)");
  assert.match(textOf(sale), new RegExp(`The date on this phone looks wrong\\. It says ${app.formatDate(Date.now()).replace(/\//g, "\\/")}\\. Fix the date and time, then try again\\.`));
  assert.ok(buttonIn(sale, "Try again"));
  assert.equal(buttonIn(sale, "Got it"), undefined);
  assert.match(textOf(signature), /Two phones signed this credit\. The first signature was kept\./);
  assert.ok(buttonIn(signature, "Got it"));
  assert.equal([...walk(view.tree)].some((node) => node.props?.["data-support-link"] !== undefined), false, "no support number: no button");
});

test("79: a refused return and its undo (2.5.0) have words of their own, never Sale, with the general line, and the text to support reads", async () => {
  const { database } = await refused("invalid");
  await database.syncRejected.clear();
  const at = new Date(2026, 11, 31, 9, 5).getTime();
  await database.transactions.bulkAdd([
    { id: "ret-1", type: "return", saleId: "s", amountPesewas: 2400, offDebtPesewas: 0, paidBackPesewas: 2400, createdAt: at, refused: true },
    { id: "und-1", type: "return_undo", returnId: "ret-1", saleId: "s", createdAt: at + 60_000, refused: true }
  ]);
  await database.syncRejected.bulkAdd(["ret-1", "und-1"].map((recordId, index) => ({ recordId, table: "transactions", reason: "invalid", at: at + index })));
  let shared;
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "+233598368442", share: (message) => { shared = message; } } });
  await settle(view);
  const [returned, undone] = cards(view).map(textOf);
  assert.match(returned, /^Items returned\S*24\.0031\/12\/2026 09:05/);
  assert.ok(undone.startsWith("Return undone31/12/2026 09:06"), undone);
  for (const text of [returned, undone]) assert.ok(text.includes("The server did not accept this record. Send this list to support."));
  [...walk(view.tree)].find((node) => node.props?.["data-support-link"] !== undefined).props.onClick();
  assert.match(shared.text, /- Items returned, 31\/12\/2026, .*24\.00: .*\n- Return undone, 31\/12\/2026: /);
});

test("79: Try again queues the record once more and runs a sync; Got it dismisses the conflict", async () => {
  const { sale, database } = await refused("future_time");
  await database.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });
  let runs = 0;
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, runSync: async () => { runs += 1; } } });
  await settle(view);
  await buttonIn(cards(view)[0], "Try again").props.onClick();
  assert.ok(runs >= 1);
  const queued = await database.outbox.toArray();
  assert.deepEqual(queued.map((row) => [row.table, row.recordId, row.kind]), [["transactions", sale.id, "event"]]);
  await settle(view);
  assert.equal(cards(view).length, 2, "the sale stays listed until the server answers");
  await buttonIn(cards(view)[1], "Got it").props.onClick();
  await settle(view);
  assert.equal(cards(view).length, 1);
  assert.deepEqual((await database.syncRejected.toArray()).map((row) => row.recordId), [sale.id]);
});

// A2 item 1: Try again on every refusal, with the real push and a stub server.
const ALL_REASONS = ["invalid_actor", "owner_only", "not_in_plan", "limit_reached", "invalid_soldBy", "future_time", "non_integer_money", "dev_forced_rejection", "unknown_type"];

function pushWith(reply, calls = []) {
  return async () => {
    const database = app.currentShopDatabase();
    const meta = await app.getMeta(database);
    return app.pushOnce(meta.shopId, {
      database,
      isParked: async () => false,
      send: async (body) => {
        calls.push(body);
        return reply(body);
      }
    });
  };
}
const acceptAll = (body) => ({ acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [], cursor: 1 });
const refuseAll = (reason) => (body) => ({ acceptedIds: [], rejected: [...body.events, ...body.things].map((record) => ({ id: record.id, reason })), cursor: 1 });

test("79: every refusal shows Try again (dev_forced_rejection and unknown reasons too); a signature conflict shows Got it", async () => {
  for (const reason of ALL_REASONS) await refused(reason);
  await app.currentShopDatabase().syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const shown = cards(view);
  assert.equal(shown.length, ALL_REASONS.length + 1);
  for (const card of shown.slice(0, ALL_REASONS.length)) assert.ok(buttonIn(card, "Try again"), textOf(card));
  assert.equal(buttonIn(shown.at(-1), "Try again"), undefined);
  assert.ok(buttonIn(shown.at(-1), "Got it"));
});

// A fake clock for the screen's own waits (the database keeps real time): advance(ms) runs what is due.
function fakeClock() {
  let now = 0;
  let next = 1;
  const pending = new Map();
  return {
    pending,
    set(run, ms) { pending.set(next, { run, at: now + ms }); return next++; },
    clear(id) { pending.delete(id); },
    async advance(ms) {
      now += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at > now) continue;
        pending.delete(id);
        timer.run();
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
}

const sentCards = (view) => cards(view).filter((card) => card.props["data-not-sent-sent"] !== undefined);

function screen(clock, props = {}, options) {
  return render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, timers: clock, ...props } }, options);
}

test("79: a fast accept still shows Sending… first, then Sent with one tick on the card, then the card goes; the others stay", async () => {
  const first = await refused("dev_forced_rejection");
  const second = await refused("dev_forced_rejection");
  const clock = fakeClock();
  const view = screen(clock, { runSync: pushWith(acceptAll) });
  await settle(view);
  const pending = buttonIn(cards(view)[0], "Try again").props.onClick();
  await settle(view);
  assert.equal(await first.database.syncRejected.count(), 1, "the server has answered");
  assert.ok(buttonIn(cards(view)[0], "Sending…"), "still Sending…");
  assert.equal(sentCards(view).length, 0);
  await clock.advance(499);
  view.rerender();
  assert.ok(buttonIn(cards(view)[0], "Sending…"), "half a second at least");
  await clock.advance(1);
  await pending;
  view.rerender();
  assert.equal(cards(view).length, 2);
  const [sent] = sentCards(view);
  assert.ok(textOf(sent).endsWith("Sent"));
  assert.doesNotMatch(textOf(view.tree), /[✓✔]/, "no tick character: the icon is the one tick");
  assert.equal([...walk(sent)].filter((node) => node.type === "svg").length, 1, "one tick");
  assert.ok(textOf(sent).startsWith("Sale"));
  assert.equal(buttonIn(sent, "Try again"), undefined);
  assert.match(sent.props.className, /pos-notice-fade/);
  assert.equal(sent.props.style.animationDelay, "900ms");
  assert.ok([...walk(sent)].some((node) => node.props?.["data-not-sent-tick"] !== undefined), "the tick");
  await clock.advance(1499);
  view.rerender();
  assert.equal(sentCards(view).length, 1);
  await clock.advance(1);
  view.rerender();
  assert.equal(cards(view).length, 1, "the other record is still listed");
  assert.equal(buttonIn(view.tree, "Go to Home"), undefined, "the screen stays");
  assert.ok(buttonIn(cards(view)[0], "Try again"));
  assert.deepEqual((await second.database.syncRejected.toArray()).map((row) => row.recordId), [second.sale.id]);
  assert.equal(clock.pending.size, 0);
});

const goHomeButton = (view) => buttonIn(view.tree, "Go to Home");

// Sends the only record and lets "Sent" run out: the confirmation is shown, with its timer running.
async function sendLast(clock, view) {
  await settle(view);
  const pending = buttonIn(cards(view)[0], "Try again").props.onClick();
  await settle(view);
  await clock.advance(500);
  await pending;
  view.rerender();
  assert.equal(sentCards(view).length, 1);
  assert.equal(goHomeButton(view), undefined);
  await clock.advance(1500);
  await settle(view);
}

test("79: the last record sent: the intro goes, All sent with a tick is announced, and Home opens after 2 s", async () => {
  await refused("dev_forced_rejection");
  const clock = fakeClock();
  let homes = 0;
  const view = screen(clock, { runSync: pushWith(acceptAll), onHome: () => { homes += 1; } });
  await sendLast(clock, view);
  assert.equal(cards(view).length, 0);
  assert.doesNotMatch(textOf(view.tree), /These records are/);
  const status = [...walk(view.tree)].find((node) => node.props?.["data-not-sent-empty"] !== undefined);
  assert.equal(status.props.role, "status");
  assert.equal(textOf(status), "All sent. Nothing is waiting on this phone.");
  assert.ok([...walk(status)].some((node) => node.props?.["data-not-sent-tick"] !== undefined), "the tick");
  assert.ok(goHomeButton(view));
  await clock.advance(1999);
  assert.equal(homes, 0);
  await clock.advance(1);
  assert.equal(homes, 1);
  assert.equal(clock.pending.size, 0);
});

test("79: Go to Home goes at once and cancels the timer; leaving the screen cancels it too", async () => {
  for (const leave of ["button", "unmount"]) {
    await refused("dev_forced_rejection");
    const clock = fakeClock();
    let homes = 0;
    const view = screen(clock, { runSync: pushWith(acceptAll), onHome: () => { homes += 1; } });
    await sendLast(clock, view);
    assert.equal(clock.pending.size, 1, leave);
    if (leave === "button") goHomeButton(view).props.onClick();
    else for (const instance of view.instances.values()) for (const hook of instance.hooks) hook?.cleanup?.();
    assert.equal(clock.pending.size, 0, leave);
    await clock.advance(5000);
    assert.equal(homes, leave === "button" ? 1 : 0, leave);
  }
});

test("79: opened with nothing waiting: the plain line and Go to Home, and the screen stays", async () => {
  const clock = fakeClock();
  let homes = 0;
  const view = screen(clock, { onHome: () => { homes += 1; } });
  await settle(view);
  const status = [...walk(view.tree)].find((node) => node.props?.["data-not-sent-empty"] !== undefined);
  assert.equal(textOf(status), "Nothing is waiting on this phone.");
  assert.doesNotMatch(textOf(view.tree), /These records are|All sent/);
  assert.equal(clock.pending.size, 0);
  assert.equal(homes, 0);
  goHomeButton(view).props.onClick();
  assert.equal(homes, 1);
});

const emptyText = (view) => textOf([...walk(view.tree)].find((node) => node.props?.["data-not-sent-empty"] !== undefined));
const addConflict = () => app.currentShopDatabase().syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });

test("79: Got it on the last conflict: Nothing is waiting, no tick, and the screen stays", async () => {
  await addConflict();
  const clock = fakeClock();
  let homes = 0;
  const view = screen(clock, { onHome: () => { homes += 1; } });
  await settle(view);
  await buttonIn(cards(view)[0], "Got it").props.onClick();
  await settle(view);
  assert.equal(emptyText(view), "Nothing is waiting on this phone.");
  assert.equal([...walk(view.tree)].some((node) => node.props?.["data-not-sent-tick"] !== undefined), false);
  assert.ok(goHomeButton(view));
  assert.equal(clock.pending.size, 0);
  assert.equal(homes, 0);
});

test("79: one card sent and one dismissed: the message follows the last card that left", async () => {
  for (const order of ["sent, then dismissed", "dismissed, then sent", "dismissed while Sent is shown"]) {
    await app.currentShopDatabase().syncRejected.clear();
    await refused("dev_forced_rejection");
    await addConflict();
    const clock = fakeClock();
    let homes = 0;
    const view = screen(clock, { runSync: pushWith(acceptAll), onHome: () => { homes += 1; } });
    await settle(view);
    const dismiss = async () => {
      await buttonIn(view.tree, "Got it").props.onClick();
      await settle(view);
    };
    if (order === "dismissed, then sent") await dismiss();
    const pending = buttonIn(view.tree, "Try again").props.onClick();
    await settle(view);
    await clock.advance(500);
    await pending;
    view.rerender();
    if (order === "dismissed while Sent is shown") await dismiss();
    await clock.advance(1500);
    await settle(view);
    if (order === "sent, then dismissed") await dismiss();

    const sentLeftLast = order !== "sent, then dismissed";
    assert.equal(emptyText(view), sentLeftLast ? "All sent. Nothing is waiting on this phone." : "Nothing is waiting on this phone.", order);
    await clock.advance(2000);
    assert.equal(homes, sentLeftLast ? 1 : 0, order);
    assert.equal(clock.pending.size, 0, order);
  }
});

test("79: leaving the screen clears its timers, while sending and while Sent is shown", async () => {
  await refused("dev_forced_rejection");
  await refused("dev_forced_rejection");
  for (const waitForAnswer of [false, true]) {
    const clock = fakeClock();
    const view = screen(clock, { runSync: pushWith(acceptAll) });
    await settle(view);
    const pending = buttonIn(cards(view)[0], "Try again").props.onClick();
    await settle(view);
    if (waitForAnswer) {
      await clock.advance(500);
      await pending;
    }
    assert.equal(clock.pending.size, 1);
    for (const instance of view.instances.values()) for (const hook of instance.hooks) hook?.cleanup?.();
    await pending;
    assert.equal(clock.pending.size, 0);
  }
});

test("79: Try again, accepted: the same record (same id) is sent and the card clears", async () => {
  const { sale, database } = await refused("dev_forced_rejection");
  const calls = [];
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, minSendingMs: 0, sentMs: 0, runSync: pushWith(acceptAll, calls) } });
  await settle(view);
  await buttonIn(cards(view)[0], "Try again").props.onClick();
  await settle(view);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].events.map((record) => record.id), [sale.id]);
  assert.equal(cards(view).length, 0);
  assert.equal(await database.syncRejected.count(), 0);
  assert.equal(await database.outbox.count(), 0);
});

test("79: Try again, refused again: one card stays, with the server’s reason shown again", async () => {
  const { sale, database } = await refused("dev_forced_rejection");
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, runSync: pushWith(refuseAll("owner_only")) } });
  await settle(view);
  await buttonIn(cards(view)[0], "Try again").props.onClick();
  await settle(view);
  const shown = cards(view);
  assert.equal(shown.length, 1);
  assert.ok(textOf(shown[0]).includes("Only the shop owner can make this record, so it was not sent."));
  assert.ok(buttonIn(shown[0], "Try again"));
  assert.equal(sentCards(view).length, 0);
  assert.deepEqual((await database.syncRejected.toArray()).map((row) => [row.recordId, row.reason]), [[sale.id, "owner_only"]]);
  assert.equal(await database.outbox.count(), 0);
});

test("79: Try again offline or with no answer: the card stays and says so; the record is not refused again", async () => {
  const { sale, database } = await refused("dev_forced_rejection");
  let runs = 0;
  const offline = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: false, runSync: async () => { runs += 1; } } });
  await settle(offline);
  await buttonIn(cards(offline)[0], "Try again").props.onClick();
  await settle(offline);
  assert.equal(runs, 0);
  assert.equal(await database.outbox.count(), 0, "nothing queued while offline");
  assert.equal(cards(offline).length, 1);
  assert.ok(textOf(cards(offline)[0]).includes("Connect to the internet to try again."));

  const noAnswer = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, runSync: async () => ({ error: new TypeError("Failed to fetch") }) } });
  await settle(noAnswer);
  await buttonIn(cards(noAnswer)[0], "Try again").props.onClick();
  await settle(noAnswer);
  assert.equal(cards(noAnswer).length, 1);
  assert.ok(textOf(cards(noAnswer)[0]).includes("Can’t reach StoreKeeper right now. Try again in a moment."));
  assert.deepEqual((await database.syncRejected.toArray()).map((row) => [row.recordId, row.reason]), [[sale.id, "dev_forced_rejection"]]);
  assert.deepEqual((await database.outbox.toArray()).map((row) => row.recordId), [sale.id], "it waits in the outbox for the next sync");
});

// A2 item 2: a refused record is never dropped, and never lost by trying again.
test("79: a record refused twice is still listed, still on the phone and unchanged (same id, same payload)", async () => {
  const { sale, database } = await refused("dev_forced_rejection");
  const before = await database.transactions.get(sale.id);
  const calls = [];
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, runSync: pushWith(refuseAll("dev_forced_rejection"), calls) } });
  await settle(view);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await buttonIn(cards(view)[0], "Try again").props.onClick();
    await settle(view);
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].events, calls[0].events, "the same payload both times");
  assert.deepEqual(calls[0].events.map((event) => event.id), [sale.id]);
  assert.deepEqual(await database.transactions.get(sale.id), before, "the record is unchanged");
  assert.deepEqual((await database.syncRejected.toArray()).map((row) => [row.recordId, row.reason]), [[sale.id, "dev_forced_rejection"]]);
  assert.equal(cards(view).length, 1);
  assert.ok(buttonIn(cards(view)[0], "Try again"), "it can be tried again");
  // Not sent: held in the Not sent list (not in the outbox, so it is never retried forever).
  assert.equal(await database.outbox.count(), 0);
});

test("79: while Try again runs, its button is disabled and says Sending…", async () => {
  await refused("dev_forced_rejection");
  let finish;
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", online: true, runSync: () => new Promise((resolve) => { finish = resolve; }) } });
  await settle(view);
  const pending = buttonIn(cards(view)[0], "Try again").props.onClick();
  await settle(view);
  const busy = buttonIn(cards(view)[0], "Sending…");
  assert.ok(busy);
  assert.equal(busy.props.disabled, true);
  finish({ error: new TypeError("Failed to fetch") });
  await pending;
  await settle(view);
  assert.equal(buttonIn(cards(view)[0], "Try again").props.disabled, false);
});

test("79: Send this list to support opens WhatsApp to the support number with one line per record", async () => {
  await refused("non_integer_money");
  const shared = [];
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "+233598368442", share: async (message) => { shared.push(message); } } });
  await settle(view);
  assert.match(textOf(cards(view)[0]), /The server could not read this amount\. Open the record and check it\./);
  const link = [...walk(view.tree)].find((node) => node.props?.["data-support-link"] !== undefined);
  assert.equal(textOf(link), "Send this list to support");
  assert.match(link.props.className, /min-h-12/);
  link.props.onClick();
  assert.equal(shared.length, 1);
  assert.equal(shared[0].phone, "+233598368442");
  assert.match(shared[0].text, /^My shop: the server did not accept these records\.\n- Sale, \d{2}\/\d{2}\/\d{4}, (?<!GH)₵45\.00: The server could not read this amount/);
});

// UI polish 4, item 3b: the support message names the shop and the owner's phone (international), then
// type, date (dd/mm/yyyy), amount and reason per record; never a customer or supplier name or phone,
// never a PIN, recovery code or token.
test("79: the support message: shop and owner phone first, then type, date, amount and reason; no names or phones of people", async () => {
  const { database } = await refused("future_time");
  const at = Date.UTC(2026, 10, 28, 10, 0);
  await database.customers.put({ id: "cust-79", name: "Kwame Mensah", phone: "0241112222", createdAt: at });
  await database.syncRejected.add({ recordId: "cust-79", table: "customers", reason: "unknown_type", at });
  await database.debts.put({ id: "debt-79", customerName: "Abena Owusu", phone: "0553334444", amountPesewas: 12000, createdAt: at });
  await database.syncRejected.add({ recordId: "debt-79", table: "debts", reason: "invalid_money", at });
  await database.suppliers.put({ id: "sup-79", name: "Kofi Supplies", phone: "0207778888", createdAt: at });
  await database.syncRejected.add({ recordId: "sup-79", table: "suppliers", reason: "unknown_type", at });
  const shared = [];
  const view = render({ type: app.NotSent, props: {
    onBack() {}, supportNumber: "+233598368442", shopName: "Ama’s Provisions", ownerPhone: "0241234567",
    share: async (message) => { shared.push(message); }
  } });
  await settle(view);
  [...walk(view.tree)].find((node) => node.props?.["data-support-link"] !== undefined).props.onClick();
  const [intro, ...lines] = shared[0].text.split("\n");
  assert.equal(intro, "Ama’s Provisions, +233241234567: the server did not accept these records.");
  assert.equal(lines.length, 4);
  const date = "(\\d{2}\\/\\d{2}\\/\\d{4})";
  assert.ok(lines.some((line) => new RegExp(`^- Sale, ${date}, ${SCREEN_SYMBOL}45\\.00: The date on this phone looks wrong`).test(line)), lines.join("\n"));
  assert.ok(lines.includes("- Person, 28/11/2026: The server did not accept this record. Send this list to support."), lines.join("\n"));
  assert.ok(lines.includes(`- Credit, 28/11/2026, ${screenMoney(12000)}: The server could not read this amount. Open the record and check it.`), lines.join("\n"));
  assert.ok(lines.includes("- Supplier, 28/11/2026: The server did not accept this record. Send this list to support."), lines.join("\n"));
  for (const secret of ["Kwame", "Mensah", "Abena", "Owusu", "Kofi", "0241112222", "241112222", "0553334444", "553334444", "0207778888", "207778888"]) {
    assert.ok(!shared[0].text.includes(secret), `no ${secret}`);
  }
  assert.doesNotMatch(shared[0].text, /\bPIN\b|recovery|token|\d{2}:\d{2}/i);
  // Not signed in: the shop name alone.
  assert.equal(app.supportText([], { shopName: "", ownerPhone: "" }), "My shop: the server did not accept these records.");
});
