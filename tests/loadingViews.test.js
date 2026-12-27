import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { LOADING_LIMIT_MS, loadAppFile } from "../src/lib/loadingLimit.js";
import { findButton, flushEffects, loadJsx, render, textOf } from "./helpers/renderJsx.js";

// What a loading line becomes when it runs out of time, and an app file that does not arrive.

const NOT_REACHED = /Could not reach the server\. Check your connection and try again\./;

// Draws `element` with the timers held: `pass(view)` runs the time limit.
async function withHeldTimers(run) {
  const { setTimeout: realTimeout, clearTimeout: realClear } = globalThis;
  const timers = new Map();
  let made = 0;
  globalThis.setTimeout = (call, ms) => { made += 1; timers.set(made, { call, ms }); return made; };
  globalThis.clearTimeout = (id) => { timers.delete(id); };
  const draw = (view) => { view.rerender(); flushEffects(view, { tracked: true }); view.rerender(); };
  try {
    await run({
      draw,
      pass(view) {
        draw(view);
        const due = [...timers].filter(([, timer]) => timer.ms === LOADING_LIMIT_MS);
        assert.equal(due.length, 1, "one time limit running");
        for (const [id, timer] of due) { timers.delete(id); timer.call(); }
        draw(view);
      }
    });
  } finally {
    globalThis.setTimeout = realTimeout;
    globalThis.clearTimeout = realClear;
  }
}

test("the limit is 15 seconds", () => assert.equal(LOADING_LIMIT_MS, 15_000));

test("a line read on the phone: it says the screen could not load, and Try again starts it over", async () => {
  const { TimedLoading } = await loadJsx("src/pos/TimedLoading.jsx");
  await withHeldTimers(async ({ draw, pass }) => {
    let tries = 0;
    const view = render({ type: TimedLoading, props: { text: "Loading your shop…", onTryAgain: () => { tries += 1; } } });
    draw(view);
    assert.equal(textOf(view.tree), "Loading your shop…");
    pass(view);
    assert.equal(textOf(view.tree), "This screen could not load.Try again");
    findButton(view.tree, "Try again").props.onClick();
    draw(view);
    assert.equal(tries, 1);
    assert.equal(textOf(view.tree), "Loading your shop…");
    pass(view);
    assert.match(textOf(view.tree), /This screen could not load\./, "the new try has a limit too");
  });
});

test("the start: a file that does not arrive in time is the amber line with Try again, which starts the app afresh", async () => {
  const { StartLoading } = await loadJsx("src/App.jsx");
  const realWindow = globalThis.window;
  let reloads = 0;
  globalThis.window = { ...realWindow, location: { reload: () => { reloads += 1; } } };
  try {
    await withHeldTimers(async ({ draw, pass }) => {
      const view = render({ type: StartLoading, props: {} });
      draw(view);
      assert.equal(textOf(view.tree), "Loading your shop…");
      pass(view);
      assert.match(textOf(view.tree), NOT_REACHED);
      findButton(view.tree, "Try again").props.onClick();
      assert.equal(reloads, 1);
    });
  } finally {
    globalThis.window = realWindow;
  }
});

test("an app file is asked for twice; still not there, the amber line stands where the app would be", async () => {
  let asked = 0;
  assert.equal(await loadAppFile(async () => { asked += 1; if (asked === 1) throw new TypeError("Failed to fetch"); return "file"; }), "file");
  assert.equal(asked, 2);
  asked = 0;
  const error = await loadAppFile(async () => { asked += 1; throw new TypeError("Failed to fetch"); }).catch((thrown) => thrown);
  assert.equal(asked, 2);
  assert.equal(error.screenNotLoaded, true);

  const { AppFileBoundary } = await loadJsx("src/App.jsx");
  const Missing = () => { throw error; };
  const view = render({ type: AppFileBoundary, props: { children: { type: Missing, props: {} } } });
  assert.match(textOf(view.tree), NOT_REACHED);
  assert.ok(findButton(view.tree, "Try again"));
  const Broken = () => { throw new Error("something else"); };
  assert.throws(() => render({ type: AppFileBoundary, props: { children: { type: Broken, props: {} } } }), /something else/);
});
