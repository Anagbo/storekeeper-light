import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// C5 surface drift fixes (from the C4 surface sweep, 7 Dec 2026): D1, D2, D6 and D7.

globalThis.HTMLElement ??= class {};
globalThis.localStorage ??= (() => {
  const store = new Map();
  return { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key), clear: () => store.clear() };
})();

// Live queries run for real (fake-indexeddb), once per query and deps.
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
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.reminders].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
  await setPreference("hideAmounts", false);
});

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

async function openOwed({ phone, width } = {}) {
  const now = Date.now();
  await recordCreditSale({ name: "Sera", phone, amountPesewas: 2000, dueDate: iso(now + 7 * DAY), now: now - DAY });
  const app = await openPosApp(width === undefined ? {} : { width });
  after(() => app.restoreConsole());
  if (app.sideNav()) await app.side("PeopleWhoOweYou");
  else await app.tab("Owed");
  assert.equal(app.route, "PeopleWhoOweYou");
  return app;
}

const callControl = (app) => [...walk(app.view.tree)].find((node) => (node.type === "a" || node.type === "button") && textOf(node).trim() === "Call");

// Soft look run 3 (rules_global.visual_system point 2): a usable Call is the secondary tint (was white with a dark
// outline); D1 still holds: it never looks like the disabled grey, and without a number it is the disabled grey.
test("D1, 29 on the phone: with a valid number Call is the secondary tint, not the grey fill", async () => {
  const app = await openOwed({ phone: "0241234567" });
  await app.tap("Open Sera’s details");
  const call = callControl(app);
  assert.equal(call.type, "a");
  assert.match(call.props.className, /border-edge-deep! bg-white text-primary-ink/); // 16b a: white with the hairline
  assert.doesNotMatch(call.props.className, /bg-slate-300|bg-slate-100|bg-light-press|(?<!disabled:)bg-\[#E2E8F0\]/);
});

test("D1, 29 on the phone: without a number Call stays greyed and disabled", async () => {
  const app = await openOwed();
  await app.tap("Open Sera’s details");
  const call = callControl(app);
  assert.equal(call.type, "button");
  assert.equal(call.props.disabled, true);
  assert.match(call.props.className, /bg-\[#E2E8F0\] text-\[#64748B\]/);
});

test("D6, 32: the wide All, Late and Due soon chips are the shared view chips, as on the phone", async () => {
  const chips = (app) => [...walk(app.view.tree)].filter((node) => node.type === "button" && node.props.role === "tab");
  for (const width of [undefined, 1280]) {
    await db.debts.clear();
    liveResults = new Map();
    resetBrowserBack();
    const app = await openOwed({ width });
    const found = chips(app);
    // owed_redesign 2: count tiles now; the accessible name stays the label.
    assert.deepEqual(found.map((chip) => chip.props["aria-label"]), ["All", "Late", "Due soon"], `${width}`);
    assert.deepEqual(found.map((chip) => chip.props["data-chip"]), ["view", "view", "view"], `${width}`);
    assert.deepEqual(found.map((chip) => chip.props["aria-selected"]), [true, false, false], `${width}`);
    assert.deepEqual(found.map((chip) => chip.props["aria-pressed"]), [undefined, undefined, undefined], `${width}`);
    for (const chip of found) assert.match(chip.props.className, /\brounded-control\b/, `${width}`);
  }
});

// Soft look run 3 (rules_global.visual_system point 5): a field is 1px #64748B (was 2px); D7 still holds: the same
// border on phone and wide, never 3px.
test("D7: SearchField has the same 1px #64748B border on phone and wide", async () => {
  const { default: SearchField } = await loadJsx("src/pos/SearchField.jsx");
  for (const wide of [false, true]) {
    const { tree } = render({ type: SearchField, props: { value: "", onChange() {}, wide } });
    const field = [...walk(tree)].find((node) => node.type === "label");
    assert.match(field.props.className, /\bborder border-slate-500\b/, `wide ${wide}`);
    assert.doesNotMatch(field.props.className, /\bborder-2\b/, `wide ${wide}`);
    assert.doesNotMatch(field.props.className, /border-\[3px\]/, `wide ${wide}`);
  }
});

// Soft look run 3 (rules_global.visual_system point 4): the card edge is the 1px #E2E8F0 hairline (was 2px #CBD5E1);
// D2 still holds: the same edge and 20px radius on phone and wide.
test("D2, 46: the supplier card has the same 1px #E2E8F0 hairline and 20px radius on phone and wide", async () => {
  const { PartyCard } = await loadJsx("src/pos/PartyCard.jsx");
  for (const cardWide of [false, true]) {
    const { tree } = render({ type: PartyCard, props: { name: "Kofi Wholesale", amountPesewas: 20000, action: { label: "Pay", onClick() {} }, cardWide } });
    const card = [...walk(tree)].find((node) => node.type === "section");
    assert.match(card.props.className, /rounded-\[20px\] border border-edge bg-white p-4/, `cardWide ${cardWide}`);
    assert.doesNotMatch(card.props.className, /border-slate-600|rounded-2xl/, `cardWide ${cardWide}`);
  }
});
