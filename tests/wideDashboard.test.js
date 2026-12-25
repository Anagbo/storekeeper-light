import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordExpense } from "../src/db/suppliers.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { getLayout } from "../src/pos/layout.js";
import { getUrgentCustomerDebts } from "../src/pos/money.js";
import { createPosTransactionRows, describeHomeTableRow } from "../src/pos/transactionFeed.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { screenMoney } from "./helpers/money.js";

// wide_layout.page_types.dashboard, screens "22 Home" (D1; D6 on the rail) and "33 My money" (D7),
// same_as_phone and approved_additions 3 (Collect first: up to two people, most late first, the phone's
// buttons; hidden when nobody owes). Layout only: every phone control is on the wide Home with the same
// label and accessible name, and nothing is stored or computed that the phone does not already have.

globalThis.HTMLElement ??= class {};
globalThis.localStorage ??= (() => {
  const store = new Map();
  return { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key), clear: () => store.clear() };
})();

// Live queries run for real (fake-indexeddb), once per query and deps, as in headerAlwaysVisible.test.js.
let liveResults = new Map();
const realLiveQuery = (deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
};

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  setLiveQuery(realLiveQuery);
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.suppliers, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("hideAmounts", false);
});

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// Three people owe: Sera late 3 days, Amoto late 1 day (both with a number), Kofi due next week; and
// today's sales: a cash sale, a part-paid sale (13.00, 5.00 owed) and money spent.
async function seedOwing() {
  const now = Date.now();
  await recordCreditSale({ name: "Sera", phone: "0241234567", amountPesewas: 2000, dueDate: iso(now - 3 * DAY), now: now - 5 * DAY });
  await recordCreditSale({ name: "Amoto", phone: "0207654321", amountPesewas: 1200, dueDate: iso(now - DAY), now: now - 4 * DAY });
  await recordCreditSale({ name: "Kofi", amountPesewas: 900, dueDate: iso(now + 7 * DAY), now: now - 2 * DAY });
  await seedToday();
}

async function seedToday() {
  await recordCashSale({ amountPesewas: 800 });
  await recordCreditSale({ name: "Yaw", amountPesewas: 1300, initialPaymentPesewas: 800, dueDate: iso(Date.now() + 14 * DAY) });
  await recordExpense({ amountPesewas: 1000, paidAmountPesewas: 1000, category: "transport", paymentMethod: "cash" });
}

// V2-2 (the shell, layout_v2 points 2 and 13): the app opens on Sell at every width; Home is still a screen on
// wide (the sidebar's Home row) and on the phone it is the Money tab root. These checks are about Home, so they
// open the app, confirm it started on Sell, and go to Home the way a person does (app.toHome).
async function open(width) {
  const app = await openPosApp(width === undefined ? {} : { width });
  after(() => app.restoreConsole());
  app.expectAtStart();
  await app.toHome();
  app.expectAtHome();
  return app;
}

for (const width of [768, 1024, 1280]) {
  test(`${width}px: the wide app opens on Sell, and Home is still a screen there (the sidebar's Home row)`, async () => {
    await seedOwing();
    const app = await openPosApp({ width });
    after(() => app.restoreConsole());
    app.expectAtStart(`${width}: opens on Sell`);
    assert.ok(app.sideNav(), `${width}: the wide sidebar or rail, no tab bar`);
    assert.equal(app.tabBar(), null, `${width}: no tab bar on wide`);
    await app.side("Home");
    app.expectAtHome(`${width}: the sidebar's Home row opens Home`);
    assert.ok(homeNode(app), `${width}: Home's content`);
  });
}

