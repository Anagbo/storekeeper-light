import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { press } from "./helpers/realTap.js";
import { stockShop } from "./helpers/uploadStock.js";

// SLOW tier, real Edge. The sync strip under the header (Waiting to sync, Offline) takes taps over 48px, but none below
// itself: the rows that stay under it on Sell and Items are pressed on their very top edge. The room it needs is above
// it, in the header, and the account button there keeps all of its own.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SEEDS = {
  waiting: `${stockShop({ more: 40 })}
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`,
  offline: stockShop({ more: 40 })
};

// The controls of the fixed rows whose top edge (1px and 4px in) is not theirs; how much of the strip's own column takes
// its tap, at the left and in the middle; and the points of the account button that are not its own.
const LOOK = `(() => {
  const strip = document.querySelector("[data-sync-strip]"), box = strip.getBoundingClientRect();
  const area = document.querySelector("[data-page-area]").getBoundingClientRect();
  const owns = (el, x, y) => el.contains(document.elementFromPoint(x, y));
  const controls = [...document.querySelectorAll("[data-sell-stuck] button, [data-sell-stuck] label, [data-sell-stuck] [role=radio]")]
    .filter((el) => el.getClientRects().length && el.getBoundingClientRect().top >= area.top - 0.5);
  const taken = controls.flatMap((el) => { const r = el.getBoundingClientRect(); return [1, 4].filter((in_) => !owns(el, r.left + r.width / 2, r.top + in_)).map((in_) => (el.getAttribute("aria-label") || el.textContent).trim() + " +" + in_); });
  const tall = (x) => { let from = null, to = null; for (let y = 0; y < box.bottom + 40; y += 0.5) if (owns(strip, x, y)) { from ??= y; to = y + 0.5; } return { height: to - from, below: to - box.bottom }; };
  const account = document.querySelector("[data-account-button]"), a = account.getBoundingClientRect(), notOwn = [];
  for (let y = a.top + 1; y < a.bottom; y += 2) if (!owns(account, a.left + a.width / 2, y)) notOwn.push(y);
  return { controls: controls.length, taken, left: tall(20), middle: tall(innerWidth / 2), notOwn, high: box.height, strip: { x: innerWidth / 2, y: box.top - 12 } };
})()`;

for (const [width, height] of [[340, 667], [412, 915]]) {
  test(`${width}x${height}: the strip takes no tap of the rows under it`, { skip, timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      for (const kind of ["waiting", "offline"]) for (const page of ["Sell", "Items"]) {
        const where = `${width}x${height}, ${kind}, ${page}`;
        await app.open(kind, width, height);
        if (kind === "offline") await app.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
        await waitFor(() => app.evaluate(`!!document.querySelector('[data-sync-strip="${kind}"]')`), `${where}: the strip`, 30_000);
        await app.tab(page);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-sell-stuck] label")`), where);
        await app.evaluate(`(() => { const more = document.querySelector("[data-show-more], [data-sell-tiles-toggle]"); more?.click(); return true; })()`);
        await sleep(150);
        for (const scrollTop of [0, 300]) {
          await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = ${scrollTop}, true)`);
          await sleep(100);
          const look = await app.evaluate(LOOK);
          const at = `${where}, scrolled ${scrollTop}`;
          assert.ok(look.controls > 0, `${at}: control: rows in view`);
          assert.deepEqual(look.taken, [], `${at}: the top edge of these is the strip’s`);
          assert.equal(look.high, 28, `${at}: it looks as before`);
          for (const side of [look.left, look.middle]) {
            assert.ok(side.height >= 48, `${at}: ${side.height}px take its tap`);
            assert.ok(side.below <= 0.5, `${at}: ${side.below}px below it`);
          }
          assert.deepEqual(look.notOwn, [], `${at}: the account button keeps its own`);
        }
        // A real tap over the strip, in the header, opens the full status; one on the top edge of a row presses the row.
        await press(app, (await app.evaluate(LOOK)).strip);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-sync-message]")`), `${where}: the full status`);
        await press(app, (await app.evaluate(LOOK)).strip);
        await waitFor(() => app.evaluate(`!document.querySelector("[data-sync-message]")`), `${where}: closed again`);
        await press(app, await app.evaluate(`(() => { const r = document.querySelector("[data-find-row] label, [data-sell-stuck] label").getBoundingClientRect(); return { x: r.left + 80, y: r.top + 3 }; })()`));
        await waitFor(() => app.evaluate(`document.activeElement?.matches("main input")`), `${where}: Find item takes the tap on its top edge`);
        await app.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      }
    });
  });
}
