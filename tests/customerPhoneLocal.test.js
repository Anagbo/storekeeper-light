import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { phoneForField } from "../src/lib/phoneNumber.js";
import { matchesSearch } from "../src/lib/phoneSearch.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// rules_global.small_fixes_221 point 3: a form field shows a saved customer number in the country's local
// form. What is stored does not change, and saving an untouched field writes no phone at all.
const STORED = "233241234567";
const LOCAL = "0241234567";

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
});

const elements = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const form = (app) => elements(app).find((node) => node.type === "form" && node.props["data-customer-form"] !== undefined);
const phoneField = (app) => elements(app).find((node) => node.type === "input" && node.props.type === "tel");

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function type(app, value) {
  phoneField(app).props.onChange({ target: { value } });
  await app.settle();
}
async function save(app) {
  form(app).props.onSubmit({ preventDefault() {} });
  await settled(app);
  await settled(app);
}
// A person who owes, whose number is stored in the international form without the plus.
async function seedPerson() {
  const { customer, debt } = await m.debtLedger.recordManualDebt({ name: "Ama", amountPesewas: 500 });
  await m.db.customers.update(customer.id, { phone: STORED });
  await m.db.debts.update(debt.id, { phone: STORED, customer_phone: STORED });
  await m.db.outbox.clear();
  return { customerId: customer.id, customerName: customer.name, debtId: debt.id };
}
const storedPhone = async (person) => (await m.db.customers.get(person.customerId)).phone;
const phoneWrites = async () => (await m.db.outbox.toArray()).filter((row) => row.fields?.includes("phone")).length;
async function editContact(person) {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await goTo(app, "DebtorDetail", { ...person, editContact: true });
  await settled(app);
  return app;
}

test("the local form comes from the country's settings, for both countries", () => {
  for (const saved of ["+233241234567", STORED, "024 123 4567", LOCAL]) assert.equal(phoneForField(saved, "GH"), LOCAL, saved);
  assert.equal(phoneForField("+2348031234567", "NG"), "08031234567");
  assert.equal(phoneForField("12345", "GH"), "12345", "a number that fails the rule shows as saved");
  assert.equal(phoneForField("", "GH"), "");
});

test("Edit contact: the field shows the local form, and saving it untouched leaves the stored number as it is", async () => {
  const person = await seedPerson();
  const app = await editContact(person);
  assert.equal(phoneField(app).props.value, LOCAL);
  await save(app);
  assert.equal(form(app), undefined, "saved and closed");
  assert.equal(await storedPhone(person), STORED);
  assert.equal((await m.db.debts.get(person.debtId)).phone, STORED, "the open debt keeps it too");
  assert.equal(await phoneWrites(), 0, "no phone is sent");
  // The person is still found by either way of typing the number.
  for (const query of [LOCAL, STORED]) assert.equal(matchesSearch(query, "Ama", await storedPhone(person), "GH"), true, query);
  app.unmount();
});

test("Edit contact: a number typed in the field is saved as before", async () => {
  const person = await seedPerson();
  const app = await editContact(person);
  await type(app, "0209998887");
  await save(app);
  assert.equal(await storedPhone(person), "+233209998887");
  app.unmount();
});

test("wide Customers pane: after a save, typing the first number back saves it", async () => {
  const person = await seedPerson();
  const app = await openAs(m, shopId, "owner", { width: 1280 });
  app.restoreConsole();
  await goTo(app, "Customers");
  await settled(app);
  elements(app).find((node) => node.type === "button" && /Ama/.test(textOf(node))).props.onClick();
  await settled(app);
  assert.equal(phoneField(app).props.value, LOCAL);
  await type(app, "0209998887");
  await save(app);
  assert.equal(await storedPhone(person), "+233209998887");
  await type(app, LOCAL);
  await save(app);
  assert.equal(await storedPhone(person), "+233241234567");
  app.unmount();
});

test("MoMo payment: the saved number shows in the local form; a typed one comes back as typed", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await goTo(app, "MoMoPayment", { amountPesewas: 500, customer: { name: "Ama", phone: STORED } });
  await settled(app);
  assert.equal(phoneField(app).props.value, LOCAL);
  await goTo(app, "Home");
  await goTo(app, "MoMoPayment", { amountPesewas: 500, customer: { name: "Ama", phone: STORED }, requestPhone: "+233 20" });
  await settled(app);
  assert.equal(phoneField(app).props.value, "+233 20");
  app.unmount();
});
