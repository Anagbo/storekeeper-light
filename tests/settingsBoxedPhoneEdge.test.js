import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Backup and restore and MoMo payments: boxed sections on the phone only (decided 11 Dec 2026), real Edge.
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
const SHOTS = process.env.BOXED_SHOTS_DIR;

async function toPane(app, width, row) {
  if (width < 768) await app.click("^Open menu$|^Menu$");
  await app.click("^Settings$");
  await sleep(300);
  await app.click(`^${row}`);
  await sleep(400);
}
async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
}
const BOX = `((el) => el ? { border: getComputedStyle(el).borderTopWidth + " " + getComputedStyle(el).borderTopColor, radius: getComputedStyle(el).borderTopLeftRadius, top: el.getBoundingClientRect().top } : null)`;

const BACKUP = `(() => {
  const box = ${BOX};
  const save = box(document.querySelector("[data-backup-box=save]"));
  const restore = box(document.querySelector("[data-backup-box=restore]"));
  const titleBottom = (id) => document.getElementById(id)?.getBoundingClientRect().bottom ?? null;
  const btns = [...document.querySelectorAll("[data-backup-tile] button")].map((b) => ({ name: b.textContent.trim(), h: b.getBoundingClientRect().height }));
  return { save, restore, saveTitle: titleBottom("backup-save-title"), restoreTitle: titleBottom("backup-restore-title"), icons: document.querySelectorAll("[data-icon=download], [data-icon=upload]").length, btns, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
})()`;

const MOMO = `(() => {
  const box = ${BOX};
  const numbers = box(document.querySelector("[data-box=momo-numbers]"));
  const tap = box(document.querySelector("[data-box=momo-tap]"));
  const title = [...document.querySelectorAll("h2")].find((h) => h.textContent === "When I tap MoMo");
  const group = document.querySelector("[role=radiogroup][aria-label='When I tap MoMo']");
  const rows = [...(group?.querySelectorAll("[role=radio]") ?? [])].map((r) => ({ h: r.getBoundingClientRect().height, checked: r.getAttribute("aria-checked"), dot: !!r.querySelector("span[aria-hidden] > span"), edge: getComputedStyle(r).borderTopWidth + " " + getComputedStyle(r).borderTopColor }));
  const bar = document.querySelector("div.fixed.border-t");
  return { numbers, tap, titleBottom: title?.getBoundingClientRect().bottom ?? null, rows, overflow: tap ? getComputedStyle(document.querySelector("[data-box=momo-tap]")).overflow : null, bar: bar ? getComputedStyle(bar).borderTopWidth + " " + getComputedStyle(bar).borderTopColor : null, sw: document.documentElement.scrollWidth, iw: window.innerWidth };
})()`;

test("Backup and restore: two boxes on the phone, flat on wide", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [340, 390, 411, 768, 1280]) {
      await app.open("s", width, 900);
      await toPane(app, width, "Backup and restore");
      const m = await waitFor(() => app.evaluate(BACKUP).then((v) => (v?.btns.length >= 2 ? v : null)), `${width}px: the backup sections`);
      assert.equal(m.icons, 2, `${width}px: both arrow icons`);
      assert.ok(m.sw <= m.iw, `${width}px: no overflow`);
      for (const b of m.btns) assert.ok(b.h >= 48, `${width}px: ${b.name} is ${b.h}px`);
      if (width < 768) {
        for (const [box, title] of [[m.save, m.saveTitle], [m.restore, m.restoreTitle]]) {
          assert.ok(box, `${width}px: box exists`);
          assert.equal(box.border, "1px rgb(226, 232, 240)");
          assert.equal(box.radius, "14px");
          assert.ok(title <= box.top, `${width}px: title above its box`);
        }
        if (width === 411) await shot(app, "backup-411");
      } else {
        assert.ok(!m.save || m.save.border.startsWith("0px"), `${width}px: no box`);
        assert.ok(!m.restore || m.restore.border.startsWith("0px"), `${width}px: no box`);
      }
    }
  });
});

test("MoMo payments: two boxes on the phone, flat on wide", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const width of [340, 390, 411, 768, 1280]) {
      await app.open("s", width, 900);
      await toPane(app, width, "MoMo payments");
      const m = await waitFor(() => app.evaluate(MOMO).then((v) => (v?.rows.length >= 2 ? v : null)), `${width}px: the MoMo options`);
      assert.ok(m.sw <= m.iw, `${width}px: no overflow`);
      if (width >= 768) {
        assert.equal(m.numbers, null, `${width}px: no boxes`);
        assert.equal(m.tap, null, `${width}px: no boxes`);
        continue;
      }
      for (const box of [m.numbers, m.tap]) {
        assert.ok(box, `${width}px: both boxes exist`);
        assert.equal(box.border, "1px rgb(226, 232, 240)");
        assert.equal(box.radius, "14px");
      }
      assert.ok(m.titleBottom <= m.tap.top, `${width}px: the title is above the second box`);
      assert.equal(m.overflow, "hidden");
      for (const r of m.rows) assert.ok(r.h >= 48, `${width}px: option row ${r.h}px`);
      assert.ok(m.rows.every((r, i) => (i === 0 ? r.edge.startsWith("0px") : r.edge === "1px rgb(226, 232, 240)")), `${width}px: a thin divider between rows only (${m.rows.map((r) => r.edge)})`);
      assert.equal(m.rows.filter((r) => r.checked === "true").length, 1);
      assert.ok(m.rows.filter((r) => r.checked === "true").every((r) => r.dot), "the selected row has the filled radio");
      assert.equal(m.bar, "1px rgb(226, 232, 240)", `${width}px: the Save bar rule is unchanged`);
      await app.evaluate(`(() => { const r = document.querySelectorAll("[role=radiogroup][aria-label='When I tap MoMo'] [role=radio]")[1]; const b = r.getBoundingClientRect(); const el = document.elementFromPoint(b.left + 3, b.top + b.height / 2); (el.closest("[role=radio]") || el).click(); return true; })()`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[role=radiogroup][aria-label='When I tap MoMo'] [role=radio]")[1].getAttribute("aria-checked") === "true"`), `${width}px: the row selects`);
      const after = await app.evaluate(MOMO);
      assert.ok(after.rows[1].dot, "the chosen row keeps the filled radio");
      if (width === 411) await shot(app, "momo-411");
    }
  });
});
