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

test("79: invalid_actor and owner_only have their own line, no Try again and no server code", async () => {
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
    assert.equal([...walk(card)].some((node) => node.type === "button"), false);
    assert.doesNotMatch(textOf(card), /invalid_actor|owner_only/);
  }
});

test("79: invalid_soldBy (shared phone) says the person was never on this phone’s seller list, with no Try again", async () => {
  assert.equal(app.notSentReason({ reason: "invalid_soldBy", table: "transactions" }), "soldBy");
  await refused("invalid_soldBy");
  const view = render({ type: app.NotSent, props: { onBack() {}, supportNumber: "" } });
  await settle(view);
  const [card] = cards(view);
  assert.ok(textOf(card).includes("This person was never on this phone’s seller list."));
  assert.equal([...walk(card)].some((node) => node.type === "button"), false);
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