const homeNode = (app) => [...walk(app.view.tree)].find((node) => node.type?.name === "Home");
const within = (node, predicate) => [...walk(node)].filter(predicate);
const byData = (node, name) => within(node, (child) => child.props?.[name] !== undefined);
const buttonName = (button) => (button.props["aria-label"] ?? textOf(button)).replace(/\s+/g, " ").trim();
const buttons = (node) => within(node, (child) => child.type === "button");
// Buttons and links (Call is a tel: link).
const controls = (node) => within(node, (child) => child.type === "button" || child.type === "a");
const personRows = (node) => within(node, (child) => child.type?.name === "PersonRow");

test("Home D1 at 1280px: title, Sell and Money spent, Money left on row 1; Owed to you on row 2, the table full width below", async () => {
  await seedOwing();
  const app = await open(1280);
  const home = homeNode(app);
  assert.equal(textOf(within(home, (node) => node.type === "h1")[0]), "Home");
  const row1 = byData(home, "data-home-row-1")[0];
  // wide_v2 HOME ROW (owner 23 Dec 2026): the actions are directly under the title, before the setup card and row 1.
  const actions = byData(home, "data-home-actions")[0];
  assert.match(actions.props.className, /\bgrid-cols-2\b/, "Sell and Money spent are the same width");
  const all = [...walk(home)];
  assert.ok(all.indexOf(actions) < all.indexOf(row1), "Sell and Money spent come before Money left");
  assert.equal(byData(row1, "data-block").length, 1, "Money left is on row 1");
  assert.equal(byData(row1, "data-home-sell").length, 0, "Sell is not on row 1");
  assert.ok(byData(actions, "data-home-sell").length === 1 && byData(actions, "data-home-spent").filter((n) => n.type === "button").length === 1);
  const row2 = byData(home, "data-home-row-2")[0];
  // Wiring 22 Home row 3 (21 Nov 2026): five-digit amounts do not fit beside the Owed card, so the table
  // is full width below it on every wide screen.
  assert.match(row2.props.className, /\bflex-col\b/, "Owed to you, then Today's transactions below it");
  assert.doesNotMatch(row2.props.className, /grid-cols-2/);
  const cards = [row2.props.children].flat(Infinity).filter(Boolean);
  assert.equal(cards.length, 2);
  assert.equal(byData(row2, "data-owed-card").length, 1);
  assert.equal(byData(row2, "data-home-transactions").length, 1);
});

test("rail only (768 to 1279): page side padding 20px and table card padding 12px; 1280 and up keep 32px and 20px; the phone is unchanged", async () => {
  await seedOwing();
  const classesAt = async (width) => {
    resetBrowserBack();
    const app = await open(width);
    const home = homeNode(app);
    const page = within(home, (node) => node.type === "main")[0].props.className.split(/\s+/);
    const card = byData(home, "data-home-transactions")[0]?.props.className.split(/\s+/) ?? [];
    app.restoreConsole();
    return { page, card };
  };
  // rules_global.visual_system point 15c (run 3): the card is the 1px #E2E8F0 hairline (was a 2px outline)
  // with 1px more padding, so its inside is unchanged. What the 12px / 20px rule protects is where the table
  // sits: border + side padding stays 2 + 12 = 14px on the rail and 2 + 20 = 22px at 1280 and up, so the
  // table keeps its width in the same card.
  const px = { "px-3": 12, "px-5": 20 };
  const inset = (card) => {
    const border = card.includes("border-2") ? 2 : card.includes("border-[3px]") ? 3 : card.includes("border") ? 1 : 0;
    const sides = card.map((cls) => px[cls] ?? Number(cls.match(/^px-\[(\d+)px\]$/)?.[1] ?? NaN)).filter((n) => !Number.isNaN(n));
    assert.equal(sides.length, 1, `one side padding on the table card: ${card.join(" ")}`);
    return border + sides[0];
  };
  const hairline = (card, width) => assert.ok(card.includes("border") && card.includes("border-edge") && !card.includes("border-2"), `${width}: table card is the 1px #E2E8F0 hairline`);
  for (const width of [768, 1024, 1279]) {
    const { page, card } = await classesAt(width);
    assert.ok(page.includes("px-5") && !page.includes("px-8"), `${width}: page 20px`);
    hairline(card, width);
    assert.equal(inset(card), 2 + 12, `${width}: table inset as with 12px padding (inside unchanged)`);
  }
  for (const width of [1280, 1440]) {
    const { page, card } = await classesAt(width);
    assert.ok(page.includes("px-8") && !page.includes("px-5"), `${width}: page 32px`);
    hairline(card, width);
    assert.equal(inset(card), 2 + 20, `${width}: table inset as with 20px padding (inside unchanged)`);
  }
  const phone = await classesAt(undefined);
  for (const cls of ["px-4", "sm:px-6", "pb-28", "pt-5"]) assert.ok(phone.page.includes(cls), `phone page keeps ${cls}`);
  assert.ok(!phone.page.includes("px-5") && !phone.page.includes("px-8"));
});

