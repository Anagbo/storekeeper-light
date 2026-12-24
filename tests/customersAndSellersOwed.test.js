import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { debt, openingCredit, person } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// The card Who owes you, by how long (rules_global.group_c point 5) on the real PosApp, with records the app's own
// saves write. The clock stands at Saturday 19 December 2026, 10:15:30. The signed-in owner is u-1.
const NOW = "2026-12-19T10:15:30";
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
const creditSale = (name, phone, amountPesewas, day, more = {}) => m.debts.recordCreditSale({ name, phone, amountPesewas, now: at(`${day}T09:00:00`), ...more });

// By hand, on 19 December. Ama: 100.00 in August and 40.00 on Thursday, 70.00 paid, so 30.00 of August is left.
// Kofi: 50.00 on 1 December. Esi: 80.00 on 1 November. Yaw: 90.00 on 2 November. Efua paid everything.
async function shop() {
  const ama = await creditSale("Ama Serwaa", PHONES[0], 10_000, "2026-08-10");
  await creditSale("Ama Serwaa", PHONES[0], 4_000, "2026-12-17", { customerId: ama.customerId });
  await m.debts.recordDebtCollection({ debtId: ama.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 7_000 }], now: at("2026-12-18T09:00:00") });
  await creditSale("kofi mensah", PHONES[1], 5_000, "2026-12-01");
  await creditSale("Esi", PHONES[2], 8_000, "2026-11-01");
  await creditSale("Yaw", "", 9_000, "2026-11-02");
  const efua = await creditSale("Efua", "", 600, "2026-11-02");
  await m.debts.recordDebtCollection({ debtId: efua.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 600 }], now: at("2026-11-03T09:00:00") });
}
// Under the headings Name, Owing since and Amount (rules_global.column_headings): the rows have the values only.
const BANDS = [
  ["More than 90 days", "₵30.00", ["Ama Serwaa", "10/08/2026", "₵30.00"]],
  ["31 to 90 days", "₵170.00", ["Yaw", "02/11/2026", "₵90.00"], ["Esi", "01/11/2026", "₵80.00"]],
  ["8 to 30 days", "₵50.00", ["Kofi Mensah", "01/12/2026", "₵50.00"]],
  ["7 days or less", "₵40.00", ["Ama Serwaa", "17/12/2026", "₵40.00"]]
];

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = () => marked("data-owed-age-list")[0];
const total = () => marked("data-owed-age-total", card()).map(clean);
const people = (tree = card()) => marked("data-owed-age-row", tree).map((row) => [...marked("data-row-name", row), ...marked("data-row-fact", row)].map(clean));
const bands = () => marked("data-owed-age-group", card()).map((group) => {
  const heading = [...walk(group)].find((node) => node.type === "h3");
  const amount = clean(marked("data-band-total", heading)[0]);
  // The people of a group are the part of the table after its heading.
  const own = marked("data-owed-age-people", card()).filter((part) => part.props["data-owed-age-people"] === group.props["data-owed-age-group"]);
  return [clean(heading).slice(0, -amount.length).trim(), amount, ...own.flatMap(people)];
});

async function open(options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "CustomersAndSellers");
  assert.equal(app.route, "CustomersAndSellers");
}

// Many people who owe, biggest first: person n owes 100.00 less n cedis, since `day`.
async function owing(count, day, from = 1) {
  for (let index = from; index < from + count; index += 1) {
    const who = person({ id: `c-${index}`, name: `Person ${index}` });
    const owed = debt({ id: `d-${index}`, amountPesewas: 10_000 - index * 100, createdAt: at(`${day}T09:00:00`) }, who);
    await m.db.customers.add({ ...who, shopId });
    await m.db.debts.add({ ...owed, shopId });
    await m.db.transactions.add({ ...openingCredit(owed), shopId });
  }
}

for (const width of [340, 1280]) {
  test(`${width}px: first on the screen: the total, the bands from the oldest, each person with their part in every band they owe in`, async () => {
    await shop();
    await open({ width });
    const parts = [...walk(card())].filter((node) => ["h2", "p", "h3"].includes(node.type)).map(clean);
    assert.deepEqual(parts.slice(0, 3), ["Who owes you, by how long", "Payments clear the oldest credit first.", "Still owed to you now ₵290.00"]);
    assert.deepEqual(bands(), BANDS);
    const cards = [...walk(app.view.tree)].filter((node) => typeof node.type === "string")
      .map((node) => node.props?.["data-owed-age-list"] ?? node.props?.["data-customers-list"] ?? node.props?.["data-money-card"]).filter(Boolean);
    assert.equal(cards[0], "by-age");
    assert.deepEqual([...marked("data-bar", card()), ...marked("data-no-date", card())], []);
    assert.doesNotMatch(clean(card()), /has no date|not counted/);
    // Nothing to tap: no Collect, WhatsApp or Call, and no link.
    assert.deepEqual([...walk(card())].filter((node) => node.type === "button" || node.type === "a"), []);
  });
}

