import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// Wiring 90 on screen: title, the count line (only non-zero items, customers, debts, sales), the soft
// note, Keep as another shop and Leave on this phone only, no Close. Keep is disabled with its reason
// offline or when the plan is full; a server refusal shows its reason and the question stays.
// Wiring 85: a parked shop row has the grey tag "On this phone only"; no other row has it.

let app;
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function setOnline(onLine) {
  Object.defineProperty(globalThis, "navigator", { value: { onLine, userAgent: "test" }, configurable: true });
}

const QUESTION = { localId: "local-1", target: "server-1", next: null, maxShops: null, shopCount: 1, counts: { items: 3, customers: 0, debts: 0, sales: 5, expenses: 2, stockEvents: 0, unsent: 4, other: 0, hasRecords: true } };

beforeEach(async () => {
  app = await loadJsx("tests/helpers/localRecordsEntry.js");
  app.resetBrowserBack();
  app.dropLocalRecordsQuestion();
  setOnline(true);
});
afterEach(() => {
  app.dropLocalRecordsQuestion();
  if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  else delete globalThis.navigator;
});

const hostButton = (view, attribute) => [...walk(view.tree)].find((node) => node.type === "button" && node.props?.[attribute] !== undefined);
const reasonText = (view) => {
  const node = [...walk(view.tree)].find((item) => item.props?.["data-local-records-reason"] !== undefined);
  return node ? textOf(node) : "";
};