test("Home table: What wraps (no ellipsis), an amount in it is one unbreakable piece, cells padded 8px", async () => {
  await seedOwing();
  const app = await open(1280);
  const card = byData(homeNode(app), "data-home-transactions")[0];
  const whats = byData(card, "data-cell").filter((cell) => cell.props["data-cell"] === "what");
  assert.ok(whats.length > 0);
  for (const cell of whats) assert.doesNotMatch(cell.props.className, /\b(truncate|text-ellipsis|max-w-0|whitespace-nowrap)\b/, "What wraps");
  const amounts = byData(card, "data-what-amount");
  assert.deepEqual(amounts.map((span) => textOf(span)), [`${screenMoney(1300)}`], `the amount in Sale of ${screenMoney(1300)}`);
  for (const span of amounts) assert.match(span.props.className, /\bwhitespace-nowrap\b/);
  for (const cell of within(card, (node) => node.type === "td" || node.type === "th")) assert.ok(cell.props.className.split(/\s+/).includes("p-2"), `8px padding: ${textOf(cell)}`);
});

test("Home D1: Collect first shows two people, most late first, from the same list as the phone tile", async () => {
  await seedOwing();
  const expected = getUrgentCustomerDebts(await db.debts.where("status").equals("unpaid").toArray(), new Date(), await db.customers.toArray()).slice(0, 2).map((debt) => debt.customerName);
  assert.deepEqual(expected, ["Sera", "Amoto"]);
  const wide = await open(1280);
  const people = personRows(homeNode(wide));
  assert.equal(people.length, 2);
  assert.deepEqual(people.map((row) => row.props.name), expected);
  wide.restoreConsole();
  resetBrowserBack();
  const phone = await open();
  const phonePeople = personRows(homeNode(phone));
  assert.deepEqual(phonePeople.map((row) => row.props.name), [expected[0]], "the phone keeps one: the first of the same list");
});

test("Home D1: each person has the phone tile's buttons; the name opens that person, Collect opens the Collect sheet", async () => {
  await seedOwing();
  const app = await open(1280);
  const card = byData(homeNode(app), "data-owed-card")[0];
  const names = controls(card).map(buttonName);
  for (const who of ["Sera", "Amoto"]) {
    assert.ok(names.some((name) => name.includes(`Open ${who}`)), `${who}: the top row opens the person`);
    assert.ok(names.some((name) => /Collect/.test(name) && name.includes(who)), `${who}: Collect`);
    assert.ok(names.some((name) => name === `WhatsApp ${who}`), `${who}: WhatsApp`);
    assert.ok(names.some((name) => name === `Call ${who}`), `${who}: Call`);
  }
  const openAmoto = buttons(card).find((button) => buttonName(button).includes("Open Amoto"));
  await openAmoto.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await app.settle();
  assert.equal(app.route, "DebtorDetail");
  assert.equal(app.params.customerName, "Amoto");
});

