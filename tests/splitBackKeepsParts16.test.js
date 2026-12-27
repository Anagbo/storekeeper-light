import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Wiring 16 (11 Nov 2026): with no locked row, Back from 16 goes to 15 and keeps the split parts in
// 15's route parameters, so tapping Split payment again reopens 16 with the same Cash, MoMo and Owe
// parts. If the amount on 15 changed meanwhile (the total no longer matches the parts), the parts
// are cleared and 16 starts again with the new total. Done, header Home and another tab still clear
// the draft. After a MoMo pick returns, pending MoMo values are removed as before.
// one_path_select_first (ITEM 27): a keypad sale reaches 16 through 55, so Back from 16 lands on 55 (Split
// still selected, the parts kept in 55's params) and Next reopens 16; 15 is one more Back below.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
});

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

const shown = (app) => app.text().replace(/\s+/g, " ");
const partsOf = (app) => (app.params.splitParts ?? []).map((part) => [part.paymentMethod, part.amountPesewas, part.momoMethod ?? null, part.verification ?? null]);
const rows = (app) => [...walk(app.view.tree)].filter((node) => node.props?.["data-split-row"] !== undefined).map((node) => node.props["data-split-row"]);
const PENDING = ["pendingMomoAmountPesewas", "momoRowAmountPesewas", "momoMethod", "verification", "reference", "pickOnly", "returnRoute", "confirmAtDone"];

// Sell 8.00 > Split > Cash 4.00 > MoMo 2.00 Direct (back on 16, not confirmed yet). Left GH₵2.00.
async function cash4Momo2(app) {
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Split payment");
  // ITEM 39: Split opens with one Cash part for the whole 8.00 (no Cash tile); change it, then MoMo takes the rest.
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "4.00");
  await app.tap(/^Save$/);
  await app.tap(/^MoMo$/);
  await app.type("split-draft-amount", "2.00");
  await app.tap(/^Save$/);
  await app.tap(/^Customer sends to my number/);
  assert.equal(app.route, "SplitPayment");
  assert.deepEqual(partsOf(app), [["cash", 400, null, null], ["momo", 200, "direct", null]]);
}

for (const [name, back] of [["on-screen Back", (app) => app.tap("Back")], ["phone back", (app) => app.phoneBack()]]) {
  test(`16: Cash 4.00 + MoMo 2.00, ${name} to 55, Next again: both parts are still there`, async () => {
    const app = await open();
    await cash4Momo2(app);
    await back(app);
    assert.equal(app.route, "ReviewAndPay");
    assert.match(shown(app), /(?<!GH)₵8\.00/, "55 keeps the amount");
    assert.ok(Array.isArray(app.params.splitDraft?.splitParts), "the parts are kept in 55's route params");
    for (const key of PENDING) {
      assert.equal(app.params[key], undefined, `${key} not on 55`);
      assert.equal(app.params.splitDraft[key], undefined, `${key} not in the kept draft`);
    }
    await app.tap("Next");
    assert.equal(app.route, "SplitPayment");
    assert.deepEqual(partsOf(app), [["cash", 400, null, null], ["momo", 200, "direct", null]]);
    assert.deepEqual(rows(app), ["cash", "momo"]);
    assert.match(shown(app), /Left to pay(?<!GH)₵2\.00/);
    assert.equal((await db.transactions.toArray()).length, 0);
  });
}

