import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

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

test("support number: 0598368442, +233598368442 and 233598368442 all become +233598368442; empty or junk hides it", () => {
  for (const value of ["0598368442", "+233598368442", "233598368442", " +233 59 836 8442 "]) {
    assert.equal(app.supportWhatsAppNumber(value, "GH"), "+233598368442", value);
  }
  assert.equal(app.supportWhatsAppNumber("", "GH"), "");
  assert.equal(app.supportWhatsAppNumber(undefined, "GH"), "");
  assert.equal(app.supportWhatsAppNumber("call us", "GH"), "");
});

test("the reasons in plain words, by the server's code", () => {
  assert.equal(app.notSentReason({ reason: "future_time", table: "transactions" }), "date");
  assert.equal(app.notSentReason({ reason: "time_before_2020", table: "transactions" }), "date");
  assert.equal(app.notSentReason({ reason: "non_integer_money", table: "transactions" }), "money");
  assert.equal(app.notSentReason({ reason: "invalid_money", table: "debts" }), "money");
  assert.equal(app.notSentReason({ reason: "conflict", table: "signatures" }), "signature");
  assert.equal(app.notSentReason({ reason: "conflict", table: "transactions" }), "other");
  assert.equal(app.notSentReason({ reason: "unknown_type", table: "reminders" }), "other");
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
  assert.match(textOf(sale), /\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}/);
  assert.match(textOf(sale), new RegExp(`The date on this phone looks wrong\\. It says ${app.formatDate(Date.now()).replace(/\//g, "\\/")}\\. Fix the date and time, then try again\\.`));
  assert.ok(buttonIn(sale, "Try again"));
  assert.equal(buttonIn(sale, "Got it"), undefined);
  assert.match(textOf(signature), /Two phones signed this credit\. The first signature was kept\./);
  assert.ok(buttonIn(signature, "Got it"));
  assert.equal([...walk(view.tree)].some((node) => node.props?.["data-support-link"] !== undefined), false, "no support number: no button");
});

test("79: Try again queues the record once more and runs a sync; Got it dismisses the conflict", async () => {
  const { sale, database } = await refused("future_time");
  await database.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });
  let runs = 0;
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "", runSync: async () => { runs += 1; } } });
  await settle(view);
  await buttonIn(cards(view)[0], "Try again").props.onClick();
  assert.equal(runs, 1);
  const queued = await database.outbox.toArray();
  assert.deepEqual(queued.map((row) => [row.table, row.recordId, row.kind]), [["transactions", sale.id, "event"]]);
  await settle(view);
  assert.equal(cards(view).length, 1, "the sale left the list; a new refusal would bring it back");
  await buttonIn(cards(view)[0], "Got it").props.onClick();
  await settle(view);
  assert.equal(cards(view).length, 0);
  assert.equal(await database.syncRejected.count(), 0);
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
  assert.match(shared[0].text, /^StoreKeeper: the server did not accept these records\.\n- Sale GH₵45\.00, \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}: The server could not read this amount/);
});

test("79 sends WhatsApp only through openWhatsApp", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/pos/NotSent.jsx", import.meta.url), "utf8");
  assert.match(source, /import \{ openWhatsApp \} from "\.\.\/lib\/openWhatsApp\.js"/);
  assert.doesNotMatch(source, /wa\.me|whatsapp:\/\//);
});
