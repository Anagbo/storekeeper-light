import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Settings > Preferences > Prices: the shop's price levels, on the real app (phone) and its wide dialog.
const LIMIT = "You can have up to 5 price levels.";
const DUPLICATE = "A level with this name already exists.";
const BASE = { id: "level-base", name: null, isBase: true, sort: 0 };
const level = (id, name, sort, more = {}) => ({ id, name, isBase: false, sort, ...more });

let m;
let shopId;
beforeEach(async () => { ({ m, shopId } = await freshShop()); });

// Records as a pull leaves them: nothing waits to be sent.
async function seed(...levels) {
  await m.db.priceLevels.bulkAdd(levels.map((entry) => ({ archivedAt: null, createdAt: 1, updatedAt: 1, shopId, ...entry })));
}

async function open({ role = "owner", width, screen = "PriceLevels" } = {}) {
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await goTo(app, "SettingsProfitTools");
  if (screen !== "SettingsProfitTools") await goTo(app, screen);
  return app;
}

const elements = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => elements(app).filter((node) => node.props?.[mark] !== undefined);
const rows = (app) => marked(app, "data-price-level-row");
const names = (app) => rows(app).map((node) => textOf(node).trim());
const addButton = (app) => marked(app, "data-price-level-add")[0];
const input = (app) => marked(app, "data-price-level-input")[0];
const saveButton = (app) => marked(app, "data-price-level-save")[0];
const archiveButton = (app) => marked(app, "data-price-level-archive")[0];
const alerts = (app) => elements(app).filter((node) => node.props?.role === "alert").map((node) => textOf(node).trim());
const pricesRow = (app) => marked(app, "data-prices-row")[0];
const rowButton = (app) => [...walk(pricesRow(app))].find((node) => node.type === "button");

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function click(app, node) {
  node.props.onClick();
  return settled(app);
}
const tapRow = (app, name) => click(app, rows(app).find((node) => textOf(node).trim() === name));
async function type(app, value) {
  input(app).props.onChange({ target: { value } });
  await app.settle();
}
const submit = (app) => marked(app, "data-price-level-form")[0].props.onSubmit({ preventDefault() {} });
async function save(app) {
  submit(app);
  return settled(app);
}
// A refused Save stays on the form: the queries are not read again, which would draw a new form.
async function refused(app) {
  submit(app);
  return app.settle();
}
const stored = async () => (await m.db.priceLevels.toArray()).sort((left, right) => left.sort - right.sort);
const outbox = async () => (await m.db.outbox.toArray()).filter((row) => row.table === "priceLevels");

test("owner: Prices is the last row of Preferences and opens the list; Back returns to Settings", async () => {
  await seed(BASE);
  const app = await open({ screen: "SettingsProfitTools" });
  const card = elements(app).find((node) => node.type === "section" && node.props["aria-labelledby"] === "settings-preferences");
  assert.match(textOf(card), /Signature amount\s*When a customer must sign for credit\.\s*₵50\.00\s*Prices\s*Sell at retail, wholesale or other prices\.\s*$/);
  await click(app, rowButton(app));
  assert.equal(app.route, "PriceLevels");
  assert.ok(elements(app).some((node) => node.type === "section" && node.props["aria-label"] === "Prices"), "the screen is named Prices");
  assert.ok(elements(app).some((node) => node.type === "h1" && textOf(node) === "Price levels"), "its heading");
  await app.phoneBack();
  assert.equal(app.route, "SettingsProfitTools");
});

test("the list: active levels only, the base level first as Retail, then by sort", async () => {
  await seed({ ...BASE, sort: 9 }, level("w", "wholesale", 2), level("t", "Trade", 1), level("old", "Old", 3, { archivedAt: 5 }), level("dead", "Dead", 4, { deletedAt: 5 }));
  const app = await open();
  assert.deepEqual(names(app), ["Retail", "Trade", "Wholesale"]);
  assert.equal(addButton(app).props.disabled, false);
  assert.equal(marked(app, "data-price-levels-limit").length, 0);
});

