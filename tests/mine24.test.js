import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { screenMoney } from "./helpers/money.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { becomeRole, freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// 24 "Mine" and "Sold by {name}" (approved 5 Dec 2026): on a shared phone Mine is the chosen seller's
// records (soldBy), on any other phone the signed-in person's (soldBy, else actorId). Money in, the
// tiles and the wide totals follow it. Tags only on a shared phone.
const KOFI = { userId: "c3", name: "Kofi", pinSet: false };
const AMA = { userId: "c4", name: "Ama", pinSet: false };
let m;
let shopId;
let app;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  await m.preferences.saveHideAmounts(false);
});
afterEach(() => {
  app?.restoreConsole();
  app = null;
  m.sellingAs.resetSellingAs();
});

const all = (tree, match) => [...walk(tree)].filter((node) => node.props && match(node));
const first = (tree, match) => all(tree, match)[0];
const summary = (kind) => textOf(first(app.view.tree, (n) => n.props["data-summary"] === kind));
const tags = () => all(app.view.tree, (n) => n.type === "span" && n.props["data-sold-by"] !== undefined).map(textOf);
// A row is the list item (layout_v2 point 11, V2-4: a cash sale's row is a list item holding one button).
const phoneRows = () => all(app.view.tree, (n) => n.props.role === "listitem").map((row) => ({
  amount: textOf(first(row, (n) => n.props["data-row-amount"] !== undefined)),
  tag: all(row, (n) => n.type === "span" && n.props["data-sold-by"] !== undefined).map(textOf)[0] ?? null
}));
const amounts = () => phoneRows().map((row) => row.amount).sort();
const plus = (pesewas) => `+${screenMoney(pesewas)}`;
const selected = () => all(app.view.tree, (n) => n.props.selected === true && n.props.kind === "view").map(textOf);

async function sale(amountPesewas, changes = null) {
  const record = await m.sales.recordCashSale({ amountPesewas, cashReceivedPesewas: amountPesewas });
  if (changes) await m.db.transactions.update(record.id, changes);
  return record;
}

const share = () => m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [KOFI, AMA] });
const choose = (seller) => m.sellingAs.chooseSeller(seller, shopId);

// A shared phone's day: Kofi 10.00, Ama 20.00, one id no longer listed 40.00, one without soldBy 80.00,
// and money spent 5.00.
async function sharedDay(role) {
  // The owner's spending, made before the phone is the role under test.
  await m.suppliers.recordExpense({ amountPesewas: 500, paidAmountPesewas: 500, category: "transport", paidWith: "cash" });
  await becomeRole(m, shopId, role);
  await sale(8000);
  await share();
  choose(KOFI);
  await sale(1000);
  choose(AMA);
  await sale(2000);
  await sale(4000, { soldBy: "gone" });
  m.sellingAs.resetSellingAs();
}

async function open(role, width) {
  app = await openAs(m, shopId, role, { width });
  await goTo(app, "TodaysTransactions");
}

test("24 shared phone: Mine shows the chosen seller's records, and Money in follows it", async () => {
  await sharedDay("salesperson");
  choose(KOFI);
  await open("salesperson");
  assert.match(summary("money-in"), new RegExp(screenMoney(15000).replace(".", "\\.")));
  assert.equal(phoneRows().length, 4);
  await app.tap("Mine");
  assert.deepEqual(selected(), ["Mine"]);
  assert.deepEqual(phoneRows(), [{ amount: plus(1000), tag: "Sold by Kofi" }]);
  assert.ok(summary("money-in").includes(screenMoney(1000)));
  assert.ok(summary("given-on-credit").includes(screenMoney(0)));
  // Another person takes over: Mine is now theirs.
  choose(AMA);
  await app.settle();
  assert.deepEqual(amounts(), [plus(2000)]);
  assert.ok(summary("money-in").includes(screenMoney(2000)));
  await app.tap("All");
  assert.equal(phoneRows().length, 4);
  assert.ok(summary("money-in").includes(screenMoney(15000)));
});

test("24 shared phone: Mine with nobody chosen asks \"Who is selling?\" first; closed, All stays", async () => {
  await sharedDay("salesperson");
  await open("salesperson");
  await app.tap("Mine");
  assert.match(app.text(), /Who is selling\?/);
  m.sellingAs.closeWhoIsSelling();
  await app.settle();
  assert.deepEqual(selected(), ["All"]);
  assert.equal(phoneRows().length, 4);
  await app.tap("Mine");
  choose(KOFI);
  await app.settle();
  assert.deepEqual(selected(), ["Mine"]);
  assert.deepEqual(amounts(), [plus(1000)]);
});

