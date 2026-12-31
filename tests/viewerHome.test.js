import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";

// The Home of the owner who may only look (src/pos/ViewerHome.jsx) opens with no items, with two shops and without a
// network, on the phone, the rail and the sidebar, and nothing on it changes something. Its figures and its looks:
// viewerHomeFigures.test.js, viewerHomeEdge.test.js, viewerHomeLayoutEdge.test.js.
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const realFetch = globalThis.fetch;
let app;

afterEach(() => {
  app?.restoreConsole();
  if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  globalThis.fetch = realFetch;
});

function offline() {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: false, userAgent: "test" } });
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
}

const buttons = () => [...walk(app.view.tree)].filter((node) => node.type === "button" || (node.type === "a" && node.props?.href));
const nameOf = (node) => String(node.props?.["aria-label"] ?? textOf(node)).trim();
const CHANGES = /\bSell\b|Collect|WhatsApp|Add |New |contact|Money spent|Stock arrived|Upload|starter|Close|Set up/i;

const SHOPS = {
  "no items and nothing sold": async () => {},
  "two shops": async (m, shopId) => {
    const other = await m.shops.createShop("Tema");
    await m.rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "viewer" }, { replace: true });
    await m.shops.openShop(shopId);
  },
  "without a network, with items, a sale and people who owe": async (m) => {
    for (const name of ["Rice", "Beans"]) await m.products.createProduct({ name, pricePesewas: 1_000 });
    await m.sales.recordCashSale({ amountPesewas: 5_000 });
    await m.debts.recordCreditSale({ amountPesewas: 5_000, name: "Ama", phone: "0244123456" });
    await m.debts.recordCreditSale({ amountPesewas: 9_000, name: "Kofi" });
    offline();
  }
};

for (const width of [412, 1280]) {
  test(`his words at ${width}: No items yet., and no note about records on this phone`, async () => {
    const { m, shopId } = await freshShop();
    // What a salesperson's sign-in leaves for its note: a shop set aside, with what was in it (src/db/shops.js).
    const aside = await m.shops.createShop("Set aside");
    await m.shops.openShop(shopId);
    await m.shops.parkShop(aside.id, { items: 2, sales: 1 });
    const opened = async (role) => {
      app = await openAs(m, shopId, role, { width });
      reloadQueries();
      await app.settle();
    };
    await opened("salesperson");
    assert.match(app.text(), /Got it/, "the note is there for a salesperson");
    app.restoreConsole();
    await opened("viewer");
    assert.doesNotMatch(app.text(), /Got it/);
    await app.tap("Items");
    reloadQueries();
    await app.settle();
    assert.match(app.text(), /No items yet\./);
    assert.doesNotMatch(app.text(), /Got it|The owner adds them|starter list/);
  });
}

for (const width of [412, 1280]) {
  test(`Your recovery code at ${width}: his new code is shown once, and Done goes to his Home`, async () => {
    const { m, shopId } = await freshShop();
    m.holdRecoveryCode("K7MQ-4XPD-9TWF");
    m.setStartRoute("RecoveryCode");
    app = await openAs(m, shopId, "viewer", { width });
    await app.settle();
    assert.equal(app.route, "RecoveryCode");
    assert.match(app.text(), /K7MQ-4XPD-9TWF/);
    const tick = [...walk(app.view.tree)].find((node) => node.type === "input" && node.props.type === "checkbox");
    tick.props.onChange({ target: { checked: true } });
    await app.settle();
    await app.tap("Done");
    app.expectAtHome();
    assert.ok([...walk(app.view.tree)].some((node) => node.type?.name === "ViewerHome"), "his own Home");
    assert.equal(m.heldRecoveryCode(), "");
    assert.doesNotMatch(app.text(), /K7MQ/);
    assert.deepEqual(app.errors, []);
  });
}

