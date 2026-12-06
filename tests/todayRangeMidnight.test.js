import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { formatDate } from "../src/lib/formatDate.js";
import { getLayout, PHONE_LAYOUT } from "../src/pos/layout.js";
import { flushEffects, loadJsx, render, setLiveQuery, textOf } from "./helpers/renderJsx.js";
import { useState } from "./helpers/reactShim.js";

// money_rules: “today” is the local day. Home and 24 fix it when the screen opens and move to the new
// day when the local date changes while the screen stays open (a timer at midnight, and when the app
// becomes visible again), without a reload and without losing what is typed.

const BEFORE_MIDNIGHT = new Date(2026, 11, 6, 23, 59, 30).getTime();
const AFTER_MIDNIGHT = new Date(2026, 11, 7, 0, 0, 5).getTime();
const startOf = (year, month, day) => new Date(year, month, day).getTime();

let listeners = [];
function fakeDocument() {
  const document = {
    visibilityState: "visible",
    addEventListener: (name, handler) => listeners.push({ name, handler }),
    removeEventListener: (name, handler) => { listeners = listeners.filter((entry) => !(entry.name === name && entry.handler === handler)); }
  };
  globalThis.document = document;
  return document;
}
afterEach(() => {
  mock.timers.reset();
  setLiveQuery(null);
  delete globalThis.document;
  listeners = [];
});

test("msUntilLocalMidnight counts to the next local midnight", async () => {
  const { msUntilLocalMidnight } = await loadJsx("src/pos/useTodayRange.js");
  assert.equal(msUntilLocalMidnight(new Date(2026, 11, 6, 23, 59, 30)), 30_000);
  assert.equal(msUntilLocalMidnight(new Date(2026, 11, 6, 0, 0, 0)), 24 * 3_600_000);
});

// The day the hook holds in its state (the test shim recomputes a memo on every render, so the range
// alone cannot show that the timer or the visibility handler did the work).
const heldDays = (view) => [...view.instances.values()].flatMap((instance) => instance.hooks.map((hook) => hook?.value).filter((value) => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)));

// Mounts a screen with the live query reporting the range it was asked for.
async function mountScreen(path, props) {
  const { default: Screen } = await loadJsx(path);
  const asked = [];
  setLiveQuery((deps) => { asked.push(deps[0]); return undefined; });
  const view = render({ type: Screen, props });
  flushEffects(view, { tracked: true });
  const settle = () => { view.rerender(); flushEffects(view, { tracked: true }); };
  return { view, asked, settle, days: () => heldDays(view) };
}

const screens = [
  ["Home", "src/pos/Home.jsx", { onNavigate() {}, shopName: "Shop" }],
  ["24 Today’s transactions", "src/pos/TodaysTransactions.jsx", { onBack() {} }]
];
const layouts = [["phone", PHONE_LAYOUT], ["wide", getLayout(1280)]];

for (const [name, path, baseProps] of screens) {
  for (const [layoutName, layout] of layouts) {
    test(`${name} (${layoutName}): the day moves on at midnight from the timer, and stays on yesterday before`, async () => {
      mock.timers.enable({ apis: ["Date", "setTimeout"], now: BEFORE_MIDNIGHT });
      fakeDocument();
      const { asked, settle, days } = await mountScreen(path, { ...baseProps, layout });
      assert.equal(asked.at(-1), startOf(2026, 11, 6), "opened on the 6th");
      assert.deepEqual(days(), ["2026-12-06"]);
      mock.timers.tick(10_000);
      settle();
      assert.equal(asked.at(-1), startOf(2026, 11, 6), "still the 6th before midnight");
      assert.deepEqual(days(), ["2026-12-06"]);
      mock.timers.tick(21_000);
      assert.deepEqual(days(), ["2026-12-07"], "the timer moved the day");
      settle();
      assert.equal(asked.at(-1), startOf(2026, 11, 7), "the 7th after midnight");
    });

    test(`${name} (${layoutName}): the day moves on when the app becomes visible again after midnight`, async () => {
      mock.timers.enable({ apis: ["Date", "setTimeout"], now: BEFORE_MIDNIGHT });
      const document = fakeDocument();
      const { asked, settle, days } = await mountScreen(path, { ...baseProps, layout });
      // The phone slept: the clock crossed midnight but the timer never ran.
      mock.timers.setTime(AFTER_MIDNIGHT);
      assert.equal(listeners.filter((entry) => entry.name === "visibilitychange").length, 1, "one visibility listener");
      document.visibilityState = "hidden";
      for (const entry of listeners) entry.handler();
      assert.deepEqual(days(), ["2026-12-06"], "hidden: the day is not moved");
      document.visibilityState = "visible";
      for (const entry of listeners) entry.handler();
      assert.deepEqual(days(), ["2026-12-07"], "visible: the day moved");
      settle();
      assert.equal(asked.at(-1), startOf(2026, 11, 7), "visible: the 7th");
    });
  }
}

test("24 shows the new date after midnight", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: BEFORE_MIDNIGHT });
  fakeDocument();
  const { default: Screen } = await loadJsx("src/pos/TodaysTransactions.jsx");
  setLiveQuery(() => ({ status: "ready", transactions: [], totals: { moneyIn: 0, moneySpent: 0 }, records: [] }));
  const view = render({ type: Screen, props: { onBack() {}, layout: PHONE_LAYOUT } });
  flushEffects(view, { tracked: true });
  assert.ok(textOf(view.tree).includes(formatDate(startOf(2026, 11, 6))));
  mock.timers.tick(31_000);
  view.rerender();
  assert.ok(textOf(view.tree).includes(formatDate(startOf(2026, 11, 7))), "the 7th");
});

test("the range changes without remounting: a screen’s own state (what is typed) is kept", async () => {
  const { useTodayRange } = await loadJsx("src/pos/useTodayRange.js");
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: BEFORE_MIDNIGHT });
  fakeDocument();
  const seen = [];
  const Probe = () => {
    const range = useTodayRange();
    const [typed] = useState("45");
    seen.push([range.start, typed]);
    return null;
  };
  const view = render({ type: Probe, props: {} });
  flushEffects(view, { tracked: true });
  mock.timers.tick(31_000);
  view.rerender();
  assert.deepEqual(seen.map(([, typed]) => typed), ["45", "45"]);
  assert.equal(seen[0][0], startOf(2026, 11, 6));
  assert.equal(seen[1][0], startOf(2026, 11, 7));
});