test("Home D1: the small table has Time, What, Money in, Spent, On credit; a part-paid sale shows +GH₵8.00 and GH₵5.00; See all opens 24", async () => {
  await seedOwing();
  const app = await open(1280);
  const card = byData(homeNode(app), "data-home-transactions")[0];
  assert.deepEqual(within(card, (node) => node.type === "th").map((th) => textOf(th)), ["Time", "What", "Person", "Money in", "Spent", "Given on credit"]);
  const spentRow = byData(card, "data-home-row").find((row) => textOf(byData(row, "data-cell").find((cell) => cell.props["data-cell"] === "what")) === "Spent");
  assert.equal(textOf(byData(spentRow, "data-cell").find((cell) => cell.props["data-cell"] === "spent")), `−${screenMoney(1000)}`, "the spent row shows its amount, as on 24");
  const rows = byData(card, "data-home-row");
  assert.ok(rows.length >= 3 && rows.length <= 5, `${rows.length} rows`);
  const partPaid = rows.find((row) => /Sale of (?<!GH)₵13\.00/.test(textOf(row)));
  assert.ok(partPaid, "the part-paid sale");
  assert.equal(textOf(byData(partPaid, "data-cell").find((cell) => cell.props["data-cell"] === "money-in")), `+${screenMoney(800)}`);
  assert.equal(textOf(byData(partPaid, "data-cell").find((cell) => cell.props["data-cell"] === "owed")), `${screenMoney(500)}`);
  for (const row of rows) assert.match(textOf(within(row, (node) => node.type === "time")[0]), /^\d{2}:\d{2}$/, "24-hour time");
  const seeAll = buttons(card)[0];
  assert.equal(seeAll.props["aria-label"], "Today’s transactions");
  await seeAll.props.onClick();
  await app.settle();
  assert.equal(app.route, "TodaysTransactions");
});

test("Home D1 with Hide amounts on: no customer amount digit in Collect first or the table (aria-labels included)", async () => {
  await seedOwing();
  await setPreference("hideAmounts", true);
  const app = await open(1280);
  const home = homeNode(app);
  const rows = [...byData(home, "data-urgent-debtor"), ...byData(home, "data-home-row")];
  assert.ok(rows.length >= 4);
  const cellText = (n) => textOf(n) + " " + within(n, (c) => typeof c.props?.["aria-label"] === "string").map((c) => c.props["aria-label"]).join(" ");
  // Only the day count of the late tag (Late {n} days / Late 1 day; it was Late by {n} days) and the time are not amounts.
  for (const row of rows) assert.doesNotMatch(cellText(row).replace(/Late *[0-9]+ *days?|[0-9]{2}:[0-9]{2}/g, ""), /[0-9]/, "no digit in " + textOf(row));
  assert.ok(/Collect/.test(textOf(rows[0])) && /Sera|Amoto/.test(textOf(rows[0])));
});

test("Money spent is the shared outlined dark other button on the phone and on wide, never amber; Sell stays the only solid green", async () => {
  await seedOwing();
  for (const width of [393, 1280]) {
    const app = await open(width);
    const spent = byData(homeNode(app), "data-home-spent").find((n) => n.type === "button");
    assert.equal(spent.props["data-look"], "other", String(width));
    // Soft look (17 Dec 2026): the shared secondary tint, no dark outline.
    assert.match(spent.props.className, /border-edge-deep! bg-white/); // 16b a: white with the hairline
    assert.doesNotMatch(spent.props.className, /0F172A|border-2/);
    assert.doesNotMatch(spent.props.className, /amber|bg-emerald|bg-primary/);
    assert.equal(buttonName(spent), "Money spent");
  }
});

test("Home D1 nobody owes: no Owed card; Today's transactions takes the full row", async () => {
  await seedToday();
  // A debt keeps no name copy (A3): Yaw's debts are found through his person record.
  const yaw = await db.customers.where("nameLower").equals("yaw").first();
  await db.debts.where("customerId").equals(yaw.id).modify({ status: "paid" });
  const app = await open(1280);
  const home = homeNode(app);
  assert.equal(byData(home, "data-owed-card").length, 0);
  assert.doesNotMatch(app.text(), /Collect first/);
  const row2 = byData(home, "data-home-row-2")[0];
  assert.doesNotMatch(row2.props.className, /grid-cols-2/);
  const children = [row2.props.children].flat(Infinity).filter(Boolean);
  assert.equal(children.length, 1, "only the table card");
  assert.equal(byData(row2, "data-home-transactions").length, 1);
});

