import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// B1 Fresh-phone staff path in a real browser: on the first-run screen (21) the outlined button "Already
// have an account? Sign in" and its grey line are there without scrolling sideways, the button opens Sign
// in (74) and Back returns to 21.
const seeds = { firstRun: `await openFreshShop(); await setPreference("posSetupCompleted", false);` };
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const bodyText = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await bodyText(app)), what);

test("21 to 74 and Back at 360 and 1280", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("firstRun", width, height);
      await shows(app, /How do you want to sell\?/, `${width}: 21`);
      const placed = await app.evaluate(`(() => {
        const button = document.querySelector("[data-setup-sign-in]");
        const helper = document.querySelector("[data-setup-sign-in-helper]");
        const b = button.getBoundingClientRect();
        const h = helper.getBoundingClientRect();
        return { look: button.dataset.look, tall: b.height >= 48, under: h.top >= b.bottom, helper: getComputedStyle(helper).fontSize, sideways: document.documentElement.scrollWidth > innerWidth };
      })()`);
      assert.deepEqual(placed, { look: "other", tall: true, under: true, helper: "15px", sideways: false }, `${width}: the button and its line`);
      await app.evaluate(`document.querySelector("[data-setup-sign-in]").click()`);
      await shows(app, /Forgot your PIN\?/, `${width}: 74`);
      await app.evaluate(`document.querySelector("button[aria-label='Back']").click()`);
      await shows(app, /How do you want to sell\?/, `${width}: back on 21`);
    }
  });
});
