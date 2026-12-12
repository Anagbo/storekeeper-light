import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { hasMoreThanOneSeller, withSellerTags } from "../src/pos/transactionFeed.js";

// Wiring 24 SELLER TAG ON EVERY PHONE (phone test 1, 12 Dec 2026): a row sold by someone other than the
// signed-in person shows "Sold by {name}", only when the shop has more than one seller (the kept staff
// list, or the remembered sellers of this phone's sales). Unknown name: "Sold by a salesperson" on the
// owner's phone, no tag on a salesperson's phone. Never an id. The seller is soldBy, else the author.

let m;
let shopId;
let app;
afterEach(() => {
  app?.restoreConsole();
  app = null;
});

// The person is known before the sales, as on a phone that is signed in (their sales carry their id).
async function shop(role = "owner") {
  ({ m, shopId } = await freshShop());
  await m.rememberShopAccounts([shopId], { userId: "u-1", role }, { replace: true });
}

// A cash sale by `actorId` (written here, then given to that person, as a pulled sale would be).
async function saleBy(actorId, amountPesewas) {
  const sale = await m.sales.recordCashSale({ amountPesewas });
  if (actorId !== "u-1") await m.db.transactions.update(sale.id, { actorId });
  return sale;
}

const keepStaff = (staff) => m.db.syncState.put({ key: "staffNames", staff });
const rememberSeller = (id) => m.db.syncState.put({ key: `saleSeller:${id}` });

async function open(role) {
  app = await openAs(m, shopId, role);
  await goTo(app, "TodaysTransactions");
  for (let i = 0; i < 3; i += 1) {
    reloadQueries();
    await app.settle();
  }
}

// Each row's amount text and its tag (or null).
function rowTags() {
  return [...walk(app.view.tree)]
    .filter((node) => node.props?.role === "listitem")
    .map((row) => {
      const tag = [...walk(row)].find((node) => node.props?.["data-sold-by"] !== undefined);
      const amount = [...walk(row)].find((node) => node.props?.["data-row-amount"] !== undefined);
      return amount ? [textOf(amount).replace(/[^\d.]/g, ""), tag ? textOf(tag) : null] : null;
    })
    .filter(Boolean)
    .sort();
}

test("owner's phone, owner plus one salesperson: the salesperson's row says Sold by Kofi, the owner's rows nothing", async () => {
  await shop();
  await saleBy("u-1", 500);
  await saleBy("u-2", 700);
  await keepStaff([{ userId: "u-1", name: "Ama" }, { userId: "u-2", name: "Kofi" }]);
  await open("owner");
  assert.deepEqual(rowTags(), [["5.00", null], ["7.00", "Sold by Kofi"]]);
  assert.doesNotMatch(app.text(), /u-2/, "never an id");
});

test("a shop with one seller shows no tag anywhere", async () => {
  await shop();
  await saleBy("u-1", 500);
  await saleBy("u-1", 700);
  await keepStaff([{ userId: "u-1", name: "Ama" }]);
  await open("owner");
  assert.deepEqual(rowTags(), [["5.00", null], ["7.00", null]]);
});

test("owner's phone, a seller whose name is not known here (re-added after a reset): Sold by a salesperson", async () => {
  await shop();
  await saleBy("u-1", 500);
  await saleBy("u-new", 700);
  await rememberSeller("u-new");
  await open("owner");
  assert.deepEqual(rowTags(), [["5.00", null], ["7.00", "Sold by a salesperson"]]);
  assert.doesNotMatch(app.text(), /u-new/);
});

test("a salesperson's phone: the owner's row shows the owner's name when known, their own rows nothing", async () => {
  await shop("salesperson");
  await saleBy("u-1", 500);
  await saleBy("u-9", 700);
  await keepStaff([{ userId: "u-9", name: "Ama" }]);
  await open("salesperson");
  assert.deepEqual(rowTags(), [["5.00", null], ["7.00", "Sold by Ama"]]);
});

test("a salesperson's phone, the other seller's name not known: no tag (never Sold by a salesperson)", async () => {
  await shop("salesperson");
  await saleBy("u-1", 500);
  await saleBy("u-9", 700);
  await rememberSeller("u-9");
  await open("salesperson");
  assert.deepEqual(rowTags(), [["5.00", null], ["7.00", null]]);
});

test("owner's phone: a sale made before sign-up (the local owner) is the owner's, no tag", async () => {
  ({ m, shopId } = await freshShop());
  await m.sales.recordCashSale({ amountPesewas: 500 });
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  await saleBy("u-1", 600);
  await saleBy("u-2", 700);
  await keepStaff([{ userId: "u-1", name: "Ama" }, { userId: "u-2", name: "Kofi" }]);
  await open("owner");
  assert.deepEqual(rowTags(), [["5.00", null], ["6.00", null], ["7.00", "Sold by Kofi"]]);
});

test("a sale saved here is remembered as a seller (no scan of the history)", async () => {
  await shop();
  await m.sales.recordCashSale({ amountPesewas: 500 });
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const keys = await m.db.syncState.where("key").startsWith("saleSeller:").primaryKeys();
  assert.deepEqual(keys, ["saleSeller:u-1"]);
});

test("the tag rules: seller id or author, my earlier ids are mine, shared rows untouched when one seller", () => {
  const rows = [{ sellerId: "u-1" }, { sellerId: "u-old" }, { sellerId: "u-2" }, { sellerId: "u-3" }, { sellerId: null }];
  const names = new Map([["u-2", "Kofi"]]);
  assert.deepEqual(withSellerTags(rows, { myIds: ["u-1", "u-old"], names, multiple: true, owner: true }).map((row) => row.soldByName ?? (row.soldByUnknown ? "?" : null)), [null, null, "Kofi", "?", null]);
  assert.deepEqual(withSellerTags(rows, { myIds: ["u-1"], names, multiple: true, owner: false }).map((row) => row.soldByName ?? (row.soldByUnknown ? "?" : null)), [null, null, "Kofi", null, null]);
  assert.equal(withSellerTags(rows, { myIds: ["u-1"], names, multiple: false, owner: true }), rows);
  assert.equal(hasMoreThanOneSeller({ myIds: ["u-1", "u-old"], staffIds: ["u-1"], saleSellerIds: ["u-old"] }), false);
  assert.equal(hasMoreThanOneSeller({ myIds: ["u-1"], staffIds: ["u-1", "u-2"], saleSellerIds: [] }), true);
  assert.equal(hasMoreThanOneSeller({ myIds: ["u-1"], staffIds: [], saleSellerIds: ["u-2"] }), true);
});
