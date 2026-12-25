import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { formatGhs } from "../src/lib/money.js";
import { salesBySeller, sellerBreakdown, sellerIdOf } from "../src/pos/myMoneyBreakdowns.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { loadStaffNames, STAFF_NAMES_KEY } from "../src/pos/staffNames.js";
import { sale } from "./helpers/builders.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// M2a item 4, wiring 33 SALES BY SELLER: one row per seller (the owner as You, shared-phone sellers and
// staff accounts under their own names), Name not recorded last; the Total equals the Sales figure of
// the profit card, credit part included. Not drawn for one name, never for a salesperson.

const NOW = new Date("2026-11-18T15:00:00"); // Wednesday; this week is Mon 16 Nov to Sun 22 Nov
const LABELS = { you: "You", anotherPerson: "Another person", notRecorded: "Name not recorded" };

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});
beforeEach(async () => {
  setLiveQuery(null);
  await Promise.all(["transactions", "debts", "suppliers", "settings", "payments", "syncState"].map((name) => db.table(name).clear()));
});

const at = (offset) => buildMyMoneyPeriod("week", NOW).start + offset;
const row = (id, when, fields) => ({ id, createdAt: when, updatedAt: when, total_amount: fields.amountPesewas, items_json: "[]", ...fields });

async function seed() {
  const week = buildMyMoneyPeriod("week", NOW);
  await db.transactions.bulkPut([
    // The owner's own sales: a cash sale and a split sale (cash + MoMo, counted once).
    { ...sale({ amountPesewas: 5000, createdAt: week.start }), id: "own-cash", actorId: "owner-1" },
    { ...sale({ amountPesewas: 3000, paymentType: "split", cashReceivedPesewas: 1000, momoReceivedPesewas: 2000, createdAt: at(1000) }), id: "own-split", actorId: "owner-1" },
    // Two sellers on a shared phone (signed in as one salesperson account, the seller in soldBy).
    { ...sale({ amountPesewas: 4000, createdAt: at(2000) }), id: "ama-1", actorId: "shared-phone", soldBy: "s-ama" },
    { ...sale({ amountPesewas: 4000, paymentType: "momo", createdAt: at(3000) }), id: "ama-2", actorId: "shared-phone", soldBy: "s-ama" },
    // A credit sale by Kofi on the shared phone: the whole sale counts, when it is sold.
    row("kofi-credit", at(4000), { type: "sale", paymentType: "credit", payment_method: null, amountPesewas: 8000, cashReceivedPesewas: 2000, creditExtendedPesewas: 6000, actorId: "shared-phone", soldBy: "s-kofi" }),
    // A staff account on its own phone (no soldBy).
    row("yaw-part", at(5000), { type: "installment_sale", paymentType: "credit", payment_method: "split", amountPesewas: 9000, cashReceivedPesewas: 1000, momoReceivedPesewas: 500, installmentPaymentPesewas: 1500, creditExtendedPesewas: 7500, actorId: "staff-yaw" }),
    // An old sale with no seller at all.
    { ...sale({ amountPesewas: 1200, createdAt: at(6000) }), id: "old" },
    // Undone: counts nowhere.
    { ...sale({ amountPesewas: 7000, createdAt: at(7000) }), id: "undone", actorId: "staff-yaw" },
    row("undo", at(8000), { type: "income_reversal", reversalOfTransactionId: "undone", amountPesewas: 7000 }),
    // Not sales: a debt payment and spending.
    row("paid", at(9000), { type: "income", collectionType: "debt_collection", amountPesewas: 600, payment_method: "cash", note: "Debt payment from Ama", actorId: "owner-1" }),
    row("bus", at(9500), { type: "expense", category: "transport", amountPesewas: 300, paidAmountPesewas: 300, actorId: "owner-1" }),
    // Outside the week.
    { ...sale({ amountPesewas: 99900, createdAt: week.start - 1 }), id: "before", actorId: "owner-1" },
    { ...sale({ amountPesewas: 88800, createdAt: week.end }), id: "after", soldBy: "s-ama" }
  ]);
  // The names this phone keeps for the sellers of a shared phone (the device-local seller list).
  await db.syncState.put({ key: "sellers", shared: true, sellers: [{ userId: "s-ama", name: "Ama" }, { userId: "s-kofi", name: "Kofi" }] });
}

