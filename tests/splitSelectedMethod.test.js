import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { walk } from "./helpers/renderJsx.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// ITEM 32 (14 Dec 2026): Split always starts from the method selected NOW. Parts the split screen filled
// in by itself are a suggestion and are never kept across a change of the selected method; parts the
// person built or edited are kept across Back, and after Done until Cash or MoMo is tapped.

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

const partsOf = (app) => (app.params.splitParts ?? []).map((part) => [part.paymentMethod, part.amountPesewas, part.momoMethod ?? null]);
const rows = (app) => [...walk(app.view.tree)].filter((node) => node.props?.["data-split-row"] !== undefined).map((node) => node.props["data-split-row"]);
const pressed = (app, name) => app.button(name).props["aria-pressed"];
const ITEMS = [saleLine({ productId: productIdFor(1), name: "Rice", unitPricePesewas: 800 })];
const byPlaceholder = (app, placeholder) => [...walk(app.view.tree)].find((node) => node.type === "input" && node.props?.placeholder === placeholder);

async function typeInto(app, input, value) {
  input.props.onChange({ target: { value } });
  return app.settle();
}

async function to19() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await app.tap(/^Sell$/);
  await app.keys(["8"]);
  await app.tap("Owe");
  await app.tap(/New person/);
  await typeInto(app, byPlaceholder(app, "For example: Ama"), "KOFI MENSAH");
  await typeInto(app, byPlaceholder(app, "For example: 024 123 4567"), "0241112223");
  await typeInto(app, byPlaceholder(app, "GHA-000000000-0"), "GHA-123456789-0");
  [...walk(app.view.tree)].find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  await app.settle();
  await app.tap(/^A little at a time/);
  await app.type("How much each time?", "2.00");
  await app.tap("Every 2 weeks");
  await app.tap("Today");
  await app.type("Amount paid today", "3.00");
  return app;
}

async function pickMoMo19(app) {
  await app.tap(/^MoMo$/);
  await app.tap(/^Customer sends to my number/);
  assert.equal(app.route, "ALittleAtATime");
}

async function open55() {
  const app = await openPosApp();
  after(() => app.restoreConsole());
  await app.tap(/^Sell$/);
  const sell = [...walk(app.view.tree)].find((node) => node.type?.name === "Sell");
  sell.props.onNavigate("ReviewAndPay", { saleItems: ITEMS });
  await app.settle();
  return app;
}

test("19: MoMo, Split, Back, Cash, Split opens Cash for the full amount", async () => {
  const app = await to19();
  await pickMoMo19(app);
  await app.tap("Split payment");
  assert.deepEqual(rows(app), ["momo"]);
  await app.tap("Back");
  await app.tap(/^Cash$/);
  await app.tap("Split payment");
  assert.deepEqual(rows(app), ["cash"]);
});

test("19: Cash, Split, Back, MoMo, Split opens MoMo, not confirmed yet", async () => {
  const app = await to19();
  await app.tap("Split payment");
  assert.deepEqual(partsOf(app), [["cash", 300, null]]);
  await app.tap("Back");
  await pickMoMo19(app);
  await app.tap("Split payment");
  assert.deepEqual(rows(app), ["momo"]);
  assert.match(app.text().replace(/\s+/g, " "), /not confirmed yet/i);
});

test("19: a split the person edited (two parts) survives Back and reopens with the same parts", async () => {
  const app = await to19();
  await app.tap("Split payment");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "1.00");
  await app.tap(/^Save$/);
  await app.tap(/^MoMo$/);
  await app.type("split-draft-amount", "2.00");
  await app.tap(/^Save$/);
  await app.tap(/^Customer sends to my number/);
  const built = partsOf(app);
  assert.deepEqual(built, [["cash", 100, null], ["momo", 200, "direct"]]);
  await app.tap("Back");
  await app.tap("Split payment");
  assert.deepEqual(partsOf(app), built);
});

test("19: after Done the parts stay; Cash drops them and Split opens with Cash", async () => {
  const app = await to19();
  await pickMoMo19(app);
  await app.tap("Split payment");
  await app.tap(/^Done$/);
  assert.equal(app.route, "ALittleAtATime");
  assert.equal(pressed(app, "Split payment"), true);
  assert.deepEqual((app.params.firstPaymentParts ?? []).map((part) => [part.paymentMethod, part.amountPesewas]), [["momo", 300]]);
  await app.tap(/^Cash$/);
  assert.deepEqual(app.params.firstPaymentParts ?? [], []);
  await app.tap("Split payment");
  assert.deepEqual(partsOf(app), [["cash", 300, null]]);
});

test("55: Cash, Split, Back, MoMo, Split opens MoMo (not confirmed yet)", async () => {
  const app = await open55();
  await app.tap(/Split payment$/);
  await app.tap("Next");
  assert.deepEqual(partsOf(app), [["cash", 800, null]]);
  await app.tap("Back");
  await app.tap(/^MoMo$/);
  await app.tap(/Split payment$/);
  await app.tap("Next");
  assert.deepEqual(partsOf(app), [["momo", 800, "direct"]]);
});

test("55: MoMo, Split, Back, Cash, Split opens Cash for the full amount", async () => {
  const app = await open55();
  await app.tap(/^MoMo$/);
  await app.tap(/Split payment$/);
  await app.tap("Next");
  assert.deepEqual(partsOf(app), [["momo", 800, "direct"]]);
  await app.tap("Back");
  await app.tap(/^Cash$/);
  await app.tap(/Split payment$/);
  await app.tap("Next");
  assert.deepEqual(partsOf(app), [["cash", 800, null]]);
});

test("55: a split the person edited survives Back and reopens with the same parts", async () => {
  const app = await open55();
  await app.tap(/Split payment$/);
  await app.tap("Next");
  await app.tap("Edit Cash amount");
  await app.type("split-draft-amount", "3.00");
  await app.tap(/^Save$/);
  const built = partsOf(app);
  assert.deepEqual(built, [["cash", 300, null]]);
  await app.tap("Back");
  await app.tap(/^MoMo$/);
  await app.tap(/Split payment$/);
  await app.tap("Next");
  assert.deepEqual(partsOf(app), built);
});