test("Home on the rail (768 to 1279, D6): the date beside the title, Money left across, Sell beside Money spent, the cards stacked", async () => {
  await seedOwing();
  const app = await open(1024);
  const home = homeNode(app);
  assert.ok(byData(home, "data-home-date").length === 1, "the date beside the title");
  assert.match(byData(home, "data-home-row-1")[0].props.className, /\bflex-col\b/);
  // wide_v2 HOME ROW (owner 23 Dec 2026): half and half here too; the words stay on one line (wideHomeWidths).
  assert.match(byData(home, "data-home-actions")[0].props.className, /\bgrid-cols-2\b/);
  assert.match(byData(home, "data-home-row-2")[0].props.className, /\bflex-col\b/);
  assert.equal(personRows(home).length, 2);
});

for (const width of [768, 1280]) {
  test(`${width}px: every phone control on Home exists on the wide Home with the same label and accessible name`, async () => {
    await seedOwing();
    const phone = await open();
    const phoneNames = controls(homeNode(phone)).map(buttonName);
    phone.restoreConsole();
    resetBrowserBack();
    const wide = await open(width);
    const wideNames = new Set(controls(homeNode(wide)).map(buttonName));
    // layout_v2 point 10 (V2-3b): the phone's Home has no My money button any more (the Money slot replaces the one
    // V2-1 added); on wide My money stays the sidebar's own row (point 13).
    const sideNames = new Set(buttons(wide.sideNav()).map(buttonName));
    assert.ok(phoneNames.length >= 7, `the phone Home has its controls (${phoneNames.join(" | ")})`);
    assert.equal(phoneNames.includes("My money"), false, "no My money button on the phone Home");
    assert.ok(sideNames.has("My money"), "My money is the wide sidebar's row");
    for (const name of phoneNames) assert.ok(wideNames.has(name), `"${name}" is on the wide Home`);
  });
}

// Home hero B (24 Nov 2026): Money left is a soft grey tile; Sell is the only saturated block.
test("wide Home: Money left is a white bordered card and Sell is the only strong green block", async () => {
  await seedOwing();
  const app = await open(1280);
  const green = within(homeNode(app), (node) => typeof node.type === "string" && node.type !== "button" && /(^|\s)bg-(emerald-900|status-green-900|primary(-alt|-ink)?)(\s|$)/.test(node.props?.className ?? ""));
  assert.deepEqual(green, [], "no block (only buttons) is solid green");
  assert.match(within(homeNode(app), (node) => node.props?.["data-home-sell"] === "")[0].props.className, /(^|\s)bg-primary(\s|$)/);
  const hero = within(homeNode(app), (node) => node.props?.["data-block"] === "money-left")[0];
  for (const part of ["bg-white", "border-2", "border-edge-strong", "rounded-[20px]", "text-[#0F172A]"]) assert.ok(hero.props.className.split(/\s+/).includes(part), part);
  assert.ok(!/text-white|text-on-primary/.test(hero.props.className), "no white text");
});

test("wide Home stores nothing and changes no stored value", async () => {
  await seedOwing();
  const tables = ["debts", "customers", "transactions", "payments", "settings", "suppliers"];
  const snapshot = async () => JSON.stringify(await Promise.all(tables.map((name) => db.table(name).toArray())));
  const before = await snapshot();
  const app = await open(1280);
  await app.settle();
  assert.equal(await snapshot(), before);
});