test("Sales by seller: the Total equals the Sales figure of the profit card, with owner, two sellers, a staff account, an old sale, a credit and a split sale", async () => {
  await seed();
  const report = await loadMyMoneyReport({ period: "week", now: NOW });
  assert.deepEqual(report.sellerNames, [["s-ama", "Ama"], ["s-kofi", "Kofi"]], "the kept seller names");
  const names = new Map([...report.sellerNames, ["staff-yaw", "Yaw"]]);
  const breakdown = sellerBreakdown(report.salesBySeller, { ownerId: "owner-1", names, sales: report.summary.sales, ...LABELS });
  assert.equal(report.summary.sales, 5000 + 3000 + 4000 + 4000 + 8000 + 9000 + 1200, "Sales, credit parts included");
  assert.equal(breakdown.rows.reduce((sum, item) => sum + item.pesewas, 0), report.summary.sales, "the rows add up to Sales");
  assert.equal(breakdown.total, report.summary.sales);
  assert.equal(breakdown.matches, true);
  assert.deepEqual(breakdown.rows.map(({ name, count, pesewas }) => [name, count, pesewas]), [
    ["Yaw", 1, 9000],
    ["Ama", 2, 8000],
    ["Kofi", 1, 8000],
    ["You", 2, 8000],
    ["Name not recorded", 1, 1200]
  ], "biggest first, ties by name, Name not recorded last");
});

test("Sales by seller: a seller id whose name this phone does not have goes on Another person, not on Name not recorded; the Total still ties", async () => {
  await seed();
  const report = await loadMyMoneyReport({ period: "week", now: NOW });
  const breakdown = sellerBreakdown(report.salesBySeller, { ownerId: "owner-1", names: new Map(report.sellerNames), sales: report.summary.sales, ...LABELS });
  assert.deepEqual(breakdown.rows.slice(-2).map(({ name, count, pesewas }) => [name, count, pesewas]), [
    ["Another person", 1, 9000],
    ["Name not recorded", 1, 1200]
  ]);
  assert.equal(breakdown.nameCount, 4, "You, Ama, Kofi and Another person; Name not recorded does not count");
  assert.equal(breakdown.total, report.summary.sales);
  assert.equal(breakdown.matches, true);
});

// Item 2: the staff names last loaded from the server are kept on the phone (names and ids only).
async function staffSaleBreakdown(names) {
  await db.transactions.bulkPut([
    { ...sale({ amountPesewas: 5000, createdAt: at(0) }), id: "own", actorId: "owner-1" },
    { ...sale({ amountPesewas: 2500, createdAt: at(1000) }), id: "staff", actorId: "staff-yaw" }
  ]);
  const report = await loadMyMoneyReport({ period: "week", now: NOW });
  return { report, breakdown: sellerBreakdown(report.salesBySeller, { ownerId: "owner-1", names, sales: report.summary.sales, ...LABELS }) };
}
const offline = async () => { throw new TypeError("Failed to fetch"); };

test("staff names: loaded online they are kept on the phone (names and ids only); offline the kept name shows; Total = Sales", async () => {
  const online = await loadStaffNames({ database: db, signedIn: true, shopId: "shop-1", fetchStaff: async () => [{ userId: "staff-yaw", name: "Yaw", phone: "+233200000000", role: "salesperson" }] });
  assert.deepEqual([...online], [["staff-yaw", "Yaw"]]);
  assert.deepEqual(await db.syncState.get(STAFF_NAMES_KEY), { key: STAFF_NAMES_KEY, staff: [{ userId: "staff-yaw", name: "Yaw" }] }, "names and ids only");
  const names = await loadStaffNames({ database: db, signedIn: true, shopId: "shop-1", fetchStaff: offline });
  assert.deepEqual([...names], [["staff-yaw", "Yaw"]]);
  assert.deepEqual([...await loadStaffNames({ database: db, signedIn: false, shopId: "shop-1" })], [["staff-yaw", "Yaw"]], "signed out: the kept names");
  const { report, breakdown } = await staffSaleBreakdown(names);
  assert.deepEqual(breakdown.rows.map(({ name, pesewas }) => [name, pesewas]), [["You", 5000], ["Yaw", 2500]]);
  assert.equal(breakdown.total, report.summary.sales);
  assert.equal(breakdown.matches, true);
});