test("24 shared phone: tags only for a listed soldBy; none on a record without it or an unknown id", async () => {
  await sharedDay("salesperson");
  await open("salesperson");
  const byAmount = Object.fromEntries(phoneRows().map((row) => [row.amount, row.tag]));
  assert.deepEqual(byAmount, { [plus(8000)]: null, [plus(1000)]: "Sold by Kofi", [plus(2000)]: "Sold by Ama", [plus(4000)]: null });
});

test("24 shared phone: a debt payment row carries the tag too", async () => {
  await becomeRole(m, shopId, "salesperson");
  await share();
  choose(KOFI);
  await m.debts.recordCreditSale({ amountPesewas: 900, name: "juju", note: "Sale" });
  const [debt] = await m.db.debts.toArray();
  choose(AMA);
  await m.debts.recordDebtCollection({ debtId: debt.id, parts: [{ paymentMethod: "cash", amountPesewas: 300 }] });
  await open("salesperson");
  assert.deepEqual(phoneRows(), [{ amount: plus(300), tag: "Sold by Ama" }, { amount: screenMoney(900), tag: "Sold by Kofi" }]);
});

test("24 normal phone: Mine is soldBy, or actorId when soldBy is empty; no tags", async () => {
  await becomeRole(m, shopId, "salesperson");
  await sale(1000);
  await sale(2000, { actorId: "u-2" });
  await sale(4000, { actorId: "u-2", soldBy: "u-1" });
  await sale(8000, { soldBy: "u-2" });
  await open("salesperson");
  assert.deepEqual(tags(), []);
  await app.tap("Mine");
  assert.doesNotMatch(app.text(), /Who is selling\?/);
  assert.deepEqual(amounts(), [plus(1000), plus(4000)].sort());
  assert.ok(summary("money-in").includes(screenMoney(5000)));
  assert.deepEqual(tags(), []);
});

test("24: a salesperson's Mine is still only today", async () => {
  await becomeRole(m, shopId, "salesperson");
  await sale(1000);
  await sale(2000, { createdAt: Date.now() - 2 * 86_400_000 });
  await open("salesperson");
  await app.tap("Mine");
  assert.deepEqual(amounts(), [plus(1000)]);
  assert.ok(summary("money-in").includes(screenMoney(1000)));
});

test("24: a sale someone else reversed leaves Mine's money too; its row stays, marked Undone and with no plus", async () => {
  await becomeRole(m, shopId, "salesperson");
  const record = await sale(1000);
  await sale(2000);
  await m.db.transactions.add({ id: "rev-1", type: "income_reversal", reversalOfTransactionId: record.id, amountPesewas: 1000, createdAt: Date.now(), actorId: "u-2" });
  await open("salesperson");
  await app.tap("Mine");
  assert.deepEqual(amounts(), [plus(2000), screenMoney(1000)]);
  assert.deepEqual(all(app.view.tree, (n) => n.type === "span" && n.props["data-chip"] === "undone").map(textOf), ["Undone"]);
  assert.ok(summary("money-in").includes(screenMoney(2000)));
});

test("24 with the right to see spending: All is the whole day with Spent as before; Mine on a shared phone leaves spending out", async () => {
  await sharedDay("salesperson");
  choose(KOFI);
  await open("sellerWithEveryRight");
  assert.deepEqual(selected(), ["All"]);
  assert.equal(phoneRows().length, 5);
  assert.ok(summary("money-in").includes(screenMoney(15000)));
  assert.ok(summary("spent").includes(screenMoney(500)));
  for (const label of ["Sold", "Spent", "Credit", "Mine"]) assert.ok(has(app, label), label);
  await app.tap("Spent");
  assert.ok(summary("money-in").includes(screenMoney(15000)), "the other filters leave the tiles alone");
  await app.tap("Mine");
  assert.deepEqual(amounts(), [plus(1000)]);
  assert.ok(summary("spent").includes(screenMoney(0)));
});

test("24 wide: the cards and Total today follow Mine, and the tag is in the What cell", async () => {
  await sharedDay("salesperson");
  choose(KOFI);
  await open("salesperson", 1280);
  assert.equal(tags().length, 2);
  await app.tap("Mine");
  assert.deepEqual(tags(), ["Sold by Kofi"]);
  assert.ok(summary("money-in").includes(screenMoney(1000)));
  const total = first(app.view.tree, (n) => n.props["data-cell"] === "total-money-in");
  assert.equal(textOf(total), screenMoney(1000));
});