test("the total is the Still owed to you now of the Owed screen", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  await goTo(app, "PeopleWhoOweYou");
  assert.deepEqual(marked("data-owed-total").map(clean), ["₵290.00"]);
  app.unmount();
  app.restoreConsole();
  await open();
  assert.deepEqual(total(), ["Still owed to you now ₵290.00"]);
});

test("no one owes: one line, the line about payments stays, no bands", async () => {
  await m.sales.recordCashSale({ amountPesewas: 50_000, now: at("2026-12-19T09:55:00") });
  await open();
  assert.deepEqual(marked("data-empty-hint", card()).map(clean), ["No one owes you right now."]);
  assert.deepEqual(marked("data-oldest-first", card()).map(clean), ["Payments clear the oldest credit first."]);
  assert.deepEqual([total(), bands()], [[], []]);
});

test("one Show more over all the bands, five at a time; every band and its total show from the start", async () => {
  await owing(8, "2026-08-10");
  await owing(6, "2026-12-17", 9);
  await open();
  const headings = () => bands().map(([name, amount]) => [name, amount]);
  const first = headings();
  assert.deepEqual(first, [["More than 90 days", "₵764.00"], ["31 to 90 days", "₵0.00"], ["8 to 30 days", "₵0.00"], ["7 days or less", "₵531.00"]]);
  assert.deepEqual(bands().map(([, , ...rows]) => rows.length), [5, 0, 0, 0]);
  assert.equal(marked("data-show-more", card()).length, 1);
  assert.deepEqual(people().at(-1), ["Person 5", "10/08/2026", "₵95.00"]);
  // Another period does not take the card back to its first page.
  await app.tap("Show more");
  assert.deepEqual(bands().map(([, , ...rows]) => rows.length), [8, 0, 0, 2]);
  await app.tap("Show more");
  assert.deepEqual(bands().map(([, , ...rows]) => rows.length), [8, 0, 0, 6]);
  assert.deepEqual(marked("data-show-more", card()), []);
  await app.tap("This month");
  assert.equal(people().length, 14);
  assert.deepEqual(headings(), first);
});

test("Hide amounts: dots for every amount; bands, names and dates stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  const dots = "₵ ••••";
  assert.deepEqual(total(), [`Still owed to you now ${dots}`]);
  assert.deepEqual(bands(), BANDS.map(([name, , ...rows]) => [name, dots, ...rows.map(([who, since]) => [who, since, dots])]));
  assert.deepEqual(marked("data-amounts-hidden", card()).map(clean), ["Amounts are hidden"]);
  assert.deepEqual(marked("data-bar", card()), []);
  assert.doesNotMatch(app.text(), /₵\d/);
  for (const node of walk(card())) assert.doesNotMatch(String(node.props?.["aria-label"] ?? ""), /\d/);
});

test("no phone number in what the card is given, in the page or in the console", async () => {
  await shop();
  const saved = JSON.stringify([await m.db.customers.toArray(), await m.db.debts.toArray()]);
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
    assert.deepEqual(bands(), BANDS);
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
  assert.ok(given.includes("Ama Serwaa") && given.includes("sinceDay"), "the card's own data was looked at");
  for (const phone of PHONES) {
    const digits = phone.slice(1);
    assert.equal(given.includes(digits), false, `${phone} in the data or the page`);
    assert.equal(app.text().replace(/\s/g, "").includes(digits), false, `${phone} on the screen`);
    assert.equal(logged.join("\n").includes(digits), false, `${phone} in the console`);
  }
});

const NO_DATE = "Some money has no date. It is shown under More than 90 days.";

// A debt with no record behind it: nothing dates the balance.
async function uncovered(id, name, amountPesewas) {
  const who = person({ id: `c-${id}`, name });
  await m.db.customers.add({ ...who, shopId });
  await m.db.debts.add({ ...debt({ id: `d-${id}`, amountPesewas }, who), shopId });
}

test("a balance its records do not cover: in the oldest band with no date, and the card says so", async () => {
  await shop();
  await uncovered("old", "Old Debt", 2_500);
  await open();
  assert.deepEqual(total(), ["Still owed to you now ₵315.00"]);
  assert.deepEqual(bands()[0], ["More than 90 days", "₵55.00", BANDS[0][2], ["Old Debt", "", "₵25.00"]]);
  assert.deepEqual(marked("data-no-date", card()).map(clean), [NO_DATE]);
  assert.doesNotMatch(clean(card()), /not counted/);
});