async function settle(view, rounds = 6) {
  for (let index = 0; index < rounds; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}

test("nothing shows without a question; with one: title, count line, note and the two answers, no Close; Back does nothing", async () => {
  const empty = render({ type: app.LocalRecordsQuestion, props: {} });
  assert.equal(textOf(empty.tree), "");
  app.askLocalRecordsQuestion(QUESTION);
  const view = render({ type: app.LocalRecordsQuestion, props: {} });
  await settle(view);
  const text = textOf(view.tree);
  assert.match(text, /This phone has records from before/);
  assert.match(text, /3 items and 5 sales are on this phone and are not in your shop yet\./);
  assert.doesNotMatch(text, /customers|debts|expenses/, "only the non-zero among items, customers, debts, sales");
  assert.match(text, /Keep as another shop sends them to your account as a new shop\. Leave on this phone only keeps them here, and you can open them from Your shops\./);
  const buttons = [...walk(view.tree)].filter((node) => node.type === "button").map((node) => textOf(node));
  assert.deepEqual(buttons, ["Keep as another shop", "Leave on this phone only"], "no Close");
  assert.equal(hostButton(view, "data-local-records-keep").props["data-look"], "main", "Keep is the primary button");
  assert.equal(hostButton(view, "data-local-records-leave").props["data-look"], "other", "Leave is outlined");
  assert.equal(app.hasOpenSheet(), true, "the phone back is taken by the question (and does nothing)");
});

test("the count line names one, two, three or four kinds; a shop with other records only still says so", () => {
  const counts = (values) => ({ items: 0, customers: 0, debts: 0, sales: 0, ...values });
  assert.equal(app.countLine(counts({ sales: 1 })), "1 sale is on this phone and is not in your shop yet.");
  assert.equal(app.countLine(counts({ items: 1, customers: 2 })), "1 item and 2 customers are on this phone and are not in your shop yet.");
  assert.equal(app.countLine(counts({ items: 4, customers: 1, debts: 2, sales: 9 })), "4 items, 1 customer, 2 debts and 9 sales are on this phone and are not in your shop yet.");
  assert.equal(app.countLine(counts({ expenses: 3 })), "Records are on this phone and are not in your shop yet.");
});

test("offline: Keep is disabled with “Connect to the internet to keep this as a shop.”; Leave stays enabled", async () => {
  setOnline(false);
  app.askLocalRecordsQuestion(QUESTION);
  let kept = 0;
  const view = render({ type: app.LocalRecordsQuestion, props: { keep: async () => { kept += 1; } } });
  await settle(view);
  assert.equal(hostButton(view, "data-local-records-keep").props.disabled, true);
  assert.equal(reasonText(view), "Connect to the internet to keep this as a shop.");
  assert.equal(hostButton(view, "data-local-records-leave").props.disabled, false);
  hostButton(view, "data-local-records-keep").props.onClick();
  assert.equal(kept, 0);
});

test("plan full (known at sign-in): Keep is disabled with “Your plan allows {n} shops.”", async () => {
  app.askLocalRecordsQuestion({ ...QUESTION, maxShops: 2, shopCount: 2 });
  const view = render({ type: app.LocalRecordsQuestion, props: {} });
  await settle(view);
  assert.equal(hostButton(view, "data-local-records-keep").props.disabled, true);
  assert.equal(reasonText(view), "Your plan allows 2 shops.");
});

test("a server refusal: limit_reached disables Keep with the plan reason; another failure shows its reason and Keep can be tried again", async () => {
  app.askLocalRecordsQuestion(QUESTION);
  let error = new app.ApiError(403, "limit_reached", { error: "limit_reached", limit: 3 });
  const view = render({ type: app.LocalRecordsQuestion, props: { keep: async () => { throw error; } } });
  await settle(view);
  const warn = console.warn;
  console.warn = () => {};
  try {
    hostButton(view, "data-local-records-keep").props.onClick();
    await settle(view);
    assert.equal(reasonText(view), "Your plan allows 3 shops.");
    assert.equal(hostButton(view, "data-local-records-keep").props.disabled, true);
    assert.ok(app.localRecordsQuestion(), "the question stays");

    app.askLocalRecordsQuestion(QUESTION);
    error = new app.ApiError(500, "server_error", { error: "server_error" });
    await settle(view);
    hostButton(view, "data-local-records-keep").props.onClick();
    await settle(view);
    assert.equal(reasonText(view), "This shop could not be kept. Try again.");
    assert.equal(hostButton(view, "data-local-records-keep").props.disabled, false);
    assert.ok(app.localRecordsQuestion(), "the question stays");
  } finally {
    console.warn = warn;
  }
});

test("a refused shop name (invalid_shopName) says to rename the shop in Settings", async () => {
  app.askLocalRecordsQuestion(QUESTION);
  const error = new app.ApiError(400, "invalid_shopName", { error: "invalid_shopName" });
  const view = render({ type: app.LocalRecordsQuestion, props: { keep: async () => { throw error; } } });
  await settle(view);
  const warn = console.warn;
  console.warn = () => {};
  try {
    hostButton(view, "data-local-records-keep").props.onClick();
    await settle(view);
    assert.equal(reasonText(view), "This shop needs a name. Rename it in Settings, then try again.");
    assert.ok(app.localRecordsQuestion(), "the question stays");
  } finally {
    console.warn = warn;
  }
});

for (const [status, code, line] of [
  [409, "shop_exists", "This shop is already in your account."],
  [400, "invalid_country", "This shop’s country could not be saved. Contact support."]
]) {
  test(`a ${code} refusal shows its own line`, async () => {
    app.askLocalRecordsQuestion(QUESTION);
    const error = new app.ApiError(status, code, { error: code });
    const view = render({ type: app.LocalRecordsQuestion, props: { keep: async () => { throw error; } } });
    await settle(view);
    const warn = console.warn;
    console.warn = () => {};
    try {
      hostButton(view, "data-local-records-keep").props.onClick();
      await settle(view);
      assert.equal(reasonText(view), line);
      assert.ok(app.localRecordsQuestion(), "the question stays");
    } finally {
      console.warn = warn;
    }
  });
}

test("Leave on this phone only runs the leave answer", async () => {
  app.askLocalRecordsQuestion(QUESTION);
  let left = 0;
  const view = render({ type: app.LocalRecordsQuestion, props: { leave: async () => { left += 1; } } });
  await settle(view);
  hostButton(view, "data-local-records-leave").props.onClick();
  await settle(view);
  assert.equal(left, 1);
});

test("Your shops: the parked row has the grey tag “On this phone only” and its name, else “Shop on this phone”; no other row has the tag", () => {
  const shops = [
    { id: "a", name: "Kejetia shop", town: "", unsentSales: 0, parked: false },
    { id: "p", name: "", town: "", unsentSales: 0, parked: true },
    { id: "q", name: "Adum", town: "", unsentSales: 0, parked: true }
  ];
  const view = render({ type: app.ShopSwitcher, props: { shops, currentId: "a", onChoose() {}, onAdd() {}, onClose() {} } });
  const rows = [...walk(view.tree)].filter((node) => node.props?.["data-shop-row"] !== undefined);
  const tagged = (row) => [...walk(row)].some((node) => node.props?.["data-parked-tag"] !== undefined);
  assert.deepEqual(rows.map((row) => [row.props["data-shop-row"], tagged(row)]), [["a", false], ["p", true], ["q", true]]);
  assert.match(textOf(rows[1]), /^Shop on this phone.*On this phone only$/);
  assert.match(textOf(rows[2]), /^Adum.*On this phone only$/);
});
