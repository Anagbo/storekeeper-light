import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// SLOW tier. Settings look (21 Dec 2026): the Shop Save is the card's width on the phone and 240px on wide,
// at the right (wide_v2 B, C), 56px; on the phone Done has 24px or more above it and below it. The version line:
// the end of the phone page, the foot of the section list on wide. SHOTS=<folder> keeps pictures at 340, 768 and 1280.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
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

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const save = document.querySelector("[data-settings-save]");
  if (!save || document.fonts.status !== "loaded") return null;
  const form = save.closest("form");
  const style = getComputedStyle(form);
  const done = document.querySelector("[data-settings-done]");
  let above = null, below = null;
  if (done) {
    done.scrollIntoView({ block: "end" });
    const area = document.querySelector("[data-page-area]");
    area.scrollTop = area.scrollHeight;
    const box = done.getBoundingClientRect();
    above = box.top - done.previousElementSibling.getBoundingClientRect().bottom;
    below = area.getBoundingClientRect().bottom - box.bottom;
  }
  const s = save.getBoundingClientRect();
  const f = form.getBoundingClientRect();
  return {
    width: s.width, height: s.height, left: s.left - f.left - parseFloat(style.paddingLeft),
    inner: f.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), above, below,
    sw: document.documentElement.scrollWidth, iw: innerWidth
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

// The version line, the last thing on the page: scrolled to the end it is on screen and not under anything.
const VERSION = `(() => {
  const line = document.querySelector("[data-app-version]");
  if (!line || document.fonts.status !== "loaded") return null;
  const area = document.querySelector("[data-page-area]");
  area.scrollTop = area.scrollHeight;
  const box = line.getBoundingClientRect();
  const style = getComputedStyle(line);
  return {
    text: line.textContent, size: style.fontSize, select: style.userSelect, top: box.top, bottom: box.bottom, ih: innerHeight,
    hit: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === line,
    sw: document.documentElement.scrollWidth, iw: innerWidth
  };
})()`;

test("Settings at 340x667: the version line is at the end, 13px, with no sideways scroll", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    await app.open("s", 340, 667);
    await app.openMenu("^Menu$");
    await app.click("^Settings$");
    const m = await waitFor(() => app.evaluate(VERSION), "the version line");
    assert.equal(m.text, "Version 0.0.0 (dev)");
    assert.equal(m.size, "13px");
    assert.notEqual(m.select, "none", "the text can be selected");
    assert.ok(m.top >= 0 && m.bottom <= m.ih && m.hit, `on screen after scrolling (${m.top} to ${m.bottom} of ${m.ih})`);
    assert.ok(m.sw <= m.iw, "no sideways scroll");
    await shot(app, "version-340");
  });
});

// Wide: the line is the foot of the section list, and nothing is under the two columns.
const FOOT = `(() => {
  const line = document.querySelector("[data-app-version]");
  const list = document.querySelector("[data-settings-list]");
  const columns = document.querySelector("[data-settings-columns]");
  const row = document.querySelector("[data-settings-row]");
  if (!line || !list || !row || document.fonts.status !== "loaded") return null;
  const box = line.getBoundingClientRect();
  const style = getComputedStyle(line);
  return {
    inList: list.contains(line), underColumns: columns.nextElementSibling?.textContent ?? "",
    size: style.fontSize, color: style.color, align: style.textAlign,
    left: box.left - row.getBoundingClientRect().left,
    foot: list.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom) - box.bottom,
    hit: document.elementFromPoint(box.left + 4, box.top + box.height / 2) === line,
    sw: document.documentElement.scrollWidth, iw: innerWidth
  };
})()`;

test("Settings at 768 and 1280: the version line is at the foot of the section list, 13px, left", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const [width, height] of [[768, 800], [1280, 800]]) {
      await app.open("s", width, height);
      await app.click("^Settings$");
      await sleep(300);
      const m = await waitFor(() => app.evaluate(FOOT), `${width}px: the version line`);
      assert.ok(m.inList, `${width}px: in the section list`);
      assert.equal(m.underColumns, "", `${width}px: nothing under the two columns`);
      assert.deepEqual([m.size, m.color, m.align], ["13px", "rgb(71, 85, 105)", "left"]);
      assert.ok(Math.abs(m.left) <= 0.5, `${width}px: starts where the rows start (${m.left})`);
      assert.ok(Math.abs(m.foot) <= 0.5 && m.hit, `${width}px: at the bottom of the column, on screen (${m.foot})`);
      assert.ok(m.sw <= m.iw, `${width}px: no sideways scroll`);
      await shot(app, `versionwide-${width}`);
    }
  });
});

test("Settings at 340 and 1280: the Shop Save width and the space around Done",{ skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: { s: SEED } }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 900]]) {
      await app.open("s", width, height);
      // Wide: Settings is a row of the sidebar; on the phone it is in the account sheet.
      if (width < 768) await app.openMenu("^Menu$");
      await app.click("^Settings$");
      await sleep(300);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-save]")`), `${width}px: Settings`);
      if (width === 340) await shot(app, "settings-340-top");
      const m = await waitFor(() => app.evaluate(MEASURE), `${width}px: measured`);
      assert.ok(m.sw <= m.iw, `${width}px: no sideways scroll`);
      assert.ok(m.height >= 55.5, `${width}px: Save is 56px (${m.height})`);
      if (width === 340) {
        assert.ok(Math.abs(m.left) <= 0.5, `${width}px: Save starts at the card's left (${m.left})`);
        assert.ok(Math.abs(m.width - m.inner) <= 0.5, `${width}px: Save is the card width (${m.width} of ${m.inner})`);
        assert.ok(m.above >= 23.5, `${width}px: 24px above Done (${m.above})`);
        assert.ok(m.below >= 23.5, `${width}px: 24px below Done (${m.below})`);
        await shot(app, "settings-340-bottom");
      } else {
        // wide_v2 B, C: the main button of the pane's bar, 240px at the right.
        assert.ok(Math.abs(m.width - 240) <= 0.5, `${width}px: Save is 240px (${m.width})`);
        assert.ok(Math.abs(m.left + m.width - m.inner) <= 0.5, `${width}px: Save ends at the card's right (${m.left + m.width} of ${m.inner})`);
      }
    }
  });
});