test("staff names: offline with no kept name the staff sale shows as Another person, which counts as a name; Total = Sales", async () => {
  const names = await loadStaffNames({ database: db, signedIn: true, shopId: "shop-1", fetchStaff: offline });
  assert.equal(names.size, 0);
  const { report, breakdown } = await staffSaleBreakdown(names);
  assert.deepEqual(breakdown.rows.map(({ name, pesewas }) => [name, pesewas]), [["You", 5000], ["Another person", 2500]]);
  assert.equal(breakdown.nameCount, 2, "drawn: You and Another person");
  assert.equal(breakdown.total, report.summary.sales);
  assert.equal(breakdown.matches, true);
});

test("who sold: soldBy, else the account that saved it, else nobody", () => {
  assert.equal(sellerIdOf({ soldBy: "s", actorId: "a" }), "s");
  assert.equal(sellerIdOf({ actorId: "a" }), "a");
  assert.equal(sellerIdOf({}), null);
  assert.deepEqual(salesBySeller([]), []);
});

// ---- the screen -----------------------------------------------------------------------------------------

const RAW = [
  { sellerId: "owner-1", pesewas: 8000, count: 2 },
  { sellerId: "s-ama", pesewas: 12345, count: 3 },
  { sellerId: null, pesewas: 1200, count: 1 }
];

function screenReport(salesRows, hideAmounts = false) {
  const sales = salesRows.reduce((sum, item) => sum + item.pesewas, 0);
  return {
    summary: {
      moneyIn: 0, cashIn: 0, momoIn: 0, collectedIn: 0, givenOnCredit: 0, corrected: 0,
      moneySpent: 0, spentStock: 0, spentOther: 0, spentCash: 0, spentMomo: 0, spentUnrecorded: 0,
      cashShouldHave: 0, momoShouldHave: 0, moneyLeft: 0, sales, stockBought: 0, otherCosts: 0, profit: sales
    },
    spending: { rows: [], total: 0, matches: true },
    salesBySeller: salesRows, ownerId: "owner-1", sellerNames: [["s-ama", "Ama"]],
    uncounted: { sales: 0, other: 0 }, hideAmounts, showProfit: true, averageProfitPesewas: null, debtPesewas: 0, supplierBalancePesewas: 0
  };
}

let shopId = null;
async function asRole(role) {
  const m = await loadJsx("tests/helpers/myMoneyRoleEntry.js");
  if (!shopId) {
    for (const table of m.appDb.tables) await table.clear();
    m.resetAuthMemory();
    shopId = (await m.shops.startShops()).id;
  }
  await m.rememberShopAccounts([shopId], { userId: "owner-1", role }, { replace: true });
  return m;
}
async function mount(m, report) {
  setLiveQuery(() => report);
  return render({ type: m.default, props: { onNavigate() {}, loadStaffNames: async () => new Map() } });
}
const section = (view) => [...walk(view.tree)].find((node) => node.props?.["data-card"] === "sales-by-seller");

// rules_global.column_headings point 8: the words stand once, in the headings.
const HEADS = "SellerSalesAmount";

test("33 as the owner: Sales by seller after Where the money went, one heading row, rows name, count and amount, Total = Sales", async () => {
  const m = await asRole("owner");
  assert.equal(m.can("view_reports"), true);
  const view = await mount(m, screenReport(RAW));
  const text = textOf(section(view));
  assert.ok(text.startsWith("Sales by sellerBiggest first"), text);
  assert.ok(text.endsWith(`${HEADS}Ama3${formatGhs(12345)}You2${formatGhs(8000)}Name not recorded1${formatGhs(1200)}Total${formatGhs(21545)}`), text);
  const heads = [...walk(section(view))].filter((node) => node.type === "th" && node.props.scope === "col");
  assert.deepEqual(heads.map(textOf), ["Seller", "Sales", "Amount"], "real column headers");
  const cards = [...walk(view.tree)].map((node) => node.props?.["data-card"]).filter(Boolean);
  assert.ok(cards.indexOf("sales-by-seller") > cards.indexOf("where-money-went"));
  const rows = [...walk(section(view))].filter((node) => node.type === "tr" && node.props["data-seller-row"]);
  assert.equal(rows.length, 3);
  for (const row of rows) assert.match(row.props.className, /\bh-11\b/, "a strip (rules_global.strips) grows from this height");
});

