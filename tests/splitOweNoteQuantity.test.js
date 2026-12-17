import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { productIdFor } from "./helpers/builders.js";

globalThis.HTMLElement ??= class {};
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps.map((dep) => (typeof dep === "number" && dep > 1e12 ? "now" : dep)))}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

// A3 item 4 (backlog L212a): a split sale with an Owe part saves the debt note with each item's
// quantity, as the plain credit path does, so 29 and 43 read "Sugar × 2.5 kg", not "Sugar".

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.saveAttempts].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

test("16 with an Owe part and a kg item: the open debt entry on 29/43 shows Sugar × 2.5 kg", async () => {
  // Juju owes already (so 17 lists her); this sale adds a new entry to her open debt.
  const { customerId } = await recordCreditSale({ name: "Juju", amountPesewas: 500, now: Date.now() - 86_400_000 });
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await app.toHome();
  const home = [...walk(app.view.tree)].find((node) => node.type?.name === "Home");
  const sugar = { productId: productIdFor(7), name: "Sugar", quantityMilli: 2500, unit: "kg", unitPricePesewas: 600 };
  home.props.onNavigate("SplitPayment", { amountPesewas: 1500, saleItems: [sugar] });
  await app.settle();
  assert.equal(app.route, "SplitPayment");
  await app.tap(/^Cash$/);
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "5.00");
  await app.tap(/^Save$/);
  await app.tap(/^Owe$/);
  await app.tap(/^JJuju/);
  await app.tap(/^Next/);
  await app.tap(/^Save · Juju owes/);
  assert.equal(app.route, "SplitPayment");
  await app.tap(/^Done$/);
  assert.equal(app.route, "SaleRecorded");

  const [debt] = await db.debts.where("customerId").equals(customerId).toArray();
  assert.match(debt.note, /Sugar × 2\.5 kg/, "the debt note keeps the quantity");
  assert.doesNotMatch(debt.note, /Sugar(?! ×)/);

  const view = [...walk(app.view.tree)].find((node) => node.type?.name === "SaleRecorded");
  assert.ok(view, "on 30");
  await app.goHome();
  liveResults = new Map();
  const homeAgain = [...walk(app.view.tree)].find((node) => node.type?.name === "Home");
  homeAgain.props.onNavigate("DebtorDetail", { debtId: debt.id });
  await app.settle();
  for (let i = 0; i < 5 && /Loading/.test(app.text()); i += 1) await app.settle();
  assert.equal(app.route, "DebtorDetail");
  const section = [...walk(app.view.tree)].find((node) => node.type === "section" && /Open debt entries/.test(textOf(node)));
  const entries = section ? textOf(section) : app.text();
  assert.match(entries, /Sugar × 2\.5 kg/);
});