test("a phone that holds no base level record still shows Retail, counts it, and never writes it", async () => {
  await seed(level("a", "A", 1), level("b", "B", 2), level("c", "C", 3), level("d", "D", 4));
  const app = await open();
  assert.deepEqual(names(app), ["Retail", "A", "B", "C", "D"]);
  assert.equal(addButton(app).props.disabled, true);
  assert.equal(await m.db.priceLevels.count(), 4);
});

test("the limit: with 5 active levels Add is disabled with its reason; after Archive it works again", async () => {
  await seed(BASE, level("a", "A", 1), level("b", "B", 2), level("c", "C", 3), level("d", "D", 4));
  const app = await open();
  assert.equal(addButton(app).props.disabled, true);
  assert.equal(textOf(marked(app, "data-price-levels-limit")[0]), LIMIT);
  assert.equal(addButton(app).props["aria-describedby"], "price-levels-limit");

  await tapRow(app, "B");
  await click(app, archiveButton(app));
  assert.equal(app.route, "PriceLevels");
  assert.deepEqual(names(app), ["Retail", "A", "C", "D"]);
  assert.equal(addButton(app).props.disabled, false);
  assert.equal(marked(app, "data-price-levels-limit").length, 0);
});

test("Add price level: an empty Name, saved last in the order, offline into the outbox, then the list", async () => {
  await seed(BASE, level("w", "Wholesale", 3), level("old", "Old", 7, { archivedAt: 5 }));
  const app = await open();
  await click(app, addButton(app));
  assert.equal(app.route, "PriceLevel");
  assert.equal(input(app).props.value, "");
  assert.equal(input(app).props.autoFocus, true);
  assert.equal(archiveButton(app), undefined, "a new level has no Archive");
  await type(app, "  Distributor  ");
  await save(app);

  assert.equal(app.route, "PriceLevels");
  assert.deepEqual(names(app), ["Retail", "Wholesale", "Distributor"]);
  const made = (await stored()).at(-1);
  assert.equal(made.name, "Distributor");
  assert.equal(made.sort, 8, "one more than the highest sort held");
  assert.equal(made.isBase, false);
  assert.equal(made.archivedAt, null);
  assert.ok(Number.isSafeInteger(made.createdAt) && made.createdAt > 1);
  assert.match(made.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual((await outbox()).map((row) => [row.recordId, row.kind]), [[made.id, "thing"]]);
});

test("a name another level shows is refused under Name, also Retail, whatever the case", async () => {
  await seed(BASE, level("w", "Wholesale", 1), level("t", "Trade", 2), level("old", "Old", 3, { archivedAt: 5 }));
  const app = await open();
  await tapRow(app, "Trade");
  for (const name of [" wholesale ", "RETAIL"]) {
    await type(app, name);
    await refused(app);
    assert.equal(app.route, "PriceLevel", name);
    assert.deepEqual(alerts(app), [DUPLICATE], name);
    assert.equal(input(app).props["aria-invalid"], true);
    assert.equal(input(app).props["aria-describedby"], "price-level-name-error");
  }
  assert.deepEqual(await outbox(), [], "nothing written");
  // Its own name again, in another case, and an archived level's name are free.
  await type(app, "TRADE");
  assert.deepEqual(alerts(app), []);
  await type(app, "Old");
  await save(app);
  assert.equal(app.route, "PriceLevels");
  assert.equal((await m.db.priceLevels.get("t")).name, "Old");
});

test("an empty Name asks for a name, not an item name, and saves nothing", async () => {
  await seed(BASE, level("w", "Wholesale", 1));
  const app = await open();
  await tapRow(app, "Wholesale");
  await type(app, "   ");
  assert.deepEqual(alerts(app), [], "no line before Save");
  await refused(app);
  assert.equal(app.route, "PriceLevel");
  assert.deepEqual(alerts(app), ["Enter a name."]);
  assert.deepEqual(await outbox(), []);
  await type(app, "Bulk");
  assert.deepEqual(alerts(app), []);
});

test("a failed save says the price level could not be saved, and keeps what was typed", async () => {
  await seed(BASE, level("w", "Wholesale", 1));
  const app = await open();
  await tapRow(app, "Wholesale");
  await type(app, "Bulk");
  const full = () => { throw new Error("no room"); };
  m.db.priceLevels.hook("updating", full);
  const log = console.error;
  console.error = () => {};
  try {
    await refused(app);
  } finally {
    console.error = log;
    m.db.priceLevels.hook("updating").unsubscribe(full);
  }
  assert.equal(app.route, "PriceLevel");
  assert.deepEqual(alerts(app), ["The price level could not be saved. Try again."]);
  assert.equal(input(app).props.value, "Bulk");
  assert.equal(input(app).props["aria-invalid"], undefined, "the name itself is not at fault");
  assert.equal((await m.db.priceLevels.get("w")).name, "Wholesale");
  assert.deepEqual(await outbox(), []);
  await type(app, "Bulky");
  assert.deepEqual(alerts(app), [], "typing takes the line away");
});

test("a failed Archive says the price level could not be archived, on the phone and in the wide dialog", async () => {
  await seed(BASE, level("w", "Wholesale", 1));
  const full = () => { throw new Error("no room"); };
  for (const width of [undefined, 1024]) {
    const app = await open({ width, screen: width ? "SettingsProfitTools" : "PriceLevels" });
    if (width) await click(app, rowButton(app));
    await tapRow(app, "Wholesale");
    m.db.priceLevels.hook("updating", full);
    const log = console.error;
    console.error = () => {};
    try {
      // As with a refused Save: the queries are not read again, which would draw a new form.
      archiveButton(app).props.onClick();
      await app.settle();
    } finally {
      console.error = log;
      m.db.priceLevels.hook("updating").unsubscribe(full);
    }
    assert.deepEqual(alerts(app), ["The price level could not be archived. Try again."], `width ${width ?? "phone"}`);
    assert.equal((await m.db.priceLevels.get("w")).archivedAt, null);
    assert.deepEqual(await outbox(), []);
    // The open dialog holds the phone's Back: closed, so the next test starts clean.
    if (width) await click(app, elements(app).find((node) => node.type === "button" && node.props["aria-label"] === "Close"));
  }
});

const suggestionRow = (app) => marked(app, "data-price-level-suggestions")[0];
const suggestions = (app) => marked(app, "data-price-level-suggestion");
const offered = (app) => suggestions(app).map((node) => textOf(node).trim());
// A suggestion only fills the field: as with typing, the queries are not read again.
async function pick(app, word) {
  suggestions(app).find((node) => textOf(node).trim() === word).props.onClick();
  await app.settle();
}

test("a new level offers Wholesale and Distributor; a tap fills Name and nothing is made before Save", async () => {
  await seed(BASE);
  const app = await open();
  await click(app, addButton(app));
  assert.deepEqual(offered(app), ["Wholesale", "Distributor"]);
  assert.ok(suggestions(app).every((node) => node.props.type === "button"), "no suggestion saves");
  await pick(app, "Wholesale");
  assert.equal(input(app).props.value, "Wholesale");
  await pick(app, "Distributor");
  assert.equal(input(app).props.value, "Distributor", "one replaces the other");
  await type(app, "Distributor north");
  assert.equal(input(app).props.value, "Distributor north");
  assert.equal(await m.db.priceLevels.count(), 1);
  assert.deepEqual(await outbox(), []);
  await app.phoneBack();
  assert.deepEqual(names(app), ["Retail"], "the shop still has its one level");
  await click(app, addButton(app));
  await pick(app, "Wholesale");
  await save(app);
  assert.deepEqual(names(app), ["Retail", "Wholesale"]);
  assert.deepEqual((await stored()).map((entry) => entry.name), [null, "Wholesale"]);
});

test("a word a level in use already has is not offered, whatever its case; an archived level's word is", async () => {
  await seed(BASE, level("w", " wholesale ", 1), level("old", "Distributor", 2, { archivedAt: 5 }));
  const app = await open();
  await click(app, addButton(app));
  assert.deepEqual(offered(app), ["Distributor"]);
});

test("with both words in use there is no suggestion row", async () => {
  await seed(BASE, level("w", "WHOLESALE", 1), level("d", "Distributor", 2));
  const app = await open();
  await click(app, addButton(app));
  assert.ok(input(app), "the new level's form");
  assert.equal(suggestionRow(app), undefined);
});

test("an existing level and the base level are offered nothing, also while renaming", async () => {
  await seed(BASE, level("b", "Bulk", 1));
  const app = await open();
  await tapRow(app, "Bulk");
  assert.equal(suggestionRow(app), undefined);
  await type(app, "");
  assert.equal(suggestionRow(app), undefined, "an emptied Name of a saved level");
  await app.phoneBack();
  await tapRow(app, "Retail");
  assert.equal(suggestionRow(app), undefined);
});

test("wide: the right pane offers them after Add price level only", async () => {
  await seed(BASE, level("b", "Bulk", 1));
  const app = await open({ width: 1280, screen: "SettingsProfitTools" });
  await click(app, rowButton(app));
  assert.equal(suggestionRow(app), undefined, "the base level");
  await click(app, addButton(app));
  assert.deepEqual(offered(app), ["Wholesale", "Distributor"]);
  await pick(app, "Distributor");
  assert.equal(input(app).props.value, "Distributor");
  assert.equal(await m.db.priceLevels.count(), 2);
  await tapRow(app, "Bulk");
  assert.equal(suggestionRow(app), undefined, "a saved level");
  // Closed again: an open dialog would take the next test's back key.
  await click(app, elements(app).find((node) => node.type === "button" && node.props["aria-label"] === "Close"));
});

test("the base level: its Name is read only, with no Save and no Archive", async () => {
  await seed(BASE);
  const app = await open();
  await tapRow(app, "Retail");
  assert.equal(input(app).props.value, "Retail");
  assert.equal(input(app).props.readOnly, true);
  assertGreyed(app);
  assert.equal(saveButton(app), undefined);
  assert.equal(archiveButton(app), undefined);
});

// The greyed box and the line under it; a press is stopped, so a tap never draws a focus ring.
function assertGreyed(app) {
  const box = input(app);
  for (const cls of ["h-14", "w-full", "rounded-2xl", "border", "bg-[#E2E8F0]", "text-[#475569]!"]) assert.ok(box.props.className.split(/\s+/).includes(cls), cls);
  let stopped = false;
  box.props.onMouseDown({ preventDefault() { stopped = true; } });
  assert.equal(stopped, true);
  const line = marked(app, "data-price-level-base-line")[0];
  assert.equal(textOf(line), "This is the default price level. It cannot be changed.");
  assert.equal(box.props["aria-describedby"], line.props.id);
}

test("rename changes only name; Archive sets only archivedAt, in one tap", async () => {
  await seed(BASE, level("w", "Wholesale", 1));
  const before = await m.db.priceLevels.get("w");
  const app = await open();
  await tapRow(app, "Wholesale");
  await type(app, "Bulk");
  await save(app);
  const renamed = await m.db.priceLevels.get("w");
  assert.deepEqual({ ...renamed, fieldClock: undefined, updatedAt: 0 }, { ...before, name: "Bulk", fieldClock: undefined, updatedAt: 0 });
  assert.deepEqual((await outbox()).map((row) => row.fields), [["name"]]);

  await m.db.outbox.clear();
  await tapRow(app, "Bulk");
  await click(app, archiveButton(app));
  const archived = await m.db.priceLevels.get("w");
  assert.ok(Number.isSafeInteger(archived.archivedAt));
  assert.deepEqual({ ...archived, fieldClock: undefined, updatedAt: 0, archivedAt: null }, { ...renamed, fieldClock: undefined, updatedAt: 0 });
  assert.deepEqual((await outbox()).map((row) => row.fields), [["archivedAt"]]);
  assert.deepEqual(names(app), ["Retail"]);
});

test("Back with an unsaved Name asks nothing and drops it; a new level is not made", async () => {
  await seed(BASE, level("w", "Wholesale", 1));
  const app = await open();
  await tapRow(app, "Wholesale");
  await type(app, "Half typed");
  await app.phoneBack();
  assert.equal(app.route, "PriceLevels");
  assert.doesNotMatch(app.text(), /not saved/);
  await tapRow(app, "Wholesale");
  assert.equal(input(app).props.value, "Wholesale");
  await app.phoneBack();
  await click(app, addButton(app));
  await type(app, "Never made");
  await app.phoneBack();
  assert.equal(app.route, "PriceLevels");
  assert.equal(await m.db.priceLevels.count(), 2);
  assert.deepEqual(await outbox(), []);
});

test("a salesperson has no Prices row, and neither screen opens", async () => {
  await seed(BASE, level("w", "Wholesale", 1));
  const app = await open({ role: "salesperson", screen: "SettingsProfitTools" });
  assert.equal(pricesRow(app), undefined);
  assert.doesNotMatch(app.text(), /Prices|Price levels/);
  for (const [route, params] of [["PriceLevels"], ["PriceLevel", { levelId: "w" }]]) {
    await goTo(app, "SettingsProfitTools");
    await goTo(app, route, params);
    assert.notEqual(app.route, route);
    assert.equal(rows(app).length + marked(app, "data-price-level-form").length, 0, route);
    await app.phoneBack();
    assert.notEqual(app.route, route, `${route}: not by the back key either`);
  }
});

test("wide: a large dialog, the first level chosen; typed names are kept between rows until it closes", async () => {
  await seed(BASE, level("w", "Wholesale", 1), level("t", "Trade", 2));
  const app = await open({ width: 1280, screen: "SettingsProfitTools" });
  await click(app, rowButton(app));
  assert.equal(app.route, "SettingsProfitTools", "a dialog, not a screen");
  const dialog = () => marked(app, "data-wide-dialog")[0];
  assert.equal(dialog().props["aria-label"], "Prices");
  assert.match(dialog().props.className, /w-\[720px\]/);
  const current = () => textOf(rows(app).find((node) => node.props["aria-current"] === "true") ?? "").trim();
  assert.equal(current(), "Retail");
  // Wide, the base level has the same box, greyed, and no actions row.
  assert.equal(input(app).props.value, "Retail");
  assert.equal(input(app).props.readOnly, true);
  assertGreyed(app);
  assert.equal(marked(app, "data-price-level-actions").length, 0);

  await tapRow(app, "Wholesale");
  await type(app, "Whole typed");
  await tapRow(app, "Trade");
  assert.equal(input(app).props.value, "Trade");
  await click(app, addButton(app));
  assert.equal(input(app).props.value, "");
  await type(app, "New typed");
  await tapRow(app, "Wholesale");
  assert.equal(input(app).props.value, "Whole typed");
  await click(app, addButton(app));
  assert.equal(input(app).props.value, "New typed");
  await save(app);
  assert.deepEqual(names(app), ["Retail", "Wholesale", "Trade", "New typed"]);
  assert.equal(current(), "New typed", "the new level is chosen");

  await click(app, archiveButton(app));
  assert.equal(current(), "Retail");

  await click(app, elements(app).find((node) => node.type === "button" && node.props["aria-label"] === "Close"));
  assert.equal(dialog(), undefined);
  await click(app, rowButton(app));
  await tapRow(app, "Wholesale");
  assert.equal(input(app).props.value, "Wholesale", "closing dropped what was typed");
});
