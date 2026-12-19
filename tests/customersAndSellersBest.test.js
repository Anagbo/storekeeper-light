import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { person, sale } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// The card Customers who paid you most (rules_global.group_c point 4) on the real PosApp, with records the app's
// own saves write. The clock stands at Saturday 19 December 2026, 10:15:30. The signed-in owner is u-1.
const NOW = "2026-12-19T10:15:30";
const EMPTY = "No payments from customers in this period. Choose other dates to see more.";
const ONLY_CREDIT = "Only customers who have bought on credit are listed.";
const PHONES = ["0244000111", "0209998887", "0551234567"];
let m;
let shopId;
let app;

beforeEach(async () => {
  mock.timers.enable({ apis: ["Date"], now: new Date(NOW).getTime() });
  ({ m, shopId } = await freshShop());
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
  mock.timers.reset();
});

const at = (text) => new Date(text).getTime();
const creditSale = (name, phone, amountPesewas, initialPaymentPesewas, time, more = {}) => m.debts.recordCreditSale({ name, phone, amountPesewas, initialPaymentPesewas, now: at(time), ...more });
const collect = (debtId, amountPesewas, time) => m.debts.recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas }], now: at(time) });
const paid = (customerId, amountPesewas, createdAt, more = {}) => m.db.transactions.add({
  id: `paid-${customerId}-${createdAt}`, shopId, type: "income", collectionType: "debt_collection", collectionId: `c-${customerId}-${createdAt}`, customerId, amountPesewas,
  total_amount: amountPesewas, payment_method: "cash", items_json: "[]", createdAt, ...more
});

// By hand, today. Ama owed 100.00 since November; she buys for 40.00 and hands over 70.00: 40.00 is on the sale
// and 30.00 is a payment of its own. Kofi buys for 50.00, pays 20.00, and 10.00 more later. Esi buys all on credit.
// Yaw's payment is undone. Somebody buys for 500.00 in cash.
async function shop() {
  const ama = await creditSale("Ama Serwaa", PHONES[0], 10_000, 0, "2026-11-10T09:00:00");
  await creditSale("Ama Serwaa", PHONES[0], 4_000, 7_000, "2026-12-19T08:00:00", { customerId: ama.customerId });
  const kofi = await creditSale("kofi mensah", PHONES[1], 5_000, 2_000, "2026-12-19T09:00:00");
  await collect(kofi.debtId, 1_000, "2026-12-19T09:30:00");
  await creditSale("Esi", PHONES[2], 8_000, 0, "2026-12-19T09:40:00");
  const yaw = await creditSale("Yaw", "", 2_000, 0, "2026-11-12T09:00:00");
  const { collectionId } = await collect(yaw.debtId, 900, "2026-12-19T09:50:00");
  await m.debts.undoDebtCollection({ collectionId, now: at("2026-12-19T09:50:04") });
  await m.sales.recordCashSale({ amountPesewas: 50_000, now: at("2026-12-19T09:55:00") });
}
const TODAY = [
  ["Ama Serwaa", "Paid ₵70.00", "Last visit 19/12/2026"],
  ["Kofi Mensah", "Paid ₵30.00", "Last visit 19/12/2026"]
];

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = () => marked("data-customers-list")[0];
const rows = () => marked("data-customers-row", card()).map((row) => [...marked("data-row-name", row), ...marked("data-row-fact", row)].map(clean));

async function open(options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "CustomersAndSellers");
  assert.equal(app.route, "CustomersAndSellers");
}

for (const width of [340, 1280]) {
  test(`${width}px: name, what was paid and the last visit, first on the screen`, async () => {
    await shop();
    await open({ width });
    assert.equal(clean([...walk(card())].find((node) => node.type === "h2")), "Customers who paid you most");
    assert.deepEqual(rows(), TODAY);
    // The line about who is listed stands directly under the title.
    const parts = [...walk(card())].filter((node) => node.type === "h2" || node.type === "p" || node.type === "ol").map((node) => (node.type === "ol" ? "rows" : clean(node)));
    assert.deepEqual(parts, ["Customers who paid you most", ONLY_CREDIT, "rows"]);
    const cards = [...walk(app.view.tree)].filter((node) => typeof node.type === "string").map((node) => node.props?.["data-customers-list"] ?? node.props?.["data-money-card"]).filter(Boolean);
    assert.deepEqual(cards, ["paid-most", "spending"], "one seller only: no sellers card");
    assert.deepEqual(marked("data-what-sells-list"), []);
    assert.deepEqual(marked("data-bar", card()), []);
  });
}

test("another period: only what was paid in it, with the last visit in it", async () => {
  await shop();
  await m.db.customers.add({ ...person({ id: "c-old", name: "Old debt" }), shopId });
  await paid("c-old", 9_900, at("2026-12-02T12:00:00"));
  await open();
  assert.deepEqual(rows(), TODAY);
  await app.tap("This month");
  assert.deepEqual(rows(), [["Old debt", "Paid ₵99.00", "Last visit 02/12/2026"], ...TODAY]);
});

