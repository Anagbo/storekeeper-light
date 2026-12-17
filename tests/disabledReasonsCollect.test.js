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

// rules_global.disabled_control_reason (ITEM 46), Collect 26 (Pay part), real PosApp screen (slow tier):
// a zero amount and an amount above the balance each show their reason, tied to Received and to the
// tiles that are off; the reason goes when the amount is fine.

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

const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const byId = (app, id) => nodes(app.view.tree).find((node) => node.props.id === id);
const host = (app, label) => {
  const found = app.button(label);
  return found.type === "button" ? found : nodes(found).find((node) => node.type === "button");
};

async function to26(app) {
  const debt = (await db.debts.toArray()).find((row) => row.status === "unpaid");
  await app.toHome();
  nodes(app.view.tree).find((node) => node.type?.name === "Home").props.onNavigate("CollectPayment", { debtId: debt.id, customerName: "Juju" });
  await app.settle();
  await app.tap("Pay part");
  assert.equal(app.route, "CollectPayPart");
}

test("26: a zero amount shows “Enter payment amount”, tied to Received and to MoMo and Split payment", async () => {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await to26(app);
  const reason = byId(app, "collect-why");
  assert.ok(reason, "the reason line is there");
  assert.equal(textOf(reason), "Enter payment amount");
  for (const label of [/Received$/, /^MoMo$/, "Split payment"]) {
    const control = host(app, label);
    assert.equal(control.props.disabled, true, `${label} is disabled`);
    assert.equal(control.props["aria-describedby"], "collect-why", `${label} is tied`);
  }
  const cash = host(app, /^Cash$/);
  assert.equal(cash.props["aria-describedby"], undefined, "Cash is on, so it points at nothing");
});

test("26: above the balance the error box is the reason, tied; correcting the amount removes it", async () => {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await to26(app);
  await app.keys(["1", "5"]);
  const reason = byId(app, "collect-why");
  assert.equal(textOf(reason), "The amount is higher than this customer’s balance.");
  assert.equal(host(app, /Received$/).props["aria-describedby"], "collect-why");
  assert.equal(host(app, /^MoMo$/).props["aria-describedby"], "collect-why");
  await app.tap("Delete last digit");
  assert.equal(byId(app, "collect-why"), undefined, "the reason is gone");
  const received = host(app, /Received$/);
  assert.notEqual(received.props.disabled, true);
  assert.equal(received.props["aria-describedby"], undefined);
});
