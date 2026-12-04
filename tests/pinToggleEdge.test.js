import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Owner, 4 Dec 2026: the PIN toggle reads Show or Hide, and tapping it moves nothing.
const seeds = {
  forgot: `sessionStorage.clear();
  await openFreshShop();
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  setStartRoute("ForgotPin");`
};
const MEASURE = `(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10); };
  const toggles = [...document.querySelectorAll("main [data-pin-show]")];
  return {
    words: toggles.map((el) => [el.textContent.trim(), el.getAttribute("aria-pressed")]),
    toggles: toggles.map(rect),
    boxes: [...document.querySelectorAll("main [data-pin-box]")].map(rect),
    fits: toggles.every((el) => el.scrollWidth <= el.clientWidth),
    sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;

test("the PIN toggle at 320, 360 and 1280: Show, Hide and back, with no layout shift", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const width of [320, 360, 1280]) {
      await app.open("forgot", width, 800);
      await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-pin-show]").length === 2`), `${width}: the two PIN fields`);
      await app.evaluate("document.fonts.ready.then(() => true)");
      const before = await app.evaluate(MEASURE);
      assert.deepEqual(before.words, [["Show", "false"], ["Show", "false"]], `${width}: hidden`);
      for (const [, , w, h] of before.toggles) assert.ok(w >= 48 && h >= 48, `${width}: a 48px target (${w} x ${h})`);
      await app.evaluate(`document.querySelector("main [data-pin-show]").click()`);
      await waitFor(() => app.evaluate(`document.querySelector("main [data-pin-show]").textContent.trim() === "Hide"`), `${width}: Hide`);
      const shown = await app.evaluate(MEASURE);
      assert.deepEqual(shown.words, [["Hide", "true"], ["Show", "false"]], `${width}: only the tapped field`);
      assert.deepEqual([shown.toggles, shown.boxes], [before.toggles, before.boxes], `${width}: nothing moved`);
      assert.equal(shown.fits, true, `${width}: both words fit`);
      assert.equal(shown.sideways, false, `${width}: no sideways scroll`);
      await app.evaluate(`document.querySelector("main [data-pin-show]").click()`);
      await waitFor(() => app.evaluate(`document.querySelector("main [data-pin-show]").textContent.trim() === "Show"`), `${width}: Show again`);
      assert.deepEqual(await app.evaluate(MEASURE), before, `${width}: as at the start`);
    }
  });
});