test("33: Sales by seller is not drawn when only one name has sales (no empty heading)", async () => {
  const m = await asRole("owner");
  const view = await mount(m, screenReport([RAW[0]]));
  assert.equal(section(view), undefined);
  assert.doesNotMatch(textOf(view.tree), /Sales by seller/);
  const none = await mount(m, screenReport([]));
  assert.equal(section(none), undefined);
});

test("33: Name not recorded does not count as a name: owner plus old unrecorded sales is not drawn; owner plus one seller is", async () => {
  const m = await asRole("owner");
  const oldOnly = screenReport([RAW[0], RAW[2]]);
  const breakdown = sellerBreakdown(oldOnly.salesBySeller, { ownerId: "owner-1", names: new Map(oldOnly.sellerNames), sales: oldOnly.summary.sales, ...LABELS });
  assert.equal(breakdown.nameCount, 1);
  assert.equal(breakdown.total, oldOnly.summary.sales, "Total still equals Sales");
  assert.equal(breakdown.matches, true);
  const view = await mount(m, oldOnly);
  assert.equal(section(view), undefined);
  assert.doesNotMatch(textOf(view.tree), /Sales by seller/);

  const withSeller = screenReport([RAW[0], RAW[1]]);
  const drawn = section(await mount(m, withSeller));
  assert.ok(drawn, "owner plus one seller is drawn");
  assert.ok(textOf(drawn).endsWith(`Total${formatGhs(withSeller.summary.sales)}`));
});

test("33: a seller with no name on the phone shows as Another person, above Name not recorded, and counts as a name", async () => {
  const m = await asRole("owner");
  const report = screenReport([RAW[0], { sellerId: "staff-unknown", pesewas: 700, count: 1 }, RAW[2]]);
  const drawn = section(await mount(m, report));
  assert.ok(drawn, "You and Another person: drawn");
  assert.ok(textOf(drawn).includes(`Another person1${formatGhs(700)}Name not recorded1${formatGhs(1200)}Total${formatGhs(report.summary.sales)}`), textOf(drawn));
  const another = [...walk(drawn)].find((node) => node.props?.["data-seller-row"] === "another-person");
  assert.ok(another);
  assert.ok([...walk(another)].some((node) => node.props?.className === "text-[#475569]" && textOf(node) === "Another person"), "its muted colour");
});

test("33: Sales by seller is never drawn for a salesperson (can(\"view_reports\") is false)", async () => {
  const m = await asRole("salesperson");
  assert.equal(m.can("view_reports"), false);
  const view = await mount(m, screenReport(RAW));
  assert.equal(section(view), undefined);
  assert.doesNotMatch(textOf(view.tree), /Sales by seller/);
});

test("33: Hide amounts keeps the names and counts and hides only the money", async () => {
  const m = await asRole("owner");
  const view = await mount(m, screenReport(RAW, true));
  const cells = [...walk(section(view))].filter((node) => node.type === "tr" && node.props["data-seller-row"])
    .map((row) => [...walk(row)].filter((node) => node.type === "th" || node.type === "td").map(textOf));
  assert.deepEqual(cells.map(([name, count]) => [name, count]), [["Ama", "3"], ["You", "2"], ["Name not recorded", "1"]]);
  for (const [name, , amount] of cells) assert.doesNotMatch(amount, /[0-9]/, `${name}: no money shown`);
  assert.doesNotMatch(textOf(section(view)).split("Total")[1], /[0-9]/, "no money in the Total");
  assert.equal([...walk(section(view))].filter((node) => node.props?.["data-hidden-amount"] !== undefined).length, 4, "three rows and the Total");
});
