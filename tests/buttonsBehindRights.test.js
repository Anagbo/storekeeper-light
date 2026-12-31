import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs, refusesSave } from "./helpers/roleApp.js";

// rules_global.view_only_owner: every button that changes something asks its right, and the save asks it once more. Without
// the right the button is not on the screen (never grey). For an owner and a salesperson nothing changes: with the real
// lists they hold the right of every button they had.
const contract = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));
const ALL = contract.capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));
// The free plan of an owner, as in tests/costWarningList.test.js, without the two new rights that it lacks.
const FREE = allBut("view_reports", "view_profit", "set_costs", "choose_palette", "choose_export_look", "view_changes", "manage_viewers");
const PHONE = "0244123456";

let m;
let shopId;
let app;

beforeEach(async () => { ({ m, shopId } = await freshShop()); });
afterEach(() => app?.restoreConsole());

const setRights = (role, capabilities) => m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities, limits: {}, planId: "test" }, { replace: true });
async function open(role, capabilities, options) {
  app = await openAs(m, shopId, role, options);
  await setRights(role, capabilities);
  await app.settle();
}

// Every button and link on the screen, by its name.
const names = () => [...walk(app.view.tree)].filter((node) => node.type === "button" || (node.type === "a" && node.props?.href)).map((node) => String(node.props?.["aria-label"] ?? textOf(node)).trim());
const shows = (pattern) => names().some((name) => pattern.test(name));

// Seeded as the owner: an item, Ama who owes GH₵ 50 (with a phone), Kofi who owes GH₵ 20 (without), a supplier who is owed.
async function seed() {
  await m.products.createProduct({ name: "Rice", price: "10", stock: { trackStock: true, unit: "piece", lowStockAtMilli: 10_000, countedQuantityMilli: 8_000 } });
  const ama = await m.debts.recordCreditSale({ amountPesewas: 5_000, name: "Ama", phone: PHONE });
  const kofi = await m.debts.recordCreditSale({ amountPesewas: 2_000, name: "Kofi" });
  await m.suppliers.recordExpense({ amountPesewas: 9_000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Mensah", phone: PHONE } });
  const [rice] = await m.db.products.toArray();
  const people = await m.db.customers.toArray();
  const debts = await m.db.debts.toArray();
  const person = (name) => {
    const { id } = people.find((entry) => entry.name === name);
    return { customerId: id, customerName: name, debtId: debts.find((debt) => debt.customerId === id).id };
  };
  return { ama, kofi, rice, debtorAma: person("Ama"), debtorKofi: person("Kofi") };
}

// The rights of ITEM 4, and who had these buttons before.
const EVERYONE = ["sell", "take_debt_payment", "manage_customers", "receive_stock", "view_items", "view_owed", "view_today"];
const OWNERS = ["record_expenses", "upload_stock", "view_suppliers"];

test("the real lists: owner and salesperson hold the right of every button they had, on each plan", () => {
  for (const [plan, { capabilities }] of Object.entries({ ...contract.plans, free: { capabilities: FREE } })) {
    const inPlan = (names) => (capabilities === "all" ? names : names.filter((name) => capabilities.includes(name)));
    for (const name of [...EVERYONE, ...OWNERS]) assert.ok(inPlan(ALL).includes(name), `owner, ${plan}: ${name}`);
    for (const name of EVERYONE) assert.ok(inPlan(contract.roles.salesperson).includes(name), `salesperson, ${plan}: ${name}`);
  }
  // Add costs is on My money, which a plan without set_costs (free) does not open either.
  assert.ok(ALL.includes("set_costs"));
  assert.equal(FREE.includes("view_reports"), false);
  // A salesperson never had these.
  for (const name of [...OWNERS, "set_costs"]) assert.equal(contract.roles.salesperson.includes(name), false, name);
});

test("the saves ask the right: sale, credit sale, debt payment, customer, contact, signature, reminder", async () => {
  const { debtorAma: ama } = await seed();
  const saves = {
    "cash sale": ["sell", () => m.sales.recordCashSale({ amountPesewas: 500 })],
    "credit sale": ["sell", () => m.debts.recordCreditSale({ amountPesewas: 500, name: "Esi" })],
    "debt payment": ["take_debt_payment", () => m.debts.recordDebtCollection({ debtId: ama.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 100 }] })],
    reminder: ["take_debt_payment", () => m.reminders.recordReminderSent({ customerId: ama.customerId, customerName: "Ama" })],
    customer: ["manage_customers", () => m.customers.saveCustomer({ name: "Esi" })],
    contact: ["manage_customers", () => m.customerContact.saveCustomerContact({ customerId: ama.customerId, name: "Ama B", phone: PHONE })],
    signature: ["manage_customers", () => m.signatures.attachSignature({ targetType: "debt", targetId: ama.debtId, strokes: [[[0.1, 0.1], [0.5, 0.5], [0.9, 0.2]]] })]
  };
  for (const [name, [right, save]] of Object.entries(saves)) {
    await setRights("owner", allBut(right));
    await refusesSave(m, save, name);
  }
  // The rights a salesperson has are enough for each of them.
  await setRights("salesperson", contract.roles.salesperson);
  for (const [, save] of Object.values(saves)) await save();
});

