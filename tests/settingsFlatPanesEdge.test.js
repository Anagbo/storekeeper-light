import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Settings panes, flat sections (decided 2 Dec 2026), real Edge: Backup and restore has two flat sections
// with a thin divider and no soft grey fill; MoMo payments has divider rows, no bordered card, and option
// rows of 48px or more where the whole row selects and the selected one keeps its filled radio.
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
const SHOTS = process.env.FLAT_SHOTS_DIR;

async function toPane(app, width, row) {
  if (width < 768) await app.openMenu("^Open menu$|^Menu$");
  await app.click("^Settings$");
  await sleep(300);
  if (row) await app.click(`^${row}`);
  await sleep(400);
}
async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}

const BACKUP = `(() => {
  const root = document.querySelector("[data-backup-tile=save]")?.parentElement;
  if (!root) return null;
  const all = [root, ...root.querySelectorAll("*")];
  const fills = all.filter((el) => getComputedStyle(el).backgroundColor === "rgb(241, 245, 249)").length;
  const restore = root.querySelector("[data-backup-tile=restore]");
  const btns = [...root.querySelectorAll("button")].map((b) => ({ name: b.textContent.trim(), h: b.getBoundingClientRect().height }));
  return { fills, divider: parseFloat(getComputedStyle(restore).borderTopWidth), dividerColor: getComputedStyle(restore).borderTopColor, btns, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
})()`;

const MOMO = `(() => {
  const group = document.querySelector("[role=radiogroup][aria-label='When I tap MoMo']");
  if (!group) return null;
  const main = group.closest("main") || document.body;
  const scope = document.querySelector("[data-settings-pane-body]") || main;
  const bordered = [...scope.querySelectorAll("div, section")].filter((el) => { const s = getComputedStyle(el); return parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0 && s.borderTopStyle !== "none" && el.getBoundingClientRect().width > 0 && el.querySelector("button") && el.getAttribute("role") !== "alert"; }).length;
  const rows = [...group.querySelectorAll("[role=radio]")].map((r) => ({ h: r.getBoundingClientRect().height, checked: r.getAttribute("aria-checked"), dot: !!r.querySelector("span[aria-hidden] > span"), radius: parseFloat(getComputedStyle(r).borderTopLeftRadius), edge: parseFloat(getComputedStyle(r).borderTopWidth) }));
  const dividers = [...main.querySelectorAll("div")].filter((el) => parseFloat(getComputedStyle(el).borderTopWidth) > 0 && getComputedStyle(el).borderTopColor === "rgb(226, 232, 240)").length + (getComputedStyle(group).getPropertyValue("--tw-divide-y-reverse") !== "" ? 1 : 0);
  return { bordered, rows, dividers, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
})()`;

test("Backup and restore: flat sections with a divider, no soft fill", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    // Flat is the wide look; the phone (below 768px) has boxes (settingsBoxedPhoneEdge.test.js).
    for (const width of [768, 1280]) {
      await app.open("s", width, 900);
      await toPane(app, width, "Backup and restore");
      const m = await waitFor(() => app.evaluate(BACKUP), `${width}px: the backup sections`);
      assert.equal(m.fills, 0, `${width}px: no #F1F5F9 fill`);
      assert.equal(m.divider, 2, `${width}px: a divider above Restore`);
      assert.equal(m.dividerColor, "rgb(226, 232, 240)");
      for (const b of m.btns) assert.ok(b.h >= 48, `${width}px: ${b.name} is ${b.h}px`);
      assert.deepEqual(m.btns.map((b) => b.name).filter((n) => /backup/i.test(n)), ["Download backup", "Choose backup file"]);
      assert.ok(m.sw <= m.iw, `${width}px: no overflow`);
      if (width === 340 || width === 1280) await shot(app, `backup-${width}`);
    }
  });
});

test("MoMo payments: divider rows, whole-row options, filled radio", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    // Flat is the wide look; the phone (below 768px) has boxes (settingsBoxedPhoneEdge.test.js).
    for (const width of [768, 1280]) {
      await app.open("s", width, 900);
      await toPane(app, width, "MoMo payments");
      const m = await waitFor(() => app.evaluate(MOMO), `${width}px: the MoMo options`);
      assert.ok(m.dividers >= 2, `${width}px: dividers between the rows`);
      assert.equal(m.bordered, 0, `${width}px: no bordered card in the pane`);
      assert.ok(m.rows.length >= 2);
      assert.ok(m.rows.every((r) => r.edge === 0), `${width}px: no border line on the option rows (the curved leftover)`);
      for (const r of m.rows) assert.ok(r.h >= 48, `${width}px: option row ${r.h}px`);
      assert.equal(m.rows.filter((r) => r.checked === "true").length, 1);
      assert.ok(m.rows.filter((r) => r.checked === "true").every((r) => r.dot), "the selected row has the filled radio");
      assert.ok(m.rows.every((r) => r.radius === 14), `${width}px: every option row has a 14px radius (${m.rows.map((r) => r.radius)})`);
      assert.ok(m.sw <= m.iw, `${width}px: no overflow`);
      // The whole row selects: click the second option at its far left edge.
      await app.evaluate(`(() => { const r = document.querySelectorAll("[role=radiogroup][aria-label='When I tap MoMo'] [role=radio]")[1]; const b = r.getBoundingClientRect(); const el = document.elementFromPoint(b.left + 3, b.top + b.height / 2); (el.closest("[role=radio]") || el).click(); return true; })()`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[role=radiogroup][aria-label='When I tap MoMo'] [role=radio]")[1].getAttribute("aria-checked") === "true"`), `${width}px: the row selects`);
      const after = await app.evaluate(MOMO);
      assert.equal(after.rows.filter((r) => r.checked === "true").length, 1);
      assert.ok(after.rows[1].dot, "the chosen row shows the filled radio");
      if (width === 340 || width === 1280) await shot(app, `momo-${width}`);
    }
  });
});
