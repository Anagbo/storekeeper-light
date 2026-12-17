import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};

// layout_v2 point 6 (the 25 case, 17 Dec 2026): a tab tap on 25 (Collect) with a kept received MoMo part
// asks the same Leave question as Back from 25. Stay keeps the parts; Leave drops them. It is the only
// tab tap that asks. Real PosApp screens; the kept parts are seeded in the route params of 25
// (collectSplitDraft), which is where Back from 27 leaves them.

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
const dialogs = (tree) => nodes(tree).filter((node) => node.props.role === "alertdialog");

const KEPT = {
  totalPesewas: 1000,
  splitParts: [
    { paymentMethod: "cash", amountPesewas: 700 },
    { paymentMethod: "momo", amountPesewas: 300, momoMethod: "direct", verification: "merchant_confirmed" }
  ]
};

async function to25(app, extra = {}) {
  const debt = (await db.debts.toArray()).find((row) => row.status === "unpaid");
  await app.toHome();
  const home = nodes(app.view.tree).find((node) => node.type?.name === "Home");
  home.props.onNavigate("CollectPayment", { debtId: debt.id, customerName: "Juju", ...extra });
  await app.settle();
  assert.equal(app.route, "CollectPayment");
}

test("25 with a kept received MoMo part: a tab tap asks the Leave question; Stay keeps the parts", async () => {
  const app = await open();
  await to25(app, { collectSplitDraft: KEPT });
  await app.tab("Items");
  assert.equal(dialogs(app.view.tree).length, 1, "the leave question");
  assert.match(app.text(), /(?<!GH)₵3\.00 MoMo was already received and will not be recorded\. Leave anyway\?/);
  await app.tap(/^Stay$/);
  assert.equal(dialogs(app.view.tree).length, 0);
  assert.equal(app.route, "CollectPayment");
  assert.equal(app.params.collectSplitDraft?.splitParts?.length, 2, "the parts are kept");
});

test("25 with a kept received MoMo part: Leave opens the tab and drops the parts", async () => {
  const app = await open();
  await to25(app, { collectSplitDraft: KEPT });
  await app.tab("Items");
  await app.tap(/^Leave/);
  assert.equal(dialogs(app.view.tree).length, 0);
  assert.equal(app.route, "MyItems");
  await to25(app);
  assert.equal(app.params.collectSplitDraft, undefined, "a new collection starts with no kept parts");
});

test("25 with nothing kept: a tab tap does not ask", async () => {
  const app = await open();
  await to25(app);
  await app.tab("Items");
  assert.equal(dialogs(app.view.tree).length, 0);
  assert.equal(app.route, "MyItems");
});

test("25 with a kept Cash-only part: a tab tap does not ask (nothing was received by MoMo)", async () => {
  const app = await open();
  await to25(app, { collectSplitDraft: { totalPesewas: 1000, splitParts: [{ paymentMethod: "cash", amountPesewas: 1000 }] } });
  await app.tab("Owed");
  assert.equal(dialogs(app.view.tree).length, 0);
  assert.equal(app.route, "PeopleWhoOweYou");
});

test("a tab tap anywhere else does not ask (Sell, then Owed)", async () => {
  const app = await open();
  await app.toSell();
  await app.tab("Owed");
  assert.equal(dialogs(app.view.tree).length, 0);
  assert.equal(app.route, "PeopleWhoOweYou");
});
