import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { freshShop, openAs } from "./helpers/roleApp.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// C2a items 4 to 6: rendered text and rules.

globalThis.HTMLElement ??= class {};
globalThis.localStorage ??= (() => {
  const store = new Map();
  return { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key), clear: () => store.clear() };
})();

let liveResults = new Map();
const realLiveQuery = (deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
};

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  resetBrowserBack();
  liveResults = new Map();
  setLiveQuery(realLiveQuery);
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings].map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

const byData = (node, name) => [...walk(node)].filter((child) => child?.props?.[name] !== undefined);

async function openOwed(width) {
  const app = await openPosApp({ width });
  after(() => app.restoreConsole());
  if (app.sideNav()) await app.side("PeopleWhoOweYou");
  else await app.tab("Owed");
  return app;
}

const PICK = "Pick a person to see what they owe.";

test("4: wide Owed with nobody in the filter shows one grey line in the pane, and All has the person again", async () => {
  const now = Date.now();
  await recordCreditSale({ name: "Sera", amountPesewas: 2000, dueDate: new Date(now - 3 * 86_400_000).toISOString().slice(0, 10), now: now - 5 * 86_400_000 });
  const app = await openOwed(1280);
  const pane = () => byData(app.view.tree, "data-owed-detail")[0];
  assert.doesNotMatch(textOf(pane()), /Pick a person/, "All is the default and shows its first person");
  await app.tap("Due soon");
  assert.equal(textOf(pane()).trim(), PICK);
  assert.match(byData(pane(), "data-owed-pick")[0].props.className, /text-\[15px\].*text-\[#475569\]/);
  await app.tap("All");
  assert.doesNotMatch(textOf(pane()), /Pick a person/);
  assert.match(textOf(pane()), /Sera/);
});

test("5: Customer sends has a soft hero tile and the header status reads as on Home", async () => {
  await setPreference("momoReceivingNumber", "0241234567");
  await recordCreditSale({ name: "Juju", amountPesewas: 1000, now: Date.now() - 3 * 86_400_000 });
  for (const width of [390, 1280]) {
    resetBrowserBack();
    const app = await openPosApp({ width });
    after(() => app.restoreConsole());
    const debt = (await db.debts.toArray()).find((row) => row.status === "unpaid");
    // Not signed in here, so the words are the on-this-device ones; a synced shop reads "Saved ✓" everywhere.
    // layout_v2 point 3 (V2-1d): a calm state (all fine, syncing, On this device) shows no words on the phone, only the
    // header's indicator, whose accessible name holds them; the wide sidebar still prints them under the shop.
    const names = () => [...walk(app.view.tree)].map((node) => node.props?.["aria-label"] ?? "").join(" | ");
    const words = () => (app.sideNav() ? textOf(app.sideNav()) : names()).match(/Saved on this device|Saved ✓|On this device/)?.[0];
    const onHome = words();
    assert.ok(onHome, `${width}: the status holds its words (the indicator's name on the phone, the sidebar's line on wide)`);
    await app.toHome();
    const home = [...walk(app.view.tree)].find((node) => node.type?.name === "Home");
    home.props.onNavigate("MoMoDirect", { debtId: debt.id, customerName: "Juju", amountPesewas: 500 });
    await app.settle();
    assert.equal(app.route, "MoMoDirect");
    assert.equal(words(), onHome, `${width}: the same words on Customer sends`);
    const hero = [...walk(app.view.tree)].find((node) => node.type === "section" && textOf(node).startsWith("Ask the customer to send"));
    assert.match(hero.props.className, /bg-\[#F1F5F9\]/);
    assert.doesNotMatch(hero.props.className, /bg-emerald|bg-primary|bg-status-|text-white|text-on-primary/);
  }
});

test("4: the phone has no pick line", async () => {
  const app = await openOwed(390);
  await app.tap("Due soon");
  assert.doesNotMatch(app.text(), /Pick a person/);
});

// Last in the file: freshShop() starts the phone's shops again.
test("6: the wide sidebar names a salesperson under the shop name, with no date; the owner's block is unchanged", async () => {
  const { m, shopId } = await freshShop();
  await m.shops.saveShopName("Adum Stores");
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 9e8, userId: "u-9", role: "salesperson", shopIds: [shopId], phone: "+233244123456", name: "ama owusu" });
  await m.loadAuth();
  const brand = (app) => byData(app.view.tree, "data-side-brand")[0];
  for (const width of [768, 1280]) {
    resetBrowserBack();
    const app = await openAs(m, shopId, "salesperson", { width });
    assert.match(textOf(brand(app)), /Adum Stores\s*Ama Owusu/, `${width}`);
    assert.equal(textOf(byData(brand(app), "data-side-person")[0]), "Ama Owusu");
    assert.equal(byData(brand(app), "data-side-date").length, 0, `${width}: no date`);
    app.restoreConsole();
  }
  m.resetAuthMemory();
  await m.appDb.meta.clear();
  resetBrowserBack();
  const app = await openAs(m, shopId, "owner", { width: 768 });
  assert.equal(byData(brand(app), "data-side-person").length, 0);
  assert.equal(byData(brand(app), "data-side-date").length, 1, "the owner keeps the date on the rail");
  app.restoreConsole();
});