test("two such people: the line shows once", async () => {
  await shop();
  await uncovered("old", "Old Debt", 2_500);
  await uncovered("older", "Older Debt", 1_000);
  await open();
  assert.deepEqual(total(), ["Still owed to you now ₵325.00"]);
  assert.deepEqual(marked("data-no-date", card()).map(clean), [NO_DATE]);
  assert.equal(clean(card()).split(NO_DATE).length, 2);
});

test("Hide amounts: the no-date line still shows", async () => {
  await shop();
  await uncovered("old", "Old Debt", 2_500);
  await m.preferences.saveHideAmounts(true);
  await open();
  assert.deepEqual(total(), ["Still owed to you now ₵ ••••"]);
  assert.deepEqual(marked("data-no-date", card()).map(clean), [NO_DATE]);
});

// Every way the card could ask for debts, customers and their records, while `run` runs.
async function readsDuring(run) {
  const { transactions, customers, debts } = m.db;
  const kept = [transactions.where, customers.toArray, debts.where];
  const reads = { records: 0, customers: 0, debts: 0 };
  transactions.where = (index) => { if (index === "customerId") reads.records += 1; return kept[0].call(transactions, index); };
  customers.toArray = () => { reads.customers += 1; return kept[1].call(customers); };
  debts.where = (index) => { reads.debts += 1; return kept[2].call(debts, index); };
  try {
    await run();
  } finally {
    [transactions.where, customers.toArray, debts.where] = kept;
  }
  return reads;
}

test("another period changes nothing on the card and reads no debt again", async () => {
  await shop();
  await open();
  const before = marked("data-owed-age-list").map(clean);
  const reads = await readsDuring(async () => {
    await app.tap("This month");
    assert.deepEqual(marked("data-owed-age-list").map(clean), before);
    await app.tap("Today");
  });
  assert.deepEqual([reads.records, reads.debts], [0, 0]);
  assert.deepEqual(bands(), BANDS);
});

test("opening the screen reads the records of the people once", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  const reads = await readsDuring(() => goTo(app, "CustomersAndSellers"));
  assert.deepEqual(bands(), BANDS);
  assert.equal(reads.records, 1);
});

// The gates of the route are in moreDetails and ownerLockApp. Here: nothing of this card is read either.
for (const who of ["a salesperson", "a locked phone", "another seller chosen"]) {
  test(`${who}: the screen is not reached, and nothing of who owes is read`, async () => {
    await shop();
    let options = "salesperson";
    if (who === "a locked phone") {
      await m.ownerLock.loadOwnerLock();
      await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
      await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Owner" });
      await m.loadAuth();
      options = "owner";
    }
    if (who === "another seller chosen") {
      await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [{ userId: "s-kofi", name: "Kofi" }] });
      m.sellingAs.chooseSeller({ userId: "s-kofi", name: "Kofi" }, shopId);
      options = "sellerWithEveryRight";
    }
    app = await openAs(m, shopId, options);
    if (who === "a locked phone") {
      await m.ownerLock.setLockPin("4826");
      await app.settle();
    }
    const reads = await readsDuring(() => goTo(app, "CustomersAndSellers"));
    assert.notEqual(app.route, "CustomersAndSellers");
    assert.equal(card(), undefined);
    assert.deepEqual([reads.records, reads.customers], [0, 0]);
    assert.doesNotMatch(app.text(), /Who owes you, by how long|Owing since/);
  });
}

test("the records are slow, then cannot be read: this card is loading, then says so; the others show", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  const { transaction } = m.db;
  let fail;
  const held = new Promise((resolve, reject) => { fail = reject; });
  // Only this card reads the debts and the records in one read transaction.
  m.db.transaction = function heldRead(mode, ...rest) { return mode === "r" && rest.length === 3 ? held : transaction.call(this, mode, ...rest); };
  const error = console.error;
  try {
    await goTo(app, "CustomersAndSellers");
    assert.match(clean(card()), /Payments clear the oldest credit first\..*Loading this screen…/);
    assert.match(app.text(), /No money spent in this period\./);
    console.error = () => {};
    fail(new Error("test: the read failed"));
    await app.settle();
    assert.match(clean(card()), /Could not load this\. Try again\./);
    assert.deepEqual([total(), bands()], [[], []]);
    assert.match(app.text(), /No money spent in this period\./);
  } finally {
    console.error = error;
    m.db.transaction = transaction;
  }
});
