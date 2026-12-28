import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { formatGhs } from "../src/lib/money.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Customers (screen 94, price levels design section 13): the list of every saved customer and the one customer form,
// on the real app, phone and wide.
const BASE = { id: "level-base", name: null, isBase: true, sort: 0 };
const level = (id, name, sort, more = {}) => ({ id, name, isBase: false, sort, ...more });

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
});

async function seedLevels(...levels) {
  await m.db.priceLevels.bulkAdd(levels.map((entry) => ({ archivedAt: null, createdAt: 1, updatedAt: 1, shopId, ...entry })));
}
const seedShop = () => seedLevels(BASE, level("w", "Wholesale", 1), level("d", "distributor", 2));
async function seedCustomer(id, name, more = {}) {
  await m.db.customers.add({ id, name, nameLower: name.toLowerCase(), phone: "", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 1, updatedAt: 1, shopId, ...more });
}

const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const within = (node, mark) => [...walk(node)].filter((child) => typeof child.type === "string" && child.props?.[mark] !== undefined);
const rows = (app) => marked(app, "data-customer-row");
const rowNames = (app) => rows(app).map((row) => textOf(within(row, "data-customer-name")[0]));
const row = (app, name) => rows(app).find((node) => textOf(within(node, "data-customer-name")[0]) === name);
const tags = (app, name) => [...walk(row(app, name))].filter((node) => node.type?.name === "PriceLevelTag" || node.props?.["data-price-level-tag"] !== undefined)
  .filter((node) => typeof node.type === "string").map((node) => textOf(node).trim());
const owes = (app, name) => within(row(app, name), "data-customer-owes").map((node) => textOf(node));
const choices = (app) => marked(app, "data-price-level-choice");
const form = (app) => marked(app, "data-customer-form")[0];
const search = (app) => nodes(app).find((node) => node.type === "input" && node.props["aria-label"] === m.posText("credit.searchLabel"));

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function open({ role = "owner", width } = {}) {
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await goTo(app, "Customers", width ? { viaSidebar: true } : {});
  await settled(app);
  await settled(app);
  assert.equal(app.route, "Customers");
  return app;
}
async function press(app, node) {
  node.props.onClick({ currentTarget: { focus() {} } });
  await settled(app);
  await settled(app);
}
async function find(app, text) {
  search(app).props.onChange({ target: { value: text } });
  await app.settle();
}
async function tick(app, name) {
  choices(app).find((node) => textOf(node).trim() === name).props.onClick();
  await app.settle();
}
async function saveForm(app) {
  form(app).props.onSubmit({ preventDefault() {} });
  await settled(app);
  await settled(app);
}

test("the list: every saved customer by name, owing or not, a removed one never; five, then Show more", async () => {
  await seedShop();
  for (const name of ["Yaw", "Ama", "Kofi", "Esi", "Abena", "Kwame"]) await seedCustomer(`c-${name}`, name);
  await seedCustomer("c-gone", "Akua", { deletedAt: 5 });
  await m.debtLedger.recordManualDebt({ name: "Zed", amountPesewas: 1234500 });

  const app = await open();
  assert.deepEqual(rowNames(app), ["Abena", "Ama", "Esi", "Kofi", "Kwame"]);
  marked(app, "data-show-more")[0].props.onClick();
  await app.settle();
  assert.deepEqual(rowNames(app), ["Abena", "Ama", "Esi", "Kofi", "Kwame", "Yaw", "Zed"]);
  assert.deepEqual(owes(app, "Zed"), [formatGhs(1234500)]);
  assert.deepEqual(owes(app, "Ama"), []);

  await find(app, "kw");
  assert.deepEqual(rowNames(app), ["Kwame"]);
  await find(app, "nobody");
  assert.deepEqual(rowNames(app), []);
  assert.equal(textOf(marked(app, "data-customers-empty")[0]), "No customers match that search.");
});

test("a customer who never owed is found, edited and given two levels", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama");
  const app = await open();
  assert.deepEqual(tags(app, "Ama"), []);
  await find(app, "am");
  await press(app, row(app, "Ama"));
  assert.match(app.text(), /Contact details for Ama/);
  assert.equal(marked(app, "data-see-details").length, 0, "owes nothing");

  await tick(app, "Wholesale");
  await tick(app, "Distributor");
  assert.match(textOf(marked(app, "data-customer-price-level")[0]), /Sales start at/);
  await saveForm(app);

  assert.equal(form(app), undefined, "Save closes the sheet");
  const saved = await m.db.customers.get("c-ama");
  assert.deepEqual([saved.priceLevelId, saved.allowedPriceLevelIds], ["w", ["w", "d"]]);
  assert.deepEqual(tags(app, "Ama"), ["Wholesale", "Distributor"]);
});