// screen: where it is. button: its name there. right: the one right without which it is gone.
const PLACES = [
  { name: "Home, Collect", at: () => app.toHome(), button: /^Collect/, right: "take_debt_payment" },
  { name: "Home, WhatsApp", at: () => app.toHome(), button: /^WhatsApp /, right: "take_debt_payment" },
  { name: "Home, See low stock", at: () => app.toHome(), button: /low stock/i, right: "view_items" },
  { name: "Home, people who owe", at: () => app.toHome(), button: /Ama/, right: "view_owed" },
  { name: "Home, today's transactions", at: () => app.toHome(), button: /transactions/i, right: "view_today" },
  { name: "Owed, Collect", at: () => goTo(app, "PeopleWhoOweYou"), button: /^Collect/, right: "take_debt_payment" },
  { name: "Owed, WhatsApp", at: () => goTo(app, "PeopleWhoOweYou"), button: /^WhatsApp /, right: "take_debt_payment" },
  { name: "Owed, Add contact", at: () => goTo(app, "PeopleWhoOweYou"), button: /^Add phone or WhatsApp contact/, right: "manage_customers" },
  { name: "a debtor, Collect", at: ({ debtorAma }) => goTo(app, "DebtorDetail", debtorAma), button: /^Collect/, right: "take_debt_payment" },
  { name: "a debtor, WhatsApp", at: ({ debtorAma }) => goTo(app, "DebtorDetail", debtorAma), button: /WhatsApp|remind/i, right: "take_debt_payment" },
  { name: "a debtor, Edit contact", at: ({ debtorAma }) => goTo(app, "DebtorDetail", debtorAma), button: /Edit/, right: "manage_customers" },
  { name: "Items, Stock arrived", at: () => goTo(app, "MyItems"), button: /^Stock arrived$/, right: "receive_stock" },
  { name: "Suppliers, Pay", at: () => goTo(app, "YouOweSuppliers"), button: /^Pay/, right: "record_expenses" },
  { name: "Stock arrived, Upload stock", at: () => goTo(app, "StockArrived"), button: /^Upload stock$/, right: "upload_stock" },
  { name: "My money, suppliers", at: () => goTo(app, "MyMoney"), button: /See list/, right: "view_suppliers" }
];

for (const { name, at, button, right } of PLACES) {
  test(`${name}: there with ${right}, gone without it`, async () => {
    const seeded = await seed();
    await open("owner", ALL);
    await at(seeded);
    assert.ok(shows(button), `with every right: ${names().join(" | ")}`);
    await open("owner", allBut(right));
    await at(seeded);
    assert.equal(shows(button), false, `without ${right}: ${names().join(" | ")}`);
    assert.deepEqual(app.errors, []);
  });
}

test("Upload stock is a right of its own: with it and without edit_items the button is there", async () => {
  await seed();
  await open("owner", allBut("edit_items"));
  await goTo(app, "StockArrived");
  assert.ok(shows(/^Upload stock$/));
  await app.phoneBack();
  await goTo(app, "UploadStock");
  assert.equal(app.route, "UploadStock");
});

test("the person who may only look: Call stays on a debtor and in Owed, and nothing beside it is grey", async () => {
  const { debtorAma } = await seed();
  await open("viewer", contract.roles.viewer);
  // His own Home (ViewerHome.jsx) names nobody who owes: Owed by its tab.
  await app.toHome();
  assert.equal(shows(/^Call|Collect|WhatsApp|remind|Sell/i), false, names().join(" | "));
  for (const go of [() => app.tap("Debtors"), () => goTo(app, "DebtorDetail", debtorAma)]) {
    await go();
    assert.ok(shows(/^Call/), names().join(" | "));
    // The card of a sale opens the sale (returns, run 2) and says "Signature, Not signed": a fact, not the button.
    assert.equal(shows(/Collect|WhatsApp|remind|contact|Get signature|Sell/i), false, names().join(" | "));
    assert.deepEqual([...walk(app.view.tree)].filter((node) => node.type === "button" && node.props.disabled).map(textOf), []);
  }
  await goTo(app, "MyItems");
  assert.equal(shows(/Stock arrived|Count|New item|Upload|starter/i), false, names().join(" | "));
  assert.doesNotMatch(app.text(), /Ask your owner/);
  assert.equal([...walk(app.view.tree)].some((node) => node.props?.["data-stock-buttons"] !== undefined), false, "no empty bar");
});