test("nothing paid by a customer: one line, and who is listed still shows", async () => {
  await m.sales.recordCashSale({ amountPesewas: 50_000, now: at("2026-12-19T09:55:00") });
  await creditSale("Esi", PHONES[2], 8_000, 0, "2026-12-19T09:40:00");
  await open();
  assert.deepEqual(marked("data-empty-hint", card()).map(clean), [EMPTY]);
  assert.deepEqual(marked("data-only-credit", card()).map(clean), [ONLY_CREDIT]);
  assert.deepEqual(rows(), []);
});

test("more than ten customers: ten, then Show more; another period starts at ten again", async () => {
  for (let index = 1; index <= 13; index += 1) {
    const id = `c-${index}`;
    await m.db.customers.add({ ...person({ id, name: `Person ${index}` }), shopId });
    await paid(id, 10_000 - index * 100, at("2026-12-19T09:00:00"));
  }
  await open();
  assert.equal(rows().length, 10);
  assert.deepEqual(rows()[0], ["Person 1", "Paid ₵99.00", "Last visit 19/12/2026"]);
  await app.tap("Show more");
  assert.equal(rows().length, 13);
  assert.deepEqual(marked("data-show-more", card()), []);
  await app.tap("This month");
  assert.equal(rows().length, 10);
});

test("Hide amounts: dots for the money, no amount anywhere; names and dates stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  assert.deepEqual(rows(), TODAY.map(([name, , visit]) => [name, "Paid ₵ ••••", visit]));
  assert.deepEqual(marked("data-amounts-hidden", card()).map(clean), ["Amounts are hidden"]);
  assert.deepEqual(marked("data-bar", card()), []);
  assert.doesNotMatch(app.text(), /₵\d/);
  for (const node of walk(card())) assert.doesNotMatch(String(node.props?.["aria-label"] ?? ""), /\d/);
});

test("no phone number in what the card is given, in the page or in the console", async () => {
  await shop();
  const saved = JSON.stringify([await m.db.customers.toArray(), await m.db.transactions.toArray()]);
  for (const phone of PHONES) assert.ok(saved.includes(phone), `${phone} is in the shop`);
  const logged = [];
  const kept = {};
  for (const name of ["log", "info", "warn", "error", "debug"]) {
    kept[name] = console[name];
    console[name] = (...args) => { logged.push(args.map((arg) => (arg instanceof Error ? arg.stack : JSON.stringify(arg))).join(" ")); };
  }
  let given;
  try {
    await open();
    assert.deepEqual(rows(), TODAY);
    // Every prop of every part of the screen: what the cards are given, and every attribute in the page.
    const seen = new Set();
    given = JSON.stringify([...walk(app.view.tree)].map((node) => node.props), (key, value) => {
      if (value && typeof value === "object") {
        if (seen.has(value)) return undefined;
        seen.add(value);
      }
      return value instanceof Map ? [...value] : value;
    });
  } finally {
    Object.assign(console, kept);
  }
  assert.ok(given.includes("Ama Serwaa") && given.includes("lastVisitAt"), "the card's own data was looked at");
  for (const phone of PHONES) {
    const digits = phone.slice(1);
    assert.equal(given.includes(digits), false, `${phone} in the data or the page`);
    assert.equal(app.text().replace(/\s/g, "").includes(digits), false, `${phone} on the screen`);
    assert.equal(logged.join("\n").includes(digits), false, `${phone} in the console`);
  }
});

test("a removed customer is passed over; a payment that does not add up is left out, and the card says so", async () => {
  await shop();
  await paid("c-gone", 90_000, at("2026-12-19T09:00:00"));
  const warn = console.warn;
  console.warn = () => {};
  try {
    const [{ id }] = await m.db.customers.toArray();
    await paid(id, -5, at("2026-12-19T09:01:00"));
    await m.db.transactions.add({ ...sale({ amountPesewas: 900, createdAt: at("2026-12-19T09:02:00") }), id: "bad", shopId, type: "installment_sale", customerId: id, cashReceivedPesewas: 1, creditExtendedPesewas: 1 });
    await open();
    assert.deepEqual(rows(), TODAY);
    assert.deepEqual(marked("data-uncounted", card()).map(clean), ["1 sale is not counted because its amounts do not match.", "1 record is not counted because its amounts do not match."]);
  } finally {
    console.warn = warn;
  }
});

test("the customers are slow, then cannot be read: this card is loading, then says so; the others show", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  const toArray = m.db.customers.toArray;
  let fail;
  const held = new Promise((resolve, reject) => { fail = reject; });
  m.db.customers.toArray = () => held;
  const error = console.error;
  try {
    await goTo(app, "CustomersAndSellers");
    assert.match(clean(card()), /Loading this screen…/);
    assert.match(clean(card()), new RegExp(ONLY_CREDIT));
    assert.match(app.text(), /No money spent in this period\./);
    console.error = () => {};
    fail(new Error("test: the read failed"));
    await app.settle();
    assert.match(clean(card()), /Could not load this\. Try again\./);
    assert.match(app.text(), /No money spent in this period\./);
  } finally {
    console.error = error;
    m.db.customers.toArray = toArray;
  }
});
