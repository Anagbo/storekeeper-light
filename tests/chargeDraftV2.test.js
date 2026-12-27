import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { walk } from "./helpers/renderJsx.js";

// layout_v2 point 8 step a (V2-3): Review and pay (55) reads and writes the sale-draft store's charge draft
// (paymentChoice, splitDraft, creditReason). They survive a tab switch and every trip away; the store ends them
// with the sale (saved, or the cart or amount emptied); the Back targets of 61, 62, 17, 18, 19, 16 and 27 return
// to 55 as before, with everything they had. No money rule changes: the saves are asserted as before.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  await Promise.all([db.products, db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await recordCreditSale({ name: "Juju", amountPesewas: 500, now: Date.now() - 86_400_000 });
});

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

// The selected choice on 55: the payment tile (or the Split button) whose aria-pressed is true.
const CHOICES = { Cash: "cash", MoMo: "momo", Owe: "owe", "Split payment": "split" };
function chosen(app) {
  const pressed = [...walk(app.view.tree)].filter((node) => node.type === "button" && node.props?.["aria-pressed"] === true);
  const labels = pressed.map((node) => node.props["aria-label"] ?? Object.keys(CHOICES).find((label) => JSON.stringify(node.props.children ?? "").includes(label)));
  return labels.map((label) => CHOICES[label]).filter(Boolean);
}
const charge = (app) => app.saleDraft.ReviewAndPay ?? {};
const bottom = (app) => [...walk(app.view.tree)].filter((node) => (node.type === "button" || /Button$/.test(node.type?.name ?? "")) && node.props?.["data-look"] === "main").at(-1);

// 15 with 8.00, Next: 55.
async function to55(app, digits = ["8"]) {
  await app.toSell();
  await app.keys(digits);
  await app.tap(/^Next · /);
  assert.equal(app.route, "ReviewAndPay");
}

// Away and back: a tab switch (the Home slot, then the Owed slot) and Sell again.
async function tabSwitch(app) {
  await app.tab("Home");
  app.expectAtHome();
  await app.tab("Owed");
  assert.equal(app.route, "PeopleWhoOweYou");
  await app.toSell();
  assert.equal(app.route, "Sell");
}

test("the payment choice survives a tab switch: MoMo is still chosen on 55, and Next still opens 61", async () => {
  const app = await open();
  await to55(app);
  await app.tap("MoMo");
  assert.equal(charge(app).paymentChoice, "momo", "in the store");
  assert.equal("paymentChoice" in app.state.params, false, "not in 55's route params");
  await app.tap("Close");
  assert.equal(app.route, "Sell");
  await tabSwitch(app);
  await app.tap(/^Next · /);
  assert.deepEqual(chosen(app), ["momo"]);
  await app.tap("Next");
  assert.equal(app.route, "MoMoChoice");
  assert.equal(await db.transactions.count(), 1, "nothing saved (the one row is Juju’s old credit)");
});

test("the split draft survives a tab switch: 16 opens again with the same Cash and MoMo parts", async () => {
  const app = await open();
  await to55(app);
  await app.tap("Split payment");
  await app.tap("Next");
  assert.equal(app.route, "SplitPayment");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "4.00");
  await app.tap(/^Save$/);
  await app.tap(/^MoMo$/);
  await app.type("split-draft-amount", "4.00");
  await app.tap(/^Save$/);
  await app.tap(/^Customer sends to my number/);
  assert.equal(app.route, "SplitPayment");
  await app.tap("Back");
  assert.equal(app.route, "ReviewAndPay");
  assert.ok(Array.isArray(charge(app).splitDraft?.splitParts), "the parts are in the store's charge draft");
  await app.tap("Close");
  await tabSwitch(app);
  await app.tap(/^Next · /);
  assert.deepEqual(chosen(app), ["split"]);
  await app.tap("Next");
  assert.equal(app.route, "SplitPayment");
  assert.deepEqual(app.params.splitParts.map((part) => [part.paymentMethod, part.amountPesewas]), [["cash", 400], ["momo", 400]]);
});

test("the credit reason survives a tab switch: 18 shows it again for the same sale", async () => {
  const app = await open();
  await to55(app);
  await app.tap("Owe");
  await app.tap("Next");
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  assert.equal(app.route, "WhenWillTheyPay");
  await app.type("credit-reason", "School fees");
  await app.tap("Back");
  assert.equal(app.route, "WhoOwesYou");
  await app.tap("Back");
  assert.equal(app.route, "ReviewAndPay");
  assert.equal(charge(app).creditReason, "School fees", "the reason is in the store's charge draft");
  await app.tap("Close");
  await tabSwitch(app);
  await app.tap(/^Next · /);
  assert.deepEqual(chosen(app), ["owe"]);
  await app.tap("Next");
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  assert.equal(app.input("credit-reason").props.value, "School fees");
  await app.tap(/^Save · /);
  const credit = (await db.transactions.toArray()).find((row) => row.amountPesewas === 800 && row.paymentType === "credit");
  assert.equal(credit.creditReason, "School fees", "saved with the reason, as before");
});

