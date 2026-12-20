import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { becomeRole, freshShop, openAs } from "./helpers/roleApp.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.bottom_bar_today (20 Dec 2026), in the app: who gets the Today tab, where it sits, its names,
// the screen it opens (no Back as a tab, Back from Home) and the selected state. Widths and the centre are
// measured in real Edge: tests/todayTabEdge.test.js. The Lock turning the bar over: tests/todayTabEdge.test.js.

globalThis.HTMLElement ??= class {};

const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const OWNER = ["Home", "MyItems", "Sell", "PeopleWhoOweYou", "MyMoney"];
const NO_MONEY = ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"];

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
  await Promise.all(db.tables.map((table) => table.clear()));
});

const buttons = (app) => [...walk(app.tabBar())].filter((node) => node.type === "button");
const slots = (app) => buttons(app).map((node) => node.props["data-tab"]);
const current = (app) => buttons(app).filter((node) => node.props["aria-current"] === "page").map((node) => node.props["data-tab"]);
const backButtons = (app) => [...walk(app.view.tree)].filter((node) => node.type === "button" && node.props["aria-label"] === "Back").length;

async function salesperson() {
  const { m, shopId } = await freshShop();
  const app = await openAs(m, shopId, "salesperson");
  app.restoreConsole();
  return app;
}

async function freeOwner() {
  const { m, shopId } = await freshShop();
  await becomeRole(m, shopId, "owner");
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL.filter((name) => name !== "view_reports"), limits: {}, planId: "free" }, { replace: true });
  await app.settle();
  return app;
}

test("the owner's bar is unchanged: no Today tab, and Today’s transactions from Home keeps Back and marks Home", async () => {
  await setPreference("posSetupCompleted", true);
  const app = await openPosApp();
  after(() => app.restoreConsole());
  assert.deepEqual(slots(app), OWNER);
  await app.menuRow("Today’s transactions");
  assert.equal(app.route, "TodaysTransactions");
  assert.equal(backButtons(app), 1);
  assert.deepEqual(current(app), ["Home"]);
});

for (const [who, open] of [["a salesperson", salesperson], ["a plan without Money", freeOwner]]) {
  test(`${who}: Today sits before Owed; its word, its name; it opens 24 with no Back and is the selected tab`, async () => {
    const app = await open();
    assert.deepEqual(slots(app), NO_MONEY);
    const today = buttons(app).find((node) => node.props["data-tab"] === "TodaysTransactions");
    assert.equal(textOf(today).trim(), "Today");
    assert.equal(today.props["aria-label"], "Today’s transactions");
    await app.tab("Today");
    assert.equal(app.route, "TodaysTransactions");
    assert.match(app.text(), /Today’s transactions/);
    assert.equal(backButtons(app), 0, "a tab destination has no Back");
    assert.deepEqual(current(app), ["TodaysTransactions"]);
  });

  test(`${who}: opened from Home it keeps Back, and Today is the selected tab`, async () => {
    const app = await open();
    await app.menuRow("Today’s transactions");
    assert.equal(app.route, "TodaysTransactions");
    assert.equal(backButtons(app), 1);
    assert.deepEqual(current(app), ["TodaysTransactions"]);
    await app.tap(/^Back$/);
    assert.equal(app.route, "Home");
    assert.deepEqual(current(app), ["Home"]);
  });
}
