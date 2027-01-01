import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { MESSAGE } from "./helpers/newVersionApp.js";
import { MESSAGE_ENV, WORKER } from "./helpers/newVersionLayout.js";
import { GOOD_LAYOUT, layoutOf, openWalk, shopSeed, sizeName, SIZES } from "./helpers/roleWalk.js";

// SLOW tier, real Edge. rules_global.new_version_message point 5 at every size: at the top of a long Home the card and
// no row; scrolled past it, one row directly under the header (on wide, at the top of the page), 64px or less, its
// button 48px or more, over nothing of the header or the sidebar; at the top again, the card. Where Home is too short
// for the card to leave (the tall screens), there is no row. NEW_VERSION_SHOTS_DIR=<folder> keeps the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.NEW_VERSION_SHOTS_DIR ?? "";
const SEEDS = {
  owner: `${shopSeed("owner", { items: 4 })}
  for (const name of ["Abena", "Esi", "Yaw"]) await recordCreditSale({ name, phone: "0241234567", amountPesewas: 5000 });`
};

const LOOK = `(() => {
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el || !el.getClientRects().length) return null;
    const { top, bottom, left, right, width, height } = el.getBoundingClientRect();
    return { top, bottom, left, right, width, height };
  };
  const row = document.querySelector("[data-new-version-row]");
  const button = row?.querySelector("button");
  const onTop = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
  return {
    innerWidth, row: box("[data-new-version-row]"), button: box("[data-new-version-row] button"), card: box("[data-new-version]"),
    area: box("[data-page-area]"), header: box("[data-pos-header]"), side: box("[data-side-nav]"),
    menu: box("[data-account-button]"), shop: box("[data-header-shop]"), chip: box("[data-pos-header] :is([data-sync-chip], [data-syncing])"),
    name: row?.getAttribute("aria-label") ?? null, says: row?.textContent ?? null, onTop: button ? onTop(button) : false,
    moves: row ? [getComputedStyle(row).animationName, getComputedStyle(row).transitionDuration] : null
  };
})()`;
const scroll = (app, to) => app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = ${to}; return true; })()`);
const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await sleep(150);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

test("the update message stays in view: one row under the header once the card has scrolled away", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: MESSAGE_ENV, startUp: true }, async (app) => {
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: WORKER });
    const left = [];
    for (const size of SIZES) {
      const at = sizeName(size);
      const file = at.replace(" ", "-");
      const phone = size[0] < 768;
      await openWalk(app, "owner", size);
      await app.tab("Home");
      await waitFor(() => app.evaluate(MESSAGE), `the message, ${at}`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-urgent-debtor]").length > 0`), `Home's figures, ${at}`);
      await sleep(300);
      let m = await app.evaluate(LOOK);
      assert.ok(m.card && m.row === null, `${at}: at the top, the card and no row`);
      assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, at);
      await shoot(app, `new-version-top-${file}`);

      await scroll(app, "area.scrollHeight");
      await sleep(300);
      m = await app.evaluate(LOOK);
      await shoot(app, `new-version-scrolled-${file}`);
      if (m.card.bottom > m.area.top + 0.5) {
        assert.equal(m.row, null, `${at}: the card is still on the screen, so no row`);
        continue;
      }
      left.push(at);
      assert.ok(m.row, `${at}: the card has left, so the row stands`);
      assert.ok(Math.abs(m.row.top - m.area.top) <= 0.5, `${at}: at the top of the page area (${m.row.top} / ${m.area.top})`);
      assert.ok(m.row.height <= 64.5, `${at}: 64px or less (${m.row.height})`);
      assert.ok(m.button.height >= 48 && m.button.top >= m.row.top && m.button.bottom <= m.row.bottom, `${at}: a button of ${m.button.height}px inside the row`);
      assert.ok(phone ? m.button.width > m.row.width * 0.75 : m.button.width >= 159.5 && m.button.width <= 240.5, `${at}: a button ${m.button.width}px wide`);
      assert.ok(phone || m.row.right - m.button.right <= 24, `${at}: at the right (${m.row.right - m.button.right})`);
      assert.deepEqual([m.name, m.says, m.onTop], ["A new version is ready.", "Update now", true], `${at}: named by the message, over the page`);
      assert.deepEqual(m.moves, ["none", "0s"], `${at}: no animation`);
      if (phone) {
        assert.ok(Math.abs(m.row.top - m.header.bottom) <= 0.5, `${at}: directly under the header`);
        for (const [what, box] of [["the Menu button", m.menu], ["the shop name", m.shop], ["the chip", m.chip]]) {
          assert.ok(box && !overlaps(m.row, box), `${at}: the row does not cover ${what}`);
        }
      } else {
        assert.ok(m.row.left >= m.side.right - 0.5, `${at}: beside the rail or sidebar, not over it`);
      }
      assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `${at} scrolled`);

      await scroll(app, 0);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-new-version-row]")`), `${at}: the row goes`);
      m = await app.evaluate(LOOK);
      assert.ok(m.card && m.card.top >= m.area.top, `${at}: the card again at the top`);

      // Never on Sell; and it goes under the phone's Menu.
      await scroll(app, "area.scrollHeight");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-new-version-row]")`), `${at}: the row again`);
      if (phone) {
        await app.openMenu();
        await sleep(300);
        assert.equal((await app.evaluate(LOOK)).onTop, false, `${at}: the Menu lies over the row`);
        await openWalk(app, "owner", size);
        await app.tab("Home");
        await waitFor(() => app.evaluate(MESSAGE), `the message again, ${at}`);
        await scroll(app, "area.scrollHeight");
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-new-version-row]")`), `${at}: the row once more`);
      }
      await app.tab("Sell");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-new-version-row]") && !document.querySelector("[data-new-version]")`), `${at}: neither on Sell`);
    }
    // The long Home of the two sizes the contract's picture is about does scroll the card away.
    for (const at of ["340x667", "1280x800"]) assert.ok(left.includes(at), `${at}: the card left the screen (${left.join(", ")})`);
  });
});
