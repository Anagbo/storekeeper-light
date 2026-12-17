import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { splitSeedMethod } from "../src/pos/paymentAmount.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

globalThis.HTMLElement ??= class {};

// ITEM 39, rules_global.split_never_empty (15 Dec 2026): Split (16 from 55, 27 from 25/26) never opens empty.
// With no parts built it opens with ONE part for the whole amount: the method selected now (Cash or MoMo),
// else the method the previous open was seeded with, else Cash. A new selection always wins.

let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await recordCreditSale({ name: "Juju", amountPesewas: 1000, now: Date.now() - 3 * 86_400_000 });
});

const CASH = /^Cash$/;
const MOMO = /^MoMo$/;
const OWE = /^Owe$/;
const SPLIT = /Split payment$/;
const NEXT = /^Next$/;
const ITEMS = [saleLine({ productId: productIdFor(1), name: "Rice", unitPricePesewas: 800 })];
const partsOf = (app) => (app.params.splitParts ?? []).map((part) => [part.paymentMethod, part.amountPesewas, part.momoMethod ?? null]);
const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const doneEnabled = (app) => app.button(/^Done$/).props.disabled !== true;

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

async function to55(app, extra = {}) {
  await app.toSell();
  const sell = nodes(app.view.tree).find((node) => node.type?.name === "Sell");
  sell.props.onNavigate("ReviewAndPay", { saleItems: ITEMS, ...extra });
  await app.settle();
  assert.equal(app.route, "ReviewAndPay");
}

async function to25(app) {
  const debt = (await db.debts.toArray()).find((row) => row.status === "unpaid");
  await app.toHome();
  const home = nodes(app.view.tree).find((node) => node.type?.name === "Home");
  home.props.onNavigate("CollectPayment", { debtId: debt.id, customerName: "Juju" });
  await app.settle();
  assert.equal(app.route, "CollectPayment");
  await app.tap("Pay all");
}

async function to26(app) {
  await to25(app);
  await app.tap("Pay part");
  assert.equal(app.route, "CollectPayPart");
  await app.keys(["4"]);
}

test("the seed method: selected now, else remembered, else Cash; Owe seeds nothing", () => {
  assert.equal(splitSeedMethod("cash", "momo"), "cash");
  assert.equal(splitSeedMethod("momo", "cash"), "momo");
  assert.equal(splitSeedMethod(null, "momo"), "momo");
  assert.equal(splitSeedMethod(null, undefined), "cash");
  assert.equal(splitSeedMethod("owe", "momo"), "momo");
  assert.equal(splitSeedMethod("owe", undefined), "cash");
  assert.equal(splitSeedMethod("split", "nonsense"), "cash");
});

for (const [screen, to, route, amount] of [["55", to55, "ReviewAndPay", 800], ["25", to25, "CollectPayment", 1000], ["26", to26, "CollectPayPart", 400]]) {
  const split = screen === "55" ? "16" : "27";

  test(`${screen}: the owner's path: MoMo, Split, Next, Back, Next opens ${split} with the same MoMo part, Done usable`, async () => {
    const app = await open();
    await to(app);
    await app.tap(MOMO);
    await app.tap(SPLIT);
    await app.tap(NEXT);
    assert.equal(app.route, "SplitPayment");
    assert.deepEqual(partsOf(app), [["momo", amount, "direct"]]);
    await app.tap("Back");
    assert.equal(app.route, route);
    assert.equal(app.button(SPLIT).props["aria-pressed"], true, "only Split is selected after Back");
    await app.tap(NEXT);
    assert.equal(app.route, "SplitPayment");
    assert.deepEqual(partsOf(app), [["momo", amount, "direct"]], "the second open looks like the first");
    assert.ok(doneEnabled(app), "Done is in its normal state");
  });

  test(`${screen}: Split only (Cash by default), Next, Back, Next opens ${split} with Cash both times`, async () => {
    const app = await open();
    await to(app);
    await app.tap(SPLIT);
    await app.tap(NEXT);
    assert.deepEqual(partsOf(app), [["cash", amount, null]]);
    await app.tap("Back");
    await app.tap(NEXT);
    assert.deepEqual(partsOf(app), [["cash", amount, null]]);
    assert.ok(doneEnabled(app));
  });

  test(`${screen}: a new selection wins over the remembered method`, async () => {
    const app = await open();
    await to(app);
    await app.tap(MOMO);
    await app.tap(SPLIT);
    await app.tap(NEXT);
    await app.tap("Back");
    await app.tap(CASH);
    await app.tap(SPLIT);
    await app.tap(NEXT);
    assert.deepEqual(partsOf(app), [["cash", amount, null]]);
    await app.tap("Back");
    await app.tap(NEXT);
    assert.deepEqual(partsOf(app), [["cash", amount, null]], "and the new seed is the one remembered");
  });

  test(`${screen}: typed amounts on ${split} are kept across Back, not replaced by a seed`, async () => {
    const app = await open();
    await to(app);
    await app.tap(MOMO);
    await app.tap(SPLIT);
    await app.tap(NEXT);
    await app.tap("Edit MoMo amount");
    await app.type("split-draft-amount", "1.00");
    await app.tap(/^Save$/);
    const built = partsOf(app);
    assert.deepEqual(built.map(([method, pesewas]) => [method, pesewas]), [["momo", 100]]);
    await app.tap("Back");
    await app.tap(NEXT);
    assert.deepEqual(partsOf(app), built);
  });
}

test("55 opened with Split already chosen and no method ever: 16 opens with Cash", async () => {
  const app = await open();
  await to55(app, { paymentChoice: "split" });
  await app.tap(NEXT);
  assert.equal(app.route, "SplitPayment");
  assert.deepEqual(partsOf(app), [["cash", 800, null]]);
});

test("55: Owe then Split seeds no Owe part: Cash with nothing remembered, the remembered method otherwise", async () => {
  const app = await open();
  await to55(app);
  await app.tap(OWE);
  await app.tap(SPLIT);
  await app.tap(NEXT);
  assert.deepEqual(partsOf(app), [["cash", 800, null]]);
  await app.goHome();

  const again = await open();
  await to55(again);
  await again.tap(MOMO);
  await again.tap(SPLIT);
  await again.tap(NEXT);
  await again.tap("Back");
  await again.tap(OWE);
  await again.tap(SPLIT);
  await again.tap(NEXT);
  assert.deepEqual(partsOf(again), [["momo", 800, "direct"]]);
});
