import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx } from "./helpers/renderJsx.js";

// Undone and changed while a shop is read or loaded again: the last list stays, and Loading… is only for the first one. On
// the real page: viewerChangesKeptEdge.test.js.
const { changesToShow } = await loadJsx("src/pos/viewerChoice.jsx");
const [MADINA, OSU] = ["shop-1", "shop-2"];
const shop = (id, whole = true) => ({ id, whole });
const row = (id, at, more = {}) => ({ key: `${id}-r${at}`, kind: "price", as: "money", at, ...more });
const m1 = row(MADINA, 10);
const o1 = row(OSU, 20);
const own = { key: "event-1", kind: "profitOn", as: null, at: 5, allShops: true };
const LAST = { userId: "ama", kind: "month", view: "all", ids: [MADINA, OSU], rows: [o1, m1, own] };
const show = (more) => changesToShow({ rows: null, shops: [shop(MADINA), shop(OSU)], kind: "month", view: "all", seesProfit: true, userId: "ama", last: LAST, ...more });

test("the very first load: nothing to show, so Loading…", () => {
  assert.equal(show({ last: null }), null);
  assert.equal(show({ last: null, shops: null }), null);
  assert.equal(show({ last: null, rows: [], shops: [shop(MADINA, false)], view: "shop" }), null, "a shop that is still loading: not Nothing undone or changed");
});

test("opened again, or another shop chosen: the last list, with its own period, until the new one is read", () => {
  assert.deepEqual(show({ shops: null, view: "shop" }), { rows: LAST.rows, kind: "month", kept: true }, "the list of shops is not known yet");
  assert.deepEqual(show({ shops: [shop(OSU)], view: "shop", kind: "day" }), { rows: LAST.rows, kind: "month", kept: true });
  assert.deepEqual(show({ rows: [o1], shops: [shop(OSU)], view: "shop" }), { rows: [o1], kind: "month", kept: false });
  assert.deepEqual(show({ rows: [] }), { rows: [], kind: "month", kept: false }, "nothing found is an answer too");
});

test("one shop is loaded anew: its rows stay, among the new ones of the other shop", () => {
  const m2 = row(MADINA, 30);
  assert.deepEqual(show({ rows: [m2, own], shops: [shop(MADINA), shop(OSU, false)] }), { rows: [m2, o1, own], kind: "month", kept: true });
  assert.deepEqual(show({ rows: [], shops: [shop(OSU, false)], view: "shop" }), { rows: [o1], kind: "month", kept: true });
  assert.deepEqual(show({ rows: [m2], shops: [shop(MADINA), shop(OSU, false)], kind: "week" }).rows, [m2], "not the rows of another period");
  const nothing = { ...LAST, view: "shop", ids: [OSU], rows: [] };
  assert.deepEqual(show({ rows: [], shops: [shop(OSU, false)], view: "shop", last: nothing }), { rows: [], kind: "month", kept: true }, "it said nothing was found, and still does");
});

test("never for another person, and no cost once the right to see profit is gone", () => {
  assert.equal(show({ userId: "kofi" }), null);
  assert.equal(show({ userId: null }), null);
  const last = { ...LAST, rows: [row(MADINA, 3, { kind: "cost" }), row(MADINA, 2, { kind: "deliveryCorrected" }), row(MADINA, 1, { kind: "deliveryCorrected", as: "quantity" }), m1] };
  assert.equal(show({ last }).rows.length, 4);
  assert.deepEqual(show({ last, seesProfit: false }).rows, last.rows.slice(2));
  assert.deepEqual(show({ last, seesProfit: false, rows: [], shops: [shop(MADINA, false)] }).rows, [m1, last.rows[2]], "newest first");
});
