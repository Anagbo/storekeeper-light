import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setupChecklist } from "../src/pos/setupChecklist.js";
import { becomeRole, freshShop, goTo, has, openAs, reloadQueries } from "./helpers/roleApp.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.setup_checklist, the check that comes with the first load: the rows from facts, the facts read together,
// “not known” until every one is read, and “Skip for now” kept on this phone only.

const FACTS = { sellMode: "items", itemCount: 0, unpricedCount: 0, offersMomo: true, momoNumberSaved: false, connected: false, managesStaff: true, salespersonCount: 0 };
const ids = (facts) => setupChecklist({ ...FACTS, ...facts }).rows.map((row) => row.id);
const counted = (facts) => { const { done, total } = setupChecklist({ ...FACTS, ...facts }); return `${done} of ${total}`; };

test("the rows, their order, the screen each opens and what is done, for every combination of the facts", () => {
  const either = [false, true];
  let combinations = 0;
  for (const sellMode of ["items", "numbers"]) for (const itemCount of [0, 3]) for (const unpricedCount of itemCount ? [0, 1, 3] : [0])
    for (const offersMomo of either) for (const momoNumberSaved of either) for (const connected of either) for (const managesStaff of either) for (const salespersonCount of [0, 2]) {
      const facts = { sellMode, itemCount, unpricedCount, offersMomo, momoNumberSaved, connected, managesStaff, salespersonCount };
      const items = sellMode === "items";
      const expected = [
        ...(items ? [["items", "MyItems", itemCount > 0]] : []),
        ...(items && unpricedCount > 0 ? [["prices", "MyItems", false]] : []),
        ...(offersMomo ? [["momo", "MoMoSetup", momoNumberSaved]] : []),
        ["connect", "ConnectShop", connected],
        ...(managesStaff && connected ? [["staff", "AddSalesperson", salespersonCount > 0]] : [])
      ];
      const list = setupChecklist(facts);
      const at = JSON.stringify(facts);
      assert.deepEqual(list.rows.map((row) => [row.id, row.route, row.done]), expected, at);
      const required = expected.filter(([id]) => id !== "staff");
      assert.equal(list.total, required.length, `${at}: the salesperson row is not counted in {total}`);
      assert.equal(list.done, required.filter(([, , done]) => done).length, `${at}: nor in {done}`);
      assert.equal(list.rows.find((row) => row.id === "prices")?.n, items && unpricedCount > 0 ? unpricedCount : undefined, at);
      combinations += 1;
    }
  assert.equal(combinations, 256);
});

test("the words' own cases: a new shop, an item without a price, Just numbers, only the salesperson left", () => {
  assert.equal(counted(), "0 of 3");
  assert.deepEqual(ids(), ["items", "momo", "connect"], "no salesperson row before the shop is connected");
  assert.deepEqual(ids({ connected: true }), ["items", "momo", "connect", "staff"]);
  assert.equal(counted({ connected: true }), "1 of 3", "not counted");
  assert.equal(counted({ itemCount: 1 }), "1 of 3", "a priced item ticks its row");
  assert.equal(counted({ itemCount: 1, unpricedCount: 1 }), "1 of 4", "the price row is counted while it shows");
  assert.deepEqual(ids({ sellMode: "numbers", itemCount: 2, unpricedCount: 2 }), ["momo", "connect"]);
  assert.equal(counted({ itemCount: 1, momoNumberSaved: true, connected: true }), "3 of 3", "the optional row does not keep it open");
});

test("the price row shows and is counted for 1 to 20 items without a price, not for 21 or 180 (PRICE ROW LIMIT)", () => {
  for (const [n, shows] of [[1, true], [20, true], [21, false], [180, false]]) {
    const facts = { itemCount: 200, unpricedCount: n };
    assert.deepEqual(ids(facts), shows ? ["items", "prices", "momo", "connect"] : ["items", "momo", "connect"], `${n} items`);
    assert.equal(counted(facts), shows ? "1 of 4" : "1 of 3", `${n} items`);
    // With the rest done, only a price row that shows keeps the card open.
    assert.equal(counted({ ...facts, momoNumberSaved: true, connected: true }), shows ? "3 of 4" : "3 of 3", `${n} items, the rest done`);
  }
});

test("the price row on the card: 1 item, and from 2 on {n} items", async () => {
  const { default: SetupChecklistCard } = await loadJsx("src/pos/SetupChecklistCard.jsx");
  for (const [n, words] of [[1, "Set a price for 1 item"], [2, "Set a price for 2 items"], [11, "Set a price for 11 items"]]) {
    const view = render({ type: SetupChecklistCard, props: { checklist: setupChecklist({ ...FACTS, itemCount: 12, unpricedCount: n }), onNavigate() {} } });
    const row = [...walk(view.tree)].find((node) => typeof node.type === "string" && node.props?.["data-setup-row"] === "prices");
    assert.equal(textOf(row), words);
  }
});

