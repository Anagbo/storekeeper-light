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
  // Under the headings Name, Paid and Last visit (rules_global.column_headings).
  ["Ama Serwaa", "₵70.00", "19/12/2026"],
  ["Kofi Mensah", "₵30.00", "19/12/2026"]
];

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = () => marked("data-customers-list")[0];
// Every card of the screen, in order (by-age is Who owes you, by how long).
const cards = () => [...walk(app.view.tree)].filter((node) => typeof node.type === "string")
  .map((node) => node.props?.["data-owed-age-list"] ?? node.props?.["data-customers-list"] ?? node.props?.["data-money-card"]).filter(Boolean);
// The last visit is a column of its own from 1024px; below that it stands under the name, with its words (column_headings
// point 10).
const rows = () => marked("data-customers-row", card()).map((row) => [
  ...[...marked("data-row-name", row), ...marked("data-row-fact", row)].map(clean),
  ...marked("data-last-visit", row).map((line) => clean(line).replace(/^Last visit /, ""))
]);

async function open(options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "CustomersAndSellers");
  assert.equal(app.route, "CustomersAndSellers");
}

for (const width of [340, 1280]) {
  test(`${width}px: name, what was paid and the last visit, after who owes you`, async () => {
    await shop();
    await open({ width });
    assert.equal(clean([...walk(card())].find((node) => node.type === "h2")), "Customers who paid you most");
    assert.deepEqual(rows(), TODAY);
    // The line about who is listed stands directly under the title.
    const parts = [...walk(card())].filter((node) => node.type === "h2" || node.type === "p" || node.type === "table").map((node) => (node.type === "table" ? "rows" : clean(node)));
    assert.deepEqual(parts, ["Customers who paid you most", ONLY_CREDIT, "rows"]);
    assert.deepEqual(cards(), ["by-age", "paid-most", "spending"], "one seller only: no sellers card");
    assert.deepEqual(marked("data-what-sells-list"), []);
    assert.deepEqual(marked("data-bar", card()), []);
  });
}

for (const [width, heads, lines] of [
  [340, ["Name", "Paid"], ["Last visit 19/12/2026", "Last visit 19/12/2026"]],
  [1000, ["Name", "Paid"], ["Last visit 19/12/2026", "Last visit 19/12/2026"]],
  [1024, ["Name", "Paid", "Last visit"], []]
]) {
  test(`${width}px: the headings ${heads.join(", ")}`, async () => {
    await shop();
    await open({ width });
    assert.deepEqual([...walk(card())].filter((node) => node.type === "th" && node.props.scope === "col").map(clean), heads);
    assert.deepEqual(marked("data-last-visit", card()).map(clean), lines);
    // In the helper line of its strip.
    const helpers = marked("data-strip-helper", card());
    assert.deepEqual(helpers.map(clean), lines);
    for (const line of helpers) assert.match(line.props.className, /\btext-helper\b/, "the 13px helper");
  });
}

test("another period: only what was paid in it, with the last visit in it", async () => {
  await shop();
  await m.db.customers.add({ ...person({ id: "c-old", name: "Old debt" }), shopId });
  await paid("c-old", 9_900, at("2026-12-02T12:00:00"));
  await open();
  assert.deepEqual(rows(), TODAY);
  await app.tap("This month");
  assert.deepEqual(rows(), [["Old debt", "₵99.00", "02/12/2026"], ...TODAY]);
});

test("nothing paid by a customer: one line, and who is listed still shows", async () => {
  await m.sales.recordCashSale({ amountPesewas: 50_000, now: at("2026-12-19T09:55:00") });
  await creditSale("Esi", PHONES[2], 8_000, 0, "2026-12-19T09:40:00");
  await open();
  assert.deepEqual(marked("data-empty-hint", card()).map(clean), [EMPTY]);
  assert.deepEqual(marked("data-only-credit", card()).map(clean), [ONLY_CREDIT]);
  assert.deepEqual(rows(), []);
});

test("more than ten customers: five, then five more; another period starts at five again", async () => {
  for (let index = 1; index <= 13; index += 1) {
    const id = `c-${index}`;
    await m.db.customers.add({ ...person({ id, name: `Person ${index}` }), shopId });
    await paid(id, 10_000 - index * 100, at("2026-12-19T09:00:00"));
  }
  await open();
  assert.equal(rows().length, 5);
  assert.deepEqual(rows()[0], ["Person 1", "₵99.00", "19/12/2026"]);
  await app.tap("Show more");
  assert.equal(rows().length, 10);
  await app.tap("Show more");
  assert.equal(rows().length, 13);
  assert.deepEqual(marked("data-show-more", card()), []);
  await app.tap("This month");
  assert.equal(rows().length, 5);
});

test("Hide amounts: dots for the money, no amount anywhere; names and dates stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  assert.deepEqual(rows(), TODAY.map(([name, , visit]) => [name, "₵ ••••", visit]));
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

// Every way the screen could ask for transactions, and the customers, while `run` runs.
async function readsDuring(run) {
  const { transactions, customers } = m.db;
  const kept = [transactions.where, transactions.toArray, customers.toArray];
  const reads = { periods: [], others: [], customers: 0 };
  transactions.where = (index) => {
    const clause = kept[0].call(transactions, index);
    if (index !== "createdAt") {
      if (index !== "type") reads.others.push(index);
      return clause;
    }
    return { between: (start, ...rest) => { reads.periods.push(start); return clause.between(start, ...rest); } };
  };
  transactions.toArray = () => { reads.others.push("all"); return kept[1].call(transactions); };
  customers.toArray = () => { reads.customers += 1; return kept[2].call(customers); };
  try {
    await run();
  } finally {
    [transactions.where, transactions.toArray, customers.toArray] = kept;
  }
  reads.periods.sort((a, b) => a - b);
  return reads;
}

// A second and third seller, so the sellers card shows too.
async function withSellers() {
  await shop();
  await m.db.syncState.put({ key: "staffNames", staff: [{ userId: "s-kofi", name: "Seller Kofi" }, { userId: "s-ama", name: "Seller Ama" }] });
  for (const [id, soldBy] of [["sold-1", "s-kofi"], ["sold-2", "s-ama"]]) {
    await m.db.transactions.add({ ...sale({ amountPesewas: 700, createdAt: at("2026-12-19T09:00:00") }), id, shopId, soldBy });
  }
}

test("the three cards share one read of the period", async () => {
  await withSellers();
  await open();
  const reads = await readsDuring(() => app.tap("This month"));
  // The month once for the three cards, and the period before once (for the spending card).
  assert.deepEqual(reads, { periods: [at("2026-11-01T00:00:00"), at("2026-12-01T00:00:00")], others: [], customers: 1 });
  assert.deepEqual(cards(), ["by-age", "paid-most", "sellers", "spending"], "the order of the cards");
  assert.deepEqual(rows(), TODAY);
});

// The gates of the route are in moreDetails and ownerLockApp. Here: nothing of this card is read either.
for (const who of ["a salesperson", "a locked phone", "another seller chosen"]) {
  test(`${who}: the screen is not reached, and no customer and no period is read`, async () => {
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
    assert.deepEqual([reads.periods, reads.customers], [[], 0]);
    assert.doesNotMatch(app.text(), /Customers who paid you most|Ama Serwaa/);
  });
}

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