test("16: the amount on 15 changed: Split payment clears the parts and Left to pay is the new total", async () => {
  const app = await open();
  await cash4Momo2(app);
  await app.tap("Back");
  await app.tap("Close"); // 55 is a sheet with an X: no Back
  assert.equal(app.route, "Sell");
  await app.tap("Delete last digit");
  await app.keys(["9"]);
  assert.match(shown(app), /(?<!GH)₵9\.00/);
  await app.tap("Split payment");
  assert.equal(app.route, "SplitPayment");
  // ITEM 39: the old Cash 4.00 + MoMo 2.00 are gone; 16 opens with ONE Cash part for the new 9.00, nothing left to pay.
  assert.deepEqual(partsOf(app), [["cash", 900, null, null]]);
  assert.deepEqual(rows(app), ["cash"]);
  assert.doesNotMatch(shown(app), /Left to pay/);
  // And Back again keeps nothing stale: 55 then 16 with 9.00 has the same one Cash part.
  await app.tap("Back");
  await app.tap("Next");
  assert.deepEqual(partsOf(app), [["cash", 900, null, null]]);
  assert.deepEqual(rows(app), ["cash"]);
  assert.doesNotMatch(shown(app), /Left to pay/);
});

test("16: an Owe part (Juju) is kept too, and Done after coming back saves once with it", async () => {
  await recordCreditSale({ name: "Juju", amountPesewas: 500, now: Date.now() - 86_400_000 });
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Split payment");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "3.00");
  await app.tap(/^Save$/);
  await app.tap(/^Owe$/);
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  await app.tap(/^Save · Juju owes/);
  assert.equal(app.route, "SplitPayment");
  await app.tap("Back");
  assert.equal(app.route, "ReviewAndPay");
  await app.tap("Next");
  assert.deepEqual(rows(app), ["cash", "owe"]);
  const oweRow = [...walk(app.view.tree)].find((node) => node.props?.["data-split-row"] === "owe");
  assert.match(textOf(oweRow), /Juju/);
  assert.doesNotMatch(shown(app), /Left to pay/);
  const before = (await db.transactions.toArray()).length;
  await app.tap(/^Done$/);
  assert.equal(app.route, "SaleRecorded");
  assert.equal((await db.transactions.toArray()).filter((row) => row.amountPesewas === 800 && row.paymentType === "credit").length, 1);
  assert.ok((await db.transactions.toArray()).length > before);
});

// layout_v2 point 6 (17 Dec 2026): the sale is in the sale-draft store, so a tab switch no longer clears the kept
// parts (it ended "the header Home and another tab clear the kept parts"). Nothing is asked.
test("16: a tab switch keeps the kept parts and the amount; the Owed tab too", async () => {
  const app = await open();
  await cash4Momo2(app);
  await app.tap("Back");
  assert.equal(app.route, "ReviewAndPay");
  assert.ok(app.params.splitDraft, "55 keeps the parts");
  await app.tap("Close"); // 55 has no bottom bar; the tabs are on 15 below it
  assert.equal(app.route, "Sell");
  const before = JSON.stringify(app.saleDraft);
  assert.match(before, /splitDraft|saleItems|amountPesewas/, "the draft is in the store");
  await app.tab("Home");
  app.expectAtHome();
  await app.toSell();
  assert.equal(JSON.stringify(app.saleDraft), before, "the tab switch kept the draft exactly");
  assert.match(shown(app), /(?<!GH)₵8\.00|8/, "the amount is still there");
  await app.tab("Owed");
  assert.equal(app.route, "PeopleWhoOweYou");
  assert.equal(app.state.history.length, 0);
  await app.toSell();
  assert.equal(JSON.stringify(app.saleDraft), before, "and so did the Owed tab");
});

test("16: Done clears the draft: the next sale's 16 starts empty", async () => {
  const app = await open();
  await app.toSell();
  await app.keys(["8"]);
  await app.tap("Split payment");
  await app.tap("Back");
  await app.tap("Next");
  assert.deepEqual(rows(app), ["cash"]);
  await app.tap(/^Done$/);
  // V2-4: the split with no Owe part ends on Sell with the strip (it was 30 > New sale).
  app.expectSaleStrip("the split");
  assert.equal(app.route, "Sell");
  assert.equal(app.params.splitDraft, undefined);
  await app.keys(["8"]);
  await app.tap("Split payment");
  // ITEM 39: the next sale's 16 starts with its own single Cash part for 8.00, not the finished sale's draft.
  assert.deepEqual(partsOf(app), [["cash", 800, null, null]]);
});