const newShop = async (role = null, env = {}) => {
  const made = await freshShop({ env });
  if (role) await becomeRole(made.m, made.shopId, role);
  return made;
};

test("the facts are the shop's own: choice, items, prices, MoMo number, connection, staff", async () => {
  const { m, shopId } = await newShop("owner");
  const read = () => m.setup.readSetupFacts(shopId);
  assert.deepEqual(await read(), { shopId, skipped: false, sellMode: "numbers", itemCount: 0, unpricedCount: 0, momoNumberSaved: false, connected: false, salespersonCount: 0 });

  await m.preferences.saveSellMode("items");
  await m.products.createProduct({ name: "Rice", pricePesewas: 1500 });
  await m.products.createProduct({ name: "Milo" });
  await m.db.products.add({ id: "old", name: "Old milk", active: true, defaultPricePesewas: 0, createdAt: 1, updatedAt: 1 });
  await m.db.products.add({ id: "off", name: "Not sold", active: false, defaultPricePesewas: null, createdAt: 1, updatedAt: 1 });
  let facts = await read();
  assert.equal(facts.sellMode, "items");
  assert.equal(facts.itemCount, 3, "not the item that is no longer sold");
  assert.equal(facts.unpricedCount, 2, "no price and an old price of 0 both say No price yet");

  await m.preferences.setPreference("momoReceivingNumber", "0241234567");
  assert.equal((await read()).momoNumberSaved, true, "the number customers send to (63)");
  await m.preferences.setPreference("momoReceivingNumber", "");
  assert.equal((await read()).momoNumberSaved, false, "switched off again");
  await m.preferences.setPreference("paystackPayoutNumber", "0241234567");
  assert.equal((await read()).momoNumberSaved, true, "the number saved on 60");

  // Connected, and this phone never had a staff list: not known, never “none”.
  await m.appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
  facts = await read();
  assert.equal(facts.connected, true);
  assert.equal(facts.salespersonCount, null);
  await m.db.syncState.put({ key: "staffNames", staff: [{ userId: "u-1", name: "Ama" }] });
  assert.equal((await read()).salespersonCount, 0, "the owner is not a salesperson");
  await m.db.syncState.put({ key: "staffNames", staff: [{ userId: "u-1", name: "Ama" }, { userId: "u-2", name: "Kofi" }] });
  assert.equal((await read()).salespersonCount, 1);
});

test("nothing saved: the item rows follow where Sell opens; a saved choice stays as it is", async () => {
  const { m, shopId } = await newShop("owner");
  const rows = async () => ids(await m.setup.readSetupFacts(shopId));
  assert.deepEqual(await rows(), ["momo", "connect"], "no item: the keypad, no item rows");
  await m.products.createProduct({ name: "Milo" });
  assert.deepEqual(await rows(), ["items", "prices", "momo", "connect"], "an item to sell: With items");
  assert.equal((await m.shops.getShopRecord()).sellMode, undefined, "reading saves nothing");
  await m.preferences.saveSellMode("numbers");
  assert.deepEqual(await rows(), ["momo", "connect"], "Just numbers saved, with an item");
});

test("With items saved and no item yet: Add items shows", async () => {
  const { m, shopId } = await newShop("owner");
  await m.preferences.saveSellMode("items");
  assert.deepEqual(ids(await m.setup.readSetupFacts(shopId)), ["items", "momo", "connect"]);
});

test("47, Preferences: How do you want to sell? is the choice of 21, saved on the shop record; a salesperson has no row", async () => {
  const { m, shopId } = await newShop();
  const nodes = (app, name) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
  const row = (app) => nodes(app, "data-sell-choice")[0];
  const chips = (app) => nodes(app, "data-sell-choice-value").map((node) => [textOf(node), node.props["aria-pressed"]]);
  const owner = await openAs(m, shopId, "owner");
  try {
    await goTo(owner, "SettingsProfitTools");
    assert.match(textOf(row(owner)), /^How do you want to sell\?/);
    assert.deepEqual(chips(owner), [["Just numbers", true], ["With items", false]], "nothing saved and no item: the keypad, as Sell opens");
    await m.db.outbox.clear();
    nodes(owner, "data-sell-choice-value")[1].props.onClick();
    await owner.settle();
    reloadQueries();
    await owner.settle();
    assert.deepEqual(chips(owner), [["Just numbers", false], ["With items", true]]);
    assert.equal((await m.shops.getShopRecord()).sellMode, "items", "where 21 saves it");
    assert.ok((await m.db.outbox.toArray()).some((record) => record.table === "shop" && record.recordId === shopId), "waits to be sent");
    assert.equal((await m.setup.readSetupFacts(shopId)).sellMode, "items", "the setup card reads the same field");
  } finally { owner.restoreConsole(); }
  const seller = await openAs(m, shopId, "salesperson");
  try {
    await goTo(seller, "SettingsProfitTools");
    assert.equal(row(seller), undefined);
    assert.doesNotMatch(seller.text(), /How do you want to sell/);
  } finally { seller.restoreConsole(); }
});

