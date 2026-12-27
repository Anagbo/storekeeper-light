import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.sell_items_first 4 and 6 in real Edge at 340, 768, 1024 and 1280: a salesperson with
// “Salespersons must add items” on sees the quiet tile and the disabled Next (Done on wide) with
// “Add an item to continue.”; no switch, nothing overflows, the tile is never wider than 480px, the
// reason is a helper line (13px, wide_v2, 23 Dec 2026) and the buttons are 48px targets.
const SEEDS = {
  rule: `const shopId = await openFreshShop();
  await createProduct({ name: "Sugar", pricePesewas: 800 });
  await db.shop.update(shopId, { requireItems: true });
  await becomeRole(shopId, "salesperson");`
};

const MEASURE = `(() => {
  const tile = document.querySelector("[data-owner-needs-items]");
  // The element that carries the id Next points to: on the phone 20 a span inside the Sell bar's line (above Next),
  // on wide a p.
  const why = [...document.querySelectorAll("main p[id], main span[id]")].find((p) => p.textContent.trim() === "Add an item to continue." && p.offsetParent);
  if (!tile || !why || !document.querySelector("[data-item-tile]")) return null;
  const go = document.getElementById(why.id) && document.querySelector('[data-look="main"][aria-describedby~="' + why.id + '"]');
  const box = (el) => el.getBoundingClientRect();
  const fits = (el) => box(el).left >= 0 && box(el).right <= innerWidth + 0.5;
  const sugar = document.querySelector("[data-item-tile]");
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    switchShown: !!document.querySelector('[role="radiogroup"]'),
    otherAmount: !!document.querySelector("[data-other-amount]"),
    tileWidth: box(tile).width, tileFits: fits(tile), tileSize: parseFloat(getComputedStyle(tile).fontSize),
    tileClipped: tile.scrollWidth > tile.clientWidth,
    whySize: parseFloat(getComputedStyle(why).fontSize), whyFits: fits(why),
    go: go && { text: go.textContent.trim(), disabled: go.disabled, height: box(go).height, fits: fits(go) },
    sugarHeight: sugar && box(sugar).height
  };
})()`;

test("salesperson must add items in Edge at 340, 768, 1024 and 1280: tile, disabled reason, no overflow, 48px", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [340, 768, 1024, 1280]) {
      const at = `${width}px`;
      await app.open("rule", width, 900);
      await app.toSell();
      const m = await waitFor(() => app.evaluate(MEASURE), `${at}: the tile and the reason`);
      assert.equal(m.switchShown, false, `${at}: no switch`);
      assert.equal(m.otherAmount, false, `${at}: no Other amount tile`);
      assert.ok(m.tileWidth <= 480.5 && m.tileFits, `${at}: tile fits (${m.tileWidth}px)`);
      assert.ok(m.tileSize >= 17, `${at}: tile text 17px+ (${m.tileSize})`);
      assert.equal(m.tileClipped, false, `${at}: tile text not clipped`);
      assert.ok(m.whySize === 13 && m.whyFits, `${at}: reason 13px and inside (${m.whySize})`);
      assert.ok(m.go, `${at}: the button the reason describes`);
      assert.match(m.go.text, width >= 768 ? /Done/ : /^Next/, `${at}: Next on the phone, Done on wide`);
      assert.equal(m.go.disabled, true, `${at}: disabled until an item is in the sale`);
      assert.ok(m.go.height >= 48 && m.go.fits, `${at}: button 48px and inside (${m.go.height})`);
      assert.ok(m.sugarHeight >= 48, `${at}: item tile 48px+ (${m.sugarHeight})`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
    }
  });
});