test("describeHomeTableRow reads the 24 rows: received under Money in, the unpaid part under Owed, spent under Spent", () => {
  const at = Date.now();
  const rows = createPosTransactionRows([
    { id: "a", type: "installment_sale", paymentType: "credit", amountPesewas: 1300, total_amount: 1300, payment_method: "cash", cashReceivedPesewas: 800, momoReceivedPesewas: 0, creditExtendedPesewas: 500, createdAt: at, customer_name: "Yaw" },
    { id: "b", type: "credit_sale", amountPesewas: 1200, total_amount: 1200, payment_method: "cash", createdAt: at - 1, customer_name: "Kofi" },
    { id: "c", type: "expense", category: "transport", amountPesewas: 1000, total_amount: 1000, paidAmountPesewas: 1000, owedAmountPesewas: 0, payment_method: "cash", createdAt: at - 2 },
    { id: "d", type: "sale", amountPesewas: 600, total_amount: 600, payment_method: "cash", cashReceivedPesewas: 600, momoReceivedPesewas: 0, createdAt: at - 3 }
  ]);
  const cells = Object.fromEntries(rows.map((row) => [row.id, describeHomeTableRow(row)]));
  assert.deepEqual(cells.a, { title: `Sale of ${screenMoney(1300)}`, moneyInPesewas: 800, owedPesewas: 500, owedTone: "credit", spentPesewas: 0, spentTone: "spent" });
  assert.equal(cells.b.moneyInPesewas, 0);
  assert.equal(cells.b.owedPesewas, 1200);
  // Wiring 22 Home row 3 (21 Nov 2026): spent rows show their amount under Spent, as on 24 (− amber-brown).
  assert.deepEqual([cells.c.moneyInPesewas, cells.c.owedPesewas, cells.c.spentPesewas, cells.c.spentTone], [0, 0, 1000, "spent"]);
  assert.deepEqual([cells.d.moneyInPesewas, cells.d.owedPesewas, cells.d.spentPesewas], [600, 0, 0]);
});

test("describeHomeTableRow: a correction under Owed, plain dark; stock on credit under Spent, dark red; no row is only dashes", () => {
  const at = Date.now();
  const rows = createPosTransactionRows([
    { id: "fix", type: "debt_adjustment", amountPesewas: 300, total_amount: 300, deltaPesewas: -300, previousBalancePesewas: 1300, newBalancePesewas: 1000, reasonCode: "mistake", payment_method: null, createdAt: at, customer_name: "Kofi" },
    { id: "stock-credit", type: "expense", category: "stock", supplierId: "s1", amountPesewas: 5000, total_amount: 5000, paidAmountPesewas: 0, owedAmountPesewas: 5000, payment_method: "cash", createdAt: at - 1 },
    { id: "stock-part", type: "expense", category: "stock", supplierId: "s1", amountPesewas: 5000, total_amount: 5000, paidAmountPesewas: 2000, owedAmountPesewas: 3000, payment_method: "cash", createdAt: at - 2 },
    { id: "added", type: "manual_debt", amountPesewas: 700, total_amount: 700, creditExtendedPesewas: 700, payment_method: null, createdAt: at - 3, customer_name: "Ama" },
    { id: "paid", type: "debt_payment", amountPesewas: 400, total_amount: 400, payment_method: "momo", createdAt: at - 4, customer_name: "Ama" },
    { id: "supplier", type: "supplier_payment", supplierId: "s1", amountPesewas: 900, total_amount: 900, payment_method: "cash", createdAt: at - 5 }
  ], new Map([["s1", "Kofi wholesale"]]));
  const cells = Object.fromEntries(rows.map((row) => [row.id, describeHomeTableRow(row)]));
  assert.deepEqual([cells.fix.title, cells.fix.owedPesewas, cells.fix.owedTone], ["Balance corrected", 300, "neutral"]);
  assert.deepEqual([cells["stock-credit"].title, cells["stock-credit"].spentPesewas, cells["stock-credit"].spentTone], ["Stock on credit", 5000, "credit"]);
  assert.deepEqual([cells["stock-part"].title, cells["stock-part"].spentPesewas, cells["stock-part"].spentTone], ["Stock", 2000, "spent"]);
  assert.deepEqual([cells.added.owedPesewas, cells.added.owedTone], [700, "credit"]);
  assert.equal(cells.paid.moneyInPesewas, 400);
  assert.deepEqual([cells.supplier.spentPesewas, cells.supplier.spentTone], [900, "spent"]);
  for (const [id, cell] of Object.entries(cells)) assert.ok(cell.moneyInPesewas + cell.owedPesewas + cell.spentPesewas > 0, `${id}: shows its amount`);
});