for (const width of [undefined, 1280]) {
  test(`32 with nobody owing, ${width ?? "phone"}: only a person who may add debts is told to tap Add debt`, async () => {
    const { m, shopId } = await newShop();
    for (const [role, words] of [["owner", "No debts yet. Tap Add debt when someone buys on credit."], ["salesperson", "No debts yet."]]) {
      const app = await openAs(m, shopId, role, { width });
      try {
        await goTo(app, "PeopleWhoOweYou");
        const lines = [...walk(app.view.tree)].filter((node) => node.type === "p" && node.props?.["data-empty-hint"] !== undefined);
        assert.deepEqual(lines.map(textOf), [words], role);
        assert.equal(has(app, /Add debt/), role === "owner", `${role}: the button`);
      } finally { app.restoreConsole(); }
    }
  });
}

// The hook, with the answer of the live query given by the test.
let restore = () => {};
afterEach(() => { restore(); setLiveQuery(() => undefined); });
function hookIn(m, answer) {
  let seen;
  setLiveQuery(() => answer.facts);
  const view = render({ type: function Probe() { seen = m.setup.useSetupChecklist(); return null; }, props: {} }, { unmount: true });
  return () => { view.rerender(); return seen; };
}
const known = (shopId, facts = {}) => ({ shopId, skipped: false, sellMode: "items", itemCount: 0, unpricedCount: 0, momoNumberSaved: false, connected: false, salespersonCount: 0, ...facts });

test("not known until every answer is read, then the rows; a finished or skipped shop has none", async () => {
  const { m, shopId } = await newShop("owner");
  const answer = { facts: undefined };
  const now = hookIn(m, answer);
  assert.equal(now(), undefined, "nothing read yet: not known, not “nothing done”");
  answer.facts = known("another-shop");
  assert.equal(now(), undefined, "the facts of the shop that was open before");
  answer.facts = known(shopId, { connected: true, salespersonCount: null });
  assert.equal(now(), undefined, "connected, and the staff list is not known");
  answer.facts = known(shopId);
  assert.deepEqual([now().done, now().total, now().rows.map((row) => row.id)], [0, 2, ["items", "connect"]], "no MoMo row: the app does not offer 60 in this build");
  answer.facts = known(shopId, { connected: true });
  assert.deepEqual(now().rows.map((row) => row.id), ["items", "connect", "staff"], "connected, and the list says nobody yet");
  answer.facts = known(shopId, { itemCount: 1, connected: true, salespersonCount: null });
  assert.equal(now(), null, "finished: the staff list is not waited for");
  answer.facts = known(shopId, { skipped: true });
  assert.equal(now(), null);
});

test("the MoMo row shows where the app offers 60", async () => {
  const { m, shopId } = await newShop("owner", { VITE_ENABLE_MOMO_PHONE_REQUEST: "true" });
  const now = hookIn(m, { facts: known(shopId) });
  assert.deepEqual(now().rows.map((row) => row.id), ["items", "momo", "connect"]);
});

test("a salesperson has no checklist, whatever the facts say, and the facts are not even read", async () => {
  const { m, shopId } = await newShop("salesperson");
  const now = hookIn(m, { facts: known(shopId) });
  assert.equal(now(), null);
  let asked;
  setLiveQuery((_deps, query) => { asked = query(); return undefined; });
  now();
  assert.equal(asked, null);
});

test("Skip for now is kept on this phone: not on the shop record, not waiting to be sent, not in a backup", async () => {
  const { m, shopId } = await newShop("owner");
  const waiting = async () => JSON.stringify(await Promise.all(m.db.tables.map((table) => table.toArray())));
  const before = await waiting();
  await m.setup.skipSetupChecklist();
  assert.equal(await waiting(), before, "nothing is written in the shop's own database");
  assert.equal((await m.appDb.settings.get("setupChecklistSkipped")).value, true);
  assert.equal((await m.setup.readSetupFacts(shopId)).skipped, true);
  assert.doesNotMatch(JSON.stringify(await m.backup.buildBackup()), /setupChecklist/);
});
