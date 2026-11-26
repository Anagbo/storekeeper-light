import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";
import { pressKeys, runFastCases } from "./helpers/fastTyping.js";

// 15 Sell typed fast on the keyboard in real Edge, at 360x740 (phone) and 768x1024 (wide): 7 digits back to
// back, then one frame apart, then 1234, Backspace, 5, 6 both ways; each case 5 times. The pad must end on
// what was typed. Sell writes its pad to the route params and takes an amount from outside back from them,
// so an echo of its own earlier value must never roll the pad back.
const SEEDS = { base: `await setPreference("posSetupCompleted", true);` };
const SHOWN = `document.querySelector("main output")?.textContent`;

test("15 Sell keeps a fast-typed amount at 360 and 768 (5 runs of each case)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const failures = [];
    for (const [width, height] of [[360, 740], [768, 1024]]) {
      await app.open("base", width, height);
      await app.steps(["^Sell$"]);
      failures.push(...await runFastCases({
        app,
        at: `${width}x${height}`,
        shown: SHOWN,
        type: (keys, mode) => pressKeys(app, keys, mode),
        clear: () => pressKeys(app, Array(8).fill("Backspace"), "frame")
      }));
    }
    assert.deepEqual(failures, []);
  });
});
