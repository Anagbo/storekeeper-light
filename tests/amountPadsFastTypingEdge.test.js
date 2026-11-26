import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, withEdgeApp } from "./helpers/edgeApp.js";
import { runFastCases, tapKeys } from "./helpers/fastTyping.js";

// The other pads that copy what is typed into the route params, tapped fast in real Edge at 360x740 and
// 768x1024 (the cases of sellFastTypingEdge, 5 runs each): 26 Collect pay part and Add debt "How much do
// they owe?". The pad must end on what was tapped.
const SEEDS = { kofi: `await setPreference("posSetupCompleted", true); await recordCreditSale({ name: "Kofi Mensah", amountPesewas: 500000000, now: Date.now() - 3 * 86400000 });` };
const SCREENS = [
  { name: "26 Collect pay part", steps: ["Owed|owe", "^Collect( from|$)", "^Pay part$"], shown: `document.querySelector("main output")?.textContent` },
  { name: "Add debt amount", steps: ["Owed|owe", "Add debt$", "Kofi Mensah", "^Next"], shown: `document.querySelector("[data-debt-amount] strong")?.textContent` }
];
const padKeys = (keys) => keys.map((key) => (key === "Backspace" ? "Delete" : key));

test("Collect pay part and Add debt amount keep a fast-tapped amount at 360 and 768 (5 runs of each case)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const failures = [];
    for (const screen of SCREENS) {
      for (const [width, height] of [[360, 740], [768, 1024]]) {
        await app.open("kofi", width, height);
        await app.steps(screen.steps);
        failures.push(...await runFastCases({
          app,
          at: `${screen.name} ${width}x${height}`,
          shown: screen.shown,
          type: (keys, mode) => tapKeys(app, padKeys(keys), mode),
          clear: () => tapKeys(app, Array(8).fill("Delete"), "frame")
        }));
      }
    }
    assert.deepEqual(failures, []);
  });
});