// Every sentence of the words files that tells a person to add, enter, set or change something.
const INSTRUCTIONS = ["i18n", "startTexts", "viewerTexts", "ownerViewerTexts", "viewerLostTexts", "uploadWords", "returns/returnsWords"]
  .flatMap((file) => [...readFileSync(`src/pos/${file}.js`, "utf8").matchAll(/": "((?:[^"\\]|\\.)*\b(?:Add|Enter|Set|Change) (?:[^"\\]|\\.)*)"/g)])
  .map(([, words]) => words);
const literally = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const instructionsIn = (text) => INSTRUCTIONS.filter((words) => new RegExp(words.split(/\{\w+\}/).map(literally).join(".+?")).test(text));
const ASKS_FOR_COSTS = "No profit yet. Add what you paid for your stock to see it.";

// A shop that sold and has no cost of anything: No profit yet, on Home and on My money.
async function costless(m, shopId, shops) {
  await m.sales.recordCashSale({ amountPesewas: 5_000 });
  if (shops === 1) return;
  const other = await m.shops.createShop("Tema");
  await m.shops.openShop(other.id);
  await m.sales.recordCashSale({ amountPesewas: 700 });
  await m.rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "viewer" }, { replace: true });
  await m.shops.openShop(shopId);
}

async function until(pattern) {
  for (let tries = 0; tries < 20 && !pattern.test(app.text()); tries += 1) await app.settle(4, { tap: false });
  assert.match(app.text(), pattern);
}

test("the list of instructions has the one about costs", () => {
  assert.ok(INSTRUCTIONS.includes(ASKS_FOR_COSTS) && INSTRUCTIONS.length > 40, `${INSTRUCTIONS.length}`);
  assert.ok(instructionsIn(`Estimated profit${ASKS_FOR_COSTS}`).includes(ASKS_FOR_COSTS));
  assert.deepEqual(instructionsIn("Estimated profitNo profit yet"), []);
});

for (const width of [412, 1280]) {
  for (const shops of [1, 2]) {
    test(`no instruction for a viewer at ${width}, ${shops} shop(s) without costs: Home and My money say No profit yet`, async () => {
      const { m, shopId } = await freshShop();
      await costless(m, shopId, shops);
      app = await openAs(m, shopId, "viewer", { width });
      await until(/Estimated profitNo profit yet/);
      if (shops === 2) assert.match(app.text(), /Your shops.*Tema/, "a row for each shop");
      assert.deepEqual(instructionsIn(app.text()), [], "Home");
      await goTo(app, "MyMoney");
      await until(/Estimated profitNo profit yet/);
      assert.deepEqual(instructionsIn(app.text()), [], "My money");
      if (shops === 1) return;
      const dropdown = [...walk(app.view.tree)].find((node) => node.type?.name === "ShopDropdown");
      dropdown.props.onChoose("all");
      await app.settle();
      await until(/not exact profit\..*Estimated profitNo profit yet|All shops.*Estimated profitNo profit yet/);
      assert.ok([...walk(app.view.tree)].some((node) => node.props?.["data-shop-rows"] !== undefined), "All shops and its rows");
      assert.deepEqual(instructionsIn(app.text()), [], "My money, All shops");
    });
  }

  test(`an owner at ${width} is still asked for what he paid`, async () => {
    const { m, shopId } = await freshShop();
    await costless(m, shopId, 1);
    app = await openAs(m, shopId, "owner", { width });
    await goTo(app, "MyMoney");
    await until(/Estimated profitNo profit yet\. Add what you paid for your stock to see it\./);
  });
}

for (const [name, seed] of Object.entries(SHOPS)) {
  for (const width of [412, 768, 1280]) {
    test(`Home of a viewer at ${width}, ${name}`, async () => {
      const { m, shopId } = await freshShop();
      await seed(m, shopId);
      const queued = await m.db.outbox.count();
      app = await openAs(m, shopId, "viewer", { width });
      app.expectAtHome();
      const shown = buttons().map(nameOf);
      assert.deepEqual(shown.filter((label) => CHANGES.test(label)), [], shown.join(" | "));
      // No row that is left with nothing in it.
      for (const node of walk(app.view.tree)) {
        if (node.props?.["data-home-actions"] !== undefined) assert.ok([...walk(node)].some((entry) => entry.type === "button"), "an empty row of buttons");
      }
      assert.match(app.text(), /today/i);
      // The Home of an owner or a salesperson is no longer drawn for him.
      assert.doesNotMatch(app.text(), /Kofi/);
      if (/a sale/.test(name)) {
        for (let tries = 0; tries < 10 && !/Sales₵/.test(app.text()); tries += 1) await app.settle(4, { tap: false });
        assert.match(app.text(), /Sales₵190\.00.*2 items/, "what is on the phone");
      }
      assert.deepEqual(app.errors, []);
      assert.equal(await m.db.outbox.count(), queued, "nothing written");
    });
  }
}
