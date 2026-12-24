import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { sale } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// The card Sales by seller (rules_global.group_c point 3) on the real PosApp. The clock stands at Saturday
// 19 December 2026, 10:15:30. The signed-in owner is u-1.
const NOW = "2026-12-19T10:15:30";
const PIN = "4826";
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
const add = (fields) => m.db.transactions.add({ ...fields, shopId });
const sold = (id, amountPesewas, fields, createdAt = "2026-12-19T09:00:00") => add({ ...sale({ amountPesewas, createdAt: at(createdAt) }), id, ...fields });
const reversal = (of, amountPesewas) => add({
  id: `undo-${of}`, type: "income_reversal", reversalOfTransactionId: of, amountPesewas, total_amount: amountPesewas,
  actorId: "u-1", items_json: "[]", createdAt: at("2026-12-19T09:30:00")
});

// By hand. You: 2 sales, 70.00. Ama (kept list): 1 sale, 40.00, one sale undone. Kofi (staff list, which has the
// newer name): 1 sale, 20.00, one payment undone.
async function shop() {
  await m.db.syncState.put({ key: "sellers", shared: true, sellers: [{ userId: "s-ama", name: "Ama" }, { userId: "s-kofi", name: "Old name" }] });
  await m.db.syncState.put({ key: "staffNames", staff: [{ userId: "s-kofi", name: "Kofi" }] });
  await sold("own-1", 5_000, { actorId: "u-1" });
  await sold("own-2", 2_000, { actorId: "u-1" });
  await sold("ama", 4_000, { actorId: "shared", soldBy: "s-ama" });
  await sold("ama-undone", 9_900, { actorId: "shared", soldBy: "s-ama" });
  await reversal("ama-undone", 9_900);
  await sold("kofi", 2_000, { actorId: "s-kofi" });
  await add({
    id: "paid", collectionId: "c-1", type: "income", collectionType: "debt_collection", actorId: "s-kofi", amountPesewas: 600,
    total_amount: 600, payment_method: "cash", items_json: "[]", createdAt: at("2026-12-19T09:10:00")
  });
  await reversal("paid", 600);
}
// Under the headings Seller, Sales and Amount (rules_global.column_headings): the rows have the values only.
const ROWS = [
  ["You", ["2", "₵70.00"], []],
  ["Ama", ["1", "₵40.00"], ["Undone sales: 1"]],
  ["Kofi", ["1", "₵20.00"], ["Undone payments: 1"]]
];

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const card = () => marked("data-money-card").find((node) => node.props["data-money-card"] === "sellers");
const rows = () => marked("data-seller-row", card()).map((row) => [
  clean(marked("data-row-name", row)[0]), marked("data-row-fact", row).map(clean), marked("data-seller-fact", row).map(clean)
]);

async function open(options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "CustomersAndSellers");
  assert.equal(app.route, "CustomersAndSellers");
}

for (const width of [340, 1280]) {
  test(`${width}px: name, sales, amount and what was undone, before the spending card`, async () => {
    await shop();
    await open({ width });
    assert.equal(clean([...walk(card())].find((node) => node.type === "h2")), "Sales by seller");
    assert.deepEqual(rows(), ROWS);
    assert.deepEqual(marked("data-money-card").map((node) => node.props["data-money-card"]), ["sellers", "spending"]);
    assert.doesNotMatch(clean(card()), /profit|cost|best|worst|top|most|rank|mistake|cancel|Total/i);
    assert.deepEqual(marked("data-locked-note"), [], "no lock PIN: no note");
  });
}

test("only one name: no card at all", async () => {
  await sold("own", 5_000, { actorId: "u-1" });
  await open();
  assert.equal(card(), undefined);
  assert.doesNotMatch(app.text(), /Sales by seller/);
});

test("Name not recorded does not count as a second name", async () => {
  await sold("own", 5_000, { actorId: "u-1" });
  await sold("old", 700, {});
  await open();
  assert.equal(card(), undefined);
});

test("with a lock PIN set, the note is under the card", async () => {
  await shop();
  // A stored session, read as at the start: only a signed-in owner can lock.
  await m.ownerLock.loadOwnerLock();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Owner" });
  await m.loadAuth();
  app = await openAs(m, shopId, "owner");
  await m.ownerLock.setLockPin(PIN);
  await app.settle();
  await m.ownerLock.unlock(PIN);
  await goTo(app, "CustomersAndSellers");
  assert.deepEqual(marked("data-locked-note").map(clean), ["Sales made while the phone was locked count as yours."]);
});

test("Hide amounts: dots for every amount; names and counts stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open();
  assert.deepEqual(rows(), ROWS.map(([name, [count], facts]) => [name, [count, "₵ ••••"], facts]));
  assert.doesNotMatch(app.text(), /₵\d/);
});

test("a sale that does not add up is left out, and the card says so", async () => {
  await shop();
  const warn = console.warn;
  console.warn = () => {};
  try {
    await sold("bad", 900, { actorId: "u-1", cashReceivedPesewas: 1, momoReceivedPesewas: 0 });
    await open();
    assert.deepEqual(rows(), ROWS);
    assert.deepEqual(marked("data-uncounted", card()).map(clean), ["1 sale is not counted because its amounts do not match."]);
  } finally {
    console.warn = warn;
  }
});

test("both cards read the period once: one read for the two of them", async () => {
  await shop();
  await open();
  const where = m.db.transactions.where;
  const starts = [];
  m.db.transactions.where = (index) => {
    const clause = where.call(m.db.transactions, index);
    if (index !== "createdAt") return clause;
    return { between: (start, ...rest) => { starts.push(start); return clause.between(start, ...rest); } };
  };
  try {
    await app.tap("This month");
  } finally {
    m.db.transactions.where = where;
  }
  // The month shown once, and the period before once (for the spending card).
  assert.deepEqual(starts.sort((a, b) => a - b), [at("2026-11-01T00:00:00"), at("2026-12-01T00:00:00")]);
  assert.deepEqual(rows(), ROWS);
  assert.equal(marked("data-money-row").length > 0, false, "nothing spent");
});

// The gates of the route are in moreDetails and ownerLockApp. Here: nothing about the sellers is read either.
for (const who of ["a salesperson", "a locked phone", "another seller chosen"]) {
  test(`${who}: the screen is not reached, and no seller name or lock is read`, async () => {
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
      await m.ownerLock.setLockPin(PIN);
      await app.settle();
    }
    const get = m.db.syncState.get;
    const keys = [];
    m.db.syncState.get = (key) => { keys.push(key); return get.call(m.db.syncState, key); };
    try {
      await goTo(app, "CustomersAndSellers");
    } finally {
      m.db.syncState.get = get;
    }
    assert.notEqual(app.route, "CustomersAndSellers");
    assert.equal(card(), undefined);
    assert.equal(keys.includes("staffNames"), false);
    assert.doesNotMatch(app.text(), /Sales by seller/);
  });
}