// ---- My money (33) ---------------------------------------------------------------------------------------

async function myMoney(layout) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => ({
    summary: { moneyIn: 6000, cashIn: 3500, momoIn: 2500, collectedIn: 0, givenOnCredit: 0, moneySpent: 1800, spentStock: 0, spentOther: 1800, spentCash: 1000, spentMomo: 800, spentUnrecorded: 0, cashShouldHave: 2500, momoShouldHave: 1700, moneyLeft: 4200, sales: 5000, stockBought: 0, otherCosts: 1800, profit: 3200 },
    uncounted: { sales: 0, other: 0 }, hideAmounts: false, showProfit: true, averageProfitPesewas: null, debtPesewas: 9300, supplierBalancePesewas: 28000
  }));
  const view = render({ type: MyMoney, props: { onNavigate() {}, layout } });
  setLiveQuery(null);
  return view;
}

// sweep_30b_run2 point 3 (25 Dec 2026): My money is a tab and has no Back in its title row, phone and wide (it handed one
// to the header on wide before). Hide amounts stays at the right of the row.
test("33: no Back on the phone or on wide, Hide amounts at the right; the phone arrangement up to 1023px, D7 from 1024px (one decision: getLayout)", async () => {
  const eyeOf = (view) => [...walk([...walk(view.tree)].find((node) => node.props?.["data-header-right"] !== undefined))].find((node) => node.type === "button");
  const backOf = (view) => [...walk(view.tree)].find((node) => node.type === "button" && node.props?.["aria-label"] === "Back");
  const gridOf = (view) => [...walk(view.tree)].find((node) => node.type === "main").props.className;
  const phone = await myMoney(getLayout(360));
  assert.equal(backOf(phone), undefined, "no Back on the phone");
  assert.match(gridOf(phone), /\bflex-col\b/);
  const rail = await myMoney(getLayout(768));
  assert.equal(backOf(rail), undefined, "768: no Back");
  assert.match(gridOf(rail), /\bflex-col\b/, "768: the phone arrangement");
  for (const width of [1024, 1280, 1440]) {
    const view = await myMoney(getLayout(width));
    assert.equal(backOf(view), undefined, `${width}: no Back`);
    assert.equal(eyeOf(view)?.props["aria-label"], "Hide amounts", `${width}: Hide amounts at the right`);
    assert.match(gridOf(view), /(^|\s)grid-cols-2(\s|$)/, `${width}: D7`);
    assert.match(gridOf(view), /\btabular-nums\b/, `${width}: equal-width digits`);
  }
});

test("Home and My money take the layout from PosApp and have no CSS breakpoint of their own", () => {
  for (const file of ["src/pos/Home.jsx", "src/pos/MyMoney.jsx"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /\b(md|lg|xl|2xl):/, file);
    assert.match(source, /layout = PHONE_LAYOUT/, `${file}: the phone unless PosApp says otherwise`);
  }
  const app = readFileSync(new URL("../src/pos/PosApp.jsx", import.meta.url), "utf8");
  assert.match(app, /<MyMoney [^>]*layout=\{layout\}/);
  assert.equal(app.match(/<Home\s[^>]*?layout=\{layout\}/g)?.length, 2, "both Homes (also behind the Collect sheet)");
});
