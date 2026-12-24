import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Wiring 36, "Pinned Add button" (decided 7 Dec 2026), in real Edge with the long "All" list: with the top
// item ticked "Add 1 item" is in view without scrolling, 48px or taller; at the list's end the bar covers
// nothing; no sideways scroll. At 360px also with the search box focused and with the keyboard up (a
// shorter visual viewport); at 1280px the bar stays inside the dialog.

const SEEDS = { items: `await setPreference("posSetupCompleted", true);
  await setPreference("starterCategories", ["provisions"]);` };

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const bar = document.querySelector("[data-pinned-add]");
  const add = bar.querySelector("button");
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const holder = bar.closest("[data-wide-dialog]") ?? document.querySelector("[data-page-area]");
  const rows = [...holder.querySelectorAll("button[aria-pressed], [data-added]")].filter((el) => !el.closest("[role=group]"));
  const last = bar.previousElementSibling;
  return {
    inDialog: !!bar.closest("[data-wide-dialog]"),
    innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
    holderScrollWidth: holder.scrollWidth, holderClientWidth: holder.clientWidth,
    bar: rect(bar), add: { ...rect(add), text: add.textContent.trim(), disabled: add.disabled },
    holder: rect(holder), rows: rows.length, lastRow: rect(rows.at(-1)), beforeBar: rect(last)
  };
})()`;

// Scrolls every scroll box around the list to its end.
const TO_END = `(() => {
  for (const el of document.querySelectorAll("*")) if (el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
  return true;
})()`;

function checkBar(m, label, visibleBottom = m.innerHeight) {
  assert.ok(m.scrollWidth <= m.innerWidth && m.holderScrollWidth <= m.holderClientWidth, `${label}: no sideways scroll`);
  assert.ok(m.add.top >= 0 && m.add.bottom <= visibleBottom + 0.5, `${label}: Add is in view (${m.add.top}-${m.add.bottom} of ${visibleBottom})`);
  assert.ok(m.add.height >= 47.5, `${label}: Add is 48px or taller (${m.add.height})`);
  assert.ok(m.bar.left >= m.holder.left - 0.5 && m.bar.right <= m.holder.right + 0.5, `${label}: the bar stays inside the pane`);
}

function checkEnd(m, label) {
  assert.ok(m.lastRow.bottom <= m.bar.top + 0.5, `${label}: the bar does not cover the last row (${m.lastRow.bottom} > ${m.bar.top})`);
  assert.ok(m.beforeBar.bottom <= m.bar.top + 0.5, `${label}: nor the line under the list`);
}

test("36 from 39: the Add button is pinned at 360x640 and 1280x720", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[360, 640], [1280, 720]]) {
      const label = `${width}x${height}`;
      await app.open("items", width, height);
      // layout_v2 point 5: on the phone Items is a slot of the bar (the helper), on wide a rail row.
      if (width < 768) await app.tab("Items");
      else await app.steps(["^Items$"]);
      await app.steps(["Add from starter list"]);
      await app.shows(" Add 0 items$");
      // "Add 0 items" is on screen while the list still says it is loading, so wait for the rows MEASURE reads.
      await waitFor(() => app.evaluate(`(() => {
        const bar = document.querySelector("[data-pinned-add]");
        const holder = bar?.closest("[data-wide-dialog]") ?? document.querySelector("[data-page-area]");
        return !!bar && [...holder.querySelectorAll("button[aria-pressed]")].some((el) => !el.closest("[role=group]"));
      })()`), "the starter rows");
      await sleep(300);
      let m = await app.evaluate(MEASURE);
      assert.ok(m.rows > 100, `${label}: a long list (${m.rows})`);
      checkBar(m, `${label} nothing ticked`);
      assert.equal(m.add.disabled, true, label);

      await app.steps(["^Rice$"]);
      await app.shows(" Add 1 item$");
      await sleep(200);
      m = await app.evaluate(MEASURE);
      checkBar(m, `${label} one ticked`);
      assert.equal(m.add.disabled, false, label);
      // sweep_30b point 33: "wide dialogs: every button full width, main button first" (before: 240px at most).
      if (width >= 768) assert.ok(m.inDialog && Math.abs(m.add.width - m.bar.width) <= 1, `${label}: Add fills the dialog's bar (${m.add.width} of ${m.bar.width})`);

      await app.evaluate(TO_END);
      await sleep(200);
      m = await app.evaluate(MEASURE);
      checkBar(m, `${label} at the end`);
      checkEnd(m, `${label} at the end`);

      if (width >= 768) continue;
      await app.evaluate(`(() => { document.querySelector("main input").focus(); return true; })()`);
      await sleep(200);
      m = await app.evaluate(MEASURE);
      checkBar(m, `${label} search focused`);

      // The keyboard covers the bottom 260px without resizing the page (iOS).
      const keyboard = 260;
      await app.evaluate(`(() => {
        Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => innerHeight - ${keyboard} });
        window.visualViewport.dispatchEvent(new Event("resize"));
        return true;
      })()`);
      await waitFor(() => app.evaluate(`document.querySelector("[data-pinned-add]").style.bottom === "${keyboard}px"`), "the bar to move up");
      await app.evaluate(`(() => { document.querySelector("main input").scrollIntoView({ block: "start" }); return true; })()`);
      await sleep(200);
      checkBar(await app.evaluate(MEASURE), `${label} keyboard up`, height - keyboard);
      await app.evaluate(TO_END);
      await sleep(200);
      m = await app.evaluate(MEASURE);
      checkBar(m, `${label} keyboard up, at the end`, height - keyboard);
      checkEnd(m, `${label} keyboard up, at the end`);
    }
  });
});