test("a salesperson sees Customers, adds a person, and has no level part", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama", { priceLevelId: "w" });
  const app = await open({ role: "salesperson" });
  assert.deepEqual(tags(app, "Ama"), ["Wholesale"], "the tag is read by everyone");
  await press(app, row(app, "Ama"));
  assert.equal(choices(app).length, 0);
  assert.equal(marked(app, "data-customer-price-level").length, 0);
  await saveForm(app);
  const saved = await m.db.customers.get("c-ama");
  assert.equal(saved.priceLevelId, "w");
  assert.equal("allowedPriceLevelIds" in saved, false);
});

test("a one-level shop: Customers without any level control or tag", async () => {
  await seedLevels(BASE);
  await seedCustomer("c-ama", "Ama");
  const app = await open();
  assert.deepEqual(tags(app, "Ama"), []);
  await press(app, row(app, "Ama"));
  assert.ok(form(app));
  assert.equal(marked(app, "data-customer-price-level").length, 0);
  await saveForm(app);
  const saved = await m.db.customers.get("c-ama");
  assert.equal("priceLevelId" in saved, false);
  assert.equal("allowedPriceLevelIds" in saved, false);
});

test("an empty shop: the approved line and New person; the person added is shown, however far down the names", async () => {
  await seedShop();
  let app = await open();
  assert.equal(textOf(marked(app, "data-customers-empty")[0]), "No customers yet. Add a new person to continue.");
  assert.equal(search(app), undefined);
  assert.equal(textOf(marked(app, "data-new-customer")[0]).replace(/\s+/g, " ").trim(), "+ New person");

  for (const name of ["Abena", "Ama", "Esi", "Kofi", "Kwame", "Yaw"]) await seedCustomer(`c-${name}`, name);
  app = await open();
  await press(app, marked(app, "data-new-customer")[0]);
  const name = nodes(app).find((node) => node.type === "input" && node.props["data-person-name"] !== undefined);
  name.props.onChange({ target: { value: "Zed" } });
  await app.settle();
  await tick(app, "Wholesale");
  nodes(app).filter((node) => node.type === "form").at(-1).props.onSubmit({ preventDefault() {} });
  await settled(app);
  await settled(app);

  assert.equal(marked(app, "data-new-customer-sheet").length, 0);
  assert.ok(rowNames(app).includes("Zed"), rowNames(app).join(", "));
  assert.deepEqual(tags(app, "Zed"), ["Wholesale"]);
});

test("a customer who owes: See details goes to their page, and Back returns to Customers with the search", async () => {
  await seedShop();
  const { customer } = await m.debtLedger.recordManualDebt({ name: "Ama", amountPesewas: 500 });
  await seedCustomer("c-kofi", "Kofi");
  const app = await open();
  await find(app, "am");
  await press(app, row(app, "Ama"));
  const details = marked(app, "data-see-details")[0];
  assert.equal(textOf(details), "See Ama’s details");
  await press(app, details);
  assert.equal(app.route, "DebtorDetail");
  await app.phoneBack();
  await settled(app);
  await settled(app);
  assert.equal(app.route, "Customers");
  assert.equal(form(app), undefined, "the list, not the sheet");
  assert.deepEqual(rowNames(app), ["Ama"]);
  assert.ok(customer.id);
});

test("one back per screen on the phone: the sheet, then the screen", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama");
  const app = await open();
  await press(app, row(app, "Ama"));
  assert.ok(form(app));
  await app.phoneBack();
  await settled(app);
  assert.equal(form(app), undefined);
  assert.equal(app.route, "Customers");
  await app.phoneBack();
  await settled(app);
  assert.notEqual(app.route, "Customers");
});

test("wide: the list and the form side by side, nobody opened by itself; another row drops what was typed", async () => {
  await seedShop();
  await seedCustomer("c-ama", "Ama");
  await seedCustomer("c-kofi", "Kofi");
  const app = await open({ width: 1024 });
  assert.equal(marked(app, "data-customer-detail").length, 0);
  assert.equal(form(app), undefined);

  await press(app, row(app, "Ama"));
  assert.equal(marked(app, "data-customer-detail").length, 1);
  assert.equal(row(app, "Ama").props["aria-current"], "true");
  await tick(app, "Wholesale");
  await press(app, row(app, "Kofi"));
  assert.deepEqual(choices(app).map((node) => node.props["aria-pressed"]), [false, false]);
  await press(app, row(app, "Ama"));
  assert.deepEqual(choices(app).map((node) => node.props["aria-pressed"]), [false, false], "what was not saved is dropped");

  await tick(app, "Distributor");
  await saveForm(app);
  assert.equal((await m.db.customers.get("c-ama")).priceLevelId, "d");
  assert.equal(textOf(marked(app, "data-customer-saved")[0]), "Saved");
  assert.ok(form(app), "the form stays in its pane");
});
