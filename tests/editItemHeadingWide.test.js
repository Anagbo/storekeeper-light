import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// UI polish 3, item 1: on wide the Edit item pane title (40) shows whole, inside the card, above the
// Item name label (it used to be squeezed by the scrolling field column and only its lower half showed).
const SEEDS = { items: `await setPreference("posSetupCompleted", true); await createProduct({ name: "Bread", pricePesewas: 500 });` };

const HEADING = `(() => {
  const pane = document.querySelector("[data-items-pane]");
  const h = pane.querySelector("#item-pane-title");
  const label = [...pane.querySelectorAll("label span")].find((s) => s.textContent.trim() === "Item name");
  const scroller = h.parentElement;
  const box = (el) => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom }; };
  return { h: box(h), label: box(label), card: box(scroller), full: h.scrollHeight <= h.clientHeight + 1 };
})()`;

test("Edit item heading shows whole on wide (768, 1280)", { skip: browser ? false : "no Chrome or Edge found", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[768, 1024], [768, 600], [1280, 800], [1280, 600]]) {
      const at = `${width}x${height}`;
      await app.open("items", width, height);
      await app.click("^Items$");
      await app.click("^Bread");
      await waitFor(() => app.evaluate(`!!document.querySelector("#item-pane-title")`), `${at}: pane`);
      await sleep(300);
      const m = await app.evaluate(HEADING);
      assert.ok(m.full, `${at}: the heading is not cut (${JSON.stringify(m)})`);
      assert.ok(m.h.t >= m.card.t - 0.5, `${at}: heading top inside the card (${JSON.stringify(m)})`);
      assert.ok(m.h.b <= m.label.t, `${at}: heading above Item name, no overlap (${JSON.stringify(m)})`);
    }
  });
});
