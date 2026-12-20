import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};

// ITEM 33, rules_global.one_path_select_first_collect (14 Dec 2026): on the Collect sheet (25) and Pay part (26)
// Cash, MoMo and Split payment only SELECT; the main button reads Received with Cash (records) and Next with
// MoMo or Split payment (saves nothing, opens 61 or 27). The choice survives Back; Split opens 27 with the
// method selected NOW holding the whole amount, never a prefill kept from an earlier open (ITEM 32).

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

async function open() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  return app;
}

const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const partsOf = (app) => (app.params.splitParts ?? []).map(({ paymentMethod, amountPesewas, momoMethod, verification }) => ({ paymentMethod, amountPesewas, momoMethod, verification }));
const pressed = (app, label) => app.button(label).props["aria-pressed"];
const CASH = /^Cash$/;
const MOMO = /^MoMo$/;
const SPLIT = /Split payment$/;
const MAIN = /^(Received|Next)$/;
const mainLabel = (app) => textOf(app.button(MAIN)).replace(/\s+/g, " ").trim();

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

const recorded = async () => (await db.payments.toArray()).map(({ amountPesewas, paymentMethod }) => ({ amountPesewas, paymentMethod }));

for (const [screen, to, route, amount] of [["25", to25, "CollectPayment", 1000], ["26", to26, "CollectPayPart", 400]]) {
  test(`${screen}: Cash, MoMo and Split payment only select; nothing navigates or is saved; Received with Cash, Next with the others`, async () => {
    const app = await open();
    await to(app);
    assert.equal(pressed(app, CASH), true, "Cash is selected by default");
    assert.equal(mainLabel(app), "Received");
    for (const [label, others] of [[MOMO, [CASH, SPLIT]], [SPLIT, [CASH, MOMO]], [CASH, [MOMO, SPLIT]]]) {
      await app.tap(label);
      assert.equal(app.route, route, `${label}: nothing navigates`);
      assert.equal(pressed(app, label), true, `${label} is selected`);
      for (const other of others) assert.equal(pressed(app, other), false, `${other} is not selected`);
      assert.equal(mainLabel(app), label === CASH ? "Received" : "Next");
    }
    assert.deepEqual(await recorded(), [], "nothing is recorded by a tap on a tile");
  });

  test(`${screen}: the selected Split payment tile is mint with a 2px dark-green border and the tick (never dashed)`, async () => {
    const app = await open();
    await to(app);
    const split = () => app.button(SPLIT);
    assert.doesNotMatch(String(split().props.className), /(^|\s)bg-light!?(\s|$)/);
    await app.tap(SPLIT);
    assert.doesNotMatch(String(split().props.className), /border-dashed/);
    assert.match(String(split().props.className), /\bborder-primary-alt\b/);
    assert.match(String(split().props.className), /(^|\s)bg-light!?(\s|$)/);
    // owed_redesign: on 25 the choice is an option card (data-option-tick); 26 keeps the add tile (data-add-tick).
    assert.ok(nodes(split()).some((node) => node.props["data-add-tick"] !== undefined || node.props["data-option-tick"] !== undefined), "the tick shows");
  });

  test(`${screen}: Next with MoMo opens 61 with the amount; Back returns with MoMo still selected and the same amount`, async () => {
    const app = await open();
    await to(app);
    await app.tap(MOMO);
    await app.tap(/^Next$/);
    assert.equal(app.route, "MoMoChoice");
    assert.equal(app.params.amountPesewas, amount);
    await app.tap("Back");
    assert.equal(app.route, route);
    assert.equal(pressed(app, MOMO), true);
    assert.equal(mainLabel(app), "Next");
    if (screen === "25") assert.equal(pressed(app, "Pay all"), true, "Pay all is kept");
    else assert.equal(app.amountShown("Amount to collect").replace(/[^\d.]/g, ""), "4.00");
    assert.deepEqual(await recorded(), []);
  });

  test(`${screen}: Next with Split payment opens 27 with the selected method for the whole amount`, async () => {
    for (const [method, part] of [[CASH, { paymentMethod: "cash", amountPesewas: amount, momoMethod: undefined, verification: undefined }], [MOMO, { paymentMethod: "momo", amountPesewas: amount, momoMethod: "direct", verification: undefined }]]) {
      const app = await open();
      await to(app);
      await app.tap(method);
      await app.tap(SPLIT);
      await app.tap(/^Next$/);
      assert.equal(app.route, "SplitPayment");
      assert.deepEqual(partsOf(app), [part]);
      if (method === MOMO) assert.match(app.text().replace(/\s+/g, " "), /Not confirmed yet/);
      await app.tap("Back");
      assert.equal(app.route, route);
      assert.equal(pressed(app, SPLIT), true, "Split payment is still selected after Back");
      assert.deepEqual(await recorded(), []);
      await app.goHome();
    }
  });

  test(`${screen}: the second Split open follows the method selected now (ITEM 32 on 27)`, async () => {
    for (const [first, second, expected] of [[CASH, MOMO, "momo"], [MOMO, CASH, "cash"]]) {
      const app = await open();
      await to(app);
      await app.tap(first);
      await app.tap(SPLIT);
      await app.tap(/^Next$/);
      assert.equal(app.route, "SplitPayment");
      await app.tap("Back");
      await app.tap(second);
      await app.tap(SPLIT);
      await app.tap(/^Next$/);
      assert.deepEqual(partsOf(app).map((part) => [part.paymentMethod, part.amountPesewas]), [[expected, amount]]);
      await app.goHome();
    }
  });

  test(`${screen}: parts the person built on 27 are kept across Back`, async () => {
    const app = await open();
    await to(app);
    await app.tap(SPLIT);
    await app.tap(/^Next$/);
    await app.tap("Edit Cash amount");
    await app.type("split-draft-amount", "1.00");
    await app.tap(/^Save$/);
    assert.deepEqual(partsOf(app).map((part) => [part.paymentMethod, part.amountPesewas]), [["cash", 100]]);
    await app.tap("Back");
    await app.tap(SPLIT);
    await app.tap(/^Next$/);
    assert.deepEqual(partsOf(app).map((part) => [part.paymentMethod, part.amountPesewas]), [["cash", 100]]);
  });

  test(`${screen}: Received with Cash records the collection once, as Cash`, async () => {
    const app = await open();
    await to(app);
    await app.tap(MOMO);
    await app.tap(CASH);
    await app.tap(/^Received$/);
    assert.equal(app.route, "PaymentReceived");
    assert.deepEqual(await recorded(), [{ amountPesewas: amount, paymentMethod: "cash" }]);
  });
}

test("26: zero amount disables MoMo, Split payment and the main button; Cash may stay selected", async () => {
  const app = await open();
  await to25(app);
  await app.tap("Pay part");
  assert.equal(pressed(app, CASH), true);
  for (const label of [MOMO, SPLIT, /^Received$/]) assert.equal(app.button(label).props.disabled, true, `${label} disabled at 0.00`);
});

test("26: MoMo selected and the amount cleared: Next is disabled and does nothing", async () => {
  const app = await open();
  await to26(app);
  await app.tap(MOMO);
  await app.tap("Delete last digit");
  const next = app.button(/^Next$/);
  assert.equal(next.props.disabled, true);
  await next.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
  await app.settle();
  assert.equal(app.route, "CollectPayPart");
});