test("the store clears on save: after a Cash sale the next 55 starts on Cash with nothing kept", async () => {
  const app = await open();
  await to55(app);
  await app.tap("Owe");
  await app.tap("Cash");
  await app.tap(/^Done$/);
  // V2-4: Sell with the strip (it was 30, then its Done); the whole sale draft is gone (checked by the helper).
  app.expectSaleStrip("the cash sale");
  const sale = (await db.transactions.toArray()).find((row) => row.amountPesewas === 800 && row.payment_method === "cash");
  assert.ok(sale, "one cash sale of 8.00");
  await to55(app, ["5"]);
  assert.deepEqual(chosen(app), ["cash"]);
  // Only the open sheet is noted (step b); no choice, split parts or reason from the last sale.
  const { chargeOpen: _open, ...kept } = charge(app);
  assert.deepEqual(kept, {});
});

test("the store clears on a credit save too, and when the amount is emptied", async () => {
  const app = await open();
  await to55(app);
  await app.tap("Owe");
  await app.tap("Close");
  assert.equal(charge(app).paymentChoice, "owe");
  // Emptying the keypad amount with its own control ends the sale in progress: the choice goes with it.
  await app.tap("Delete last digit");
  assert.equal(charge(app).paymentChoice, undefined, "emptied: the charge draft is gone");
  await app.keys(["6"]);
  await app.tap(/^Next · /);
  assert.deepEqual(chosen(app), ["cash"], "the next sale starts on Cash");
  await app.tap("Owe");
  await app.tap("Next");
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  await app.type("credit-reason", "Rice");
  await app.tap(/^Save · /);
  assert.equal(app.saleDraft.ReviewAndPay, undefined, "a saved credit ends the charge draft");
});

test("Back from 61, 62, 17, 18, 19, 16 and 27 returns to 55 with its choice and the whole sale", async () => {
  const app = await open();
  await to55(app);
  const back55 = (choice, label) => {
    assert.equal(app.route, "ReviewAndPay", `${label}: back on 55`);
    assert.deepEqual(chosen(app), [choice], `${label}: ${choice} still chosen`);
    assert.equal(app.params.amountPesewas, 800, `${label}: the same total`);
  };

  // 61 and 62 (MoMo).
  await app.tap("MoMo");
  await app.tap("Next");
  assert.equal(app.route, "MoMoChoice");
  await app.tap("Back");
  back55("momo", "61");
  await app.tap("Next");
  await app.tap(/^Customer sends to my number/);
  assert.equal(app.route, "MoMoDirect");
  await app.tap("Back");
  assert.equal(app.route, "MoMoChoice");
  await app.tap("Back");
  back55("momo", "62 > 61");

  // 17, 18 and 19 (Owe), with the reason typed on 18.
  await app.tap("Owe");
  await app.tap("Next");
  assert.equal(app.route, "WhoOwesYou");
  await app.tap("Back");
  back55("owe", "17");
  await app.tap("Next");
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  await app.type("credit-reason", "Sugar");
  await app.tap(/A little at a time/);
  assert.equal(app.route, "ALittleAtATime");
  await app.type("How much each time?", "2");
  await app.tap("Today");
  await app.type("Amount paid today", "2.00");
  await app.tap(/Split payment$/);
  assert.equal(app.route, "SplitPayment", "27 from 19");
  await app.tap("Back");
  assert.equal(app.route, "ALittleAtATime", "27 > 19");
  await app.tap("Back");
  assert.equal(app.route, "WhenWillTheyPay", "19 > 18");
  assert.equal(app.input("credit-reason").props.value, "Sugar");
  await app.tap("Back");
  await app.tap("Back");
  back55("owe", "18 > 17");
  assert.equal(charge(app).creditReason, "Sugar", "18's reason came back to 55");

  // 16 (Split), with the reason carried on to it.
  await app.tap("Split payment");
  await app.tap("Next");
  assert.equal(app.route, "SplitPayment");
  assert.equal(app.params.creditReason, "Sugar", "55 hands the reason on, as before");
  await app.tap("Back");
  back55("split", "16");
  assert.equal(await db.transactions.count(), 1, "nothing saved on the way (the one row is Juju’s old credit)");
  assert.equal(bottom(app).props.disabled, false);
});
