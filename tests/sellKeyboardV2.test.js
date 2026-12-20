import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { addItem, readSell, sellSeed } from "./helpers/sellBar.js";

// layout_v2 point 7 KEYBOARD (hard rule, V2-2), real Edge at 340x667. While Find item has focus the tab bar, the bar
// and the Items | Amount switch are hidden, so at least two FULL tile rows (62px tile + 8px gap) show over the
// keyboard; they come back when the focus leaves; the cart and the typed search are kept.
// The keyboard is simulated two ways, both 300px high (as tests/addDebtAmountVisible.test.js: 640 to 340):
// - "resize": the page shrinks to 340x367 (Android resizes the layout viewport);
// - "overlay": the page keeps 340x667 and window.visualViewport reports 367px (iOS lays the keyboard over it).
const KEYBOARD = 300;
const SEEDS = { shop: sellSeed(30) };
const skip = !browser && "no browser";

const keyboardUp = {
  resize: (app) => app.send("Emulation.setDeviceMetricsOverride", { width: 340, height: 667 - KEYBOARD, deviceScaleFactor: 2, mobile: true }),
  overlay: (app) => app.evaluate(`(() => {
    Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => innerHeight - ${KEYBOARD} });
    window.visualViewport.dispatchEvent(new Event("resize"));
    return true;
  })()`)
};
const keyboardDown = {
  resize: (app) => app.send("Emulation.setDeviceMetricsOverride", { width: 340, height: 667, deviceScaleFactor: 2, mobile: true }),
  overlay: (app) => app.evaluate(`(delete window.visualViewport.height, window.visualViewport.dispatchEvent(new Event("resize")), true)`)
};

for (const how of ["resize", "overlay"]) {
  test(`20 at 340x667, keyboard (${how}): Find item focused hides the tab bar, the bar and the switch; two full tile rows show; all comes back on blur`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      await app.open("shop", 340, 667);
      await app.toSell();
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 4`), "the four tiles");
      await addItem(app, "Item 02");
      const before = await readSell(app);
      assert.ok(before.tabs && before.bar && before.switch, `before: the tab bar, the bar and the switch show (${JSON.stringify([before.tabs, before.bar, before.switch])})`);

      await app.evaluate(`(document.querySelector("main input").focus(), true)`);
      await app.type("Item");
      await keyboardUp[how](app);
      await sleep(250);
      await app.evaluate(`(document.activeElement.scrollIntoView({ block: "nearest" }), true)`);
      const open = await readSell(app);
      console.log(`keyboard ${how} at 340x667: ${open.fullRows} full tile rows`);
      assert.ok(open.focused, "Find item has the focus");
      assert.equal(open.tabs, null, "the tab bar is hidden");
      assert.equal(open.bar, null, "the bar is hidden");
      assert.equal(open.switch, null, "the Items | Amount switch is hidden");
      assert.ok(Math.abs(open.tileHeight - 62) < 1.5, `a tile is 62px (${open.tileHeight})`);
      assert.ok(open.fullRows >= 2, `at least two full tile rows over the keyboard (${open.fullRows}; view ends at ${open.viewBottom})`);
      assert.ok(open.scrollWidth <= open.width, "nothing sideways");

      await keyboardDown[how](app);
      await app.evaluate(`(document.activeElement.blur(), true)`);
      await waitFor(async () => { const s = await readSell(app); return s.tabs && s.bar && s.switch; }, "the tab bar, the bar and the switch back after the blur");
      const after = await readSell(app);
      assert.equal(await app.evaluate(`document.querySelector("main input").value`), "Item", "the typed search is kept");
      assert.ok(await app.evaluate(`!!document.querySelector('[data-item-tile="Item 02"] [data-count-badge]')`), "the cart is kept");
      assert.equal(after.summary?.text, "1 item in this sale", "the summary is back");
    });
  });
}
