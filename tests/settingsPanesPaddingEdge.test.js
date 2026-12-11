import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wide Settings in real Edge: the Shop, MoMo payments and Backup panes share one padded container, so the
// heading sits the same distance (24px or more) from the pane border, the inner cards sit inside it, and the
// MoMo option list has a single bottom border.
const SEED = `
  for (const info of await indexedDB.databases()) {
    if (info.name && info.name.startsWith("storekeeper") && info.name !== "storekeeper-shop-test") {
      await new Promise((done) => { const request = indexedDB.deleteDatabase(info.name); request.onsuccess = request.onerror = request.onblocked = () => done(); });
    }
  }
  const { startShops, saveShopName } = await import("./src/db/shops.js");
  await startShops();
  await setPreference("posSetupCompleted", true);
  await saveShopName("Ama’s Shop");`;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const measure = (id) => `(() => {
  const pane = document.querySelector("[data-settings-pane=${id}]");
  if (!pane) return null;
  const p = pane.getBoundingClientRect();
  const h = pane.querySelector("h2").getBoundingClientRect();
  const inner = [...pane.querySelectorAll("[data-settings-pane-body] > *:not(h2)")].map((x) => x.getBoundingClientRect());
  const group = pane.querySelector("[role=radiogroup]");
  let lastBorder = null;
  if (group) { const card = group.parentElement; const c = card.getBoundingClientRect(); const l = group.lastElementChild.getBoundingClientRect(); lastBorder = { gap: c.bottom - l.bottom, bw: parseFloat(getComputedStyle(group.lastElementChild).borderBottomWidth) }; }
  return { left: h.left - p.left, innerMin: Math.min(...inner.map((r) => r.left - p.left)), innerRight: Math.min(...inner.map((r) => p.right - r.right)), lastBorder, scrollWidth: document.documentElement.scrollWidth, innerWidth };
})()`;

test("wide Settings panes: same padding on Shop, MoMo and Backup", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const [width, height] of [[768, 900], [1024, 900], [1280, 900]]) {
      await app.open("s", width, height);
      await app.click("^Settings$");
      await sleep(400);
      const lefts = [];
      for (const [id, row] of [["shop", null], ["momo", "MoMo payments"], ["backup", "Backup and restore"]]) {
        if (row) { await app.click(`^${row}`); await sleep(400); }
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-pane=${id}]")`), `${width}px: the ${id} pane`);
        const m = await app.evaluate(measure(id));
        assert.ok(m.left >= 24, `${width}px ${id}: heading ${m.left}px from the border`);
        assert.ok(m.innerMin >= 24 - 0.5 && m.innerRight >= 24 - 0.5, `${width}px ${id}: cards inside the padding (${m.innerMin}, ${m.innerRight})`);
        assert.ok(m.scrollWidth <= m.innerWidth, `${width}px ${id}: no sideways scroll`);
        if (m.lastBorder) assert.ok(m.lastBorder.bw === 0, `${width}px: option list last row has no own bottom border`);
        lefts.push(m.left);
      }
      assert.ok(Math.max(...lefts) - Math.min(...lefts) <= 0.5, `${width}px: same heading inset (${lefts})`);
    }
  });
});
