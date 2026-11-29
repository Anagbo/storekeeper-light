import assert from "node:assert/strict";
import { test } from "node:test";
import { createId } from "../src/lib/ids.js";

const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function timeOf(id) {
  return parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}

test("createId makes a UUID v7: version 7, RFC variant, lower-case hex", () => {
  for (let index = 0; index < 200; index += 1) assert.match(createId(), V7);
});

test("createId carries the current time in milliseconds in its first 48 bits", () => {
  const before = Date.now();
  const id = createId();
  const after = Date.now();
  // The counter may move the time part on by a millisecond when it runs out, never more here.
  assert.ok(timeOf(id) >= before && timeOf(id) <= after + 1, `${timeOf(id)} not in ${before}..${after}`);
});

test("10,000 ids are all different", () => {
  const ids = new Set();
  for (let index = 0; index < 10_000; index += 1) ids.add(createId());
  assert.equal(ids.size, 10_000);
});

test("ids sort in the order they were made, also many in the same millisecond", () => {
  const ids = Array.from({ length: 10_000 }, () => createId());
  const sorted = [...ids].sort();
  assert.deepEqual(sorted, ids);
});

test("ids keep going up when the clock stands still or goes back", (t) => {
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  const start = realNow() + 60_000;
  Date.now = () => start;
  const sameMs = Array.from({ length: 5_000 }, () => createId());
  Date.now = () => start - 10_000;
  const afterBack = Array.from({ length: 10 }, () => createId());
  const all = [...sameMs, ...afterBack];
  assert.deepEqual([...all].sort(), all);
  assert.equal(new Set(all).size, all.length);
  assert.ok(timeOf(afterBack.at(-1)) >= start, "a clock going back never makes a smaller id");
});
