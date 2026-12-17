import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import {
  READ_ONLY_TILE_BG, SECONDARY_LINE, TINT_BG, TINT_TEXT, assertFocusRing, assertNoDarkBorderAtRest, assertSecondaryTint, assertSelectedLook,
  assertTintIsNotReadOnlyTile, looksOf, lookOf, readFocusRing
} from "./helpers/softLook.js";

// The soft look in the SHARED components (rules_global.visual_system, 17 Dec 2026), real Edge, computed style:
// secondary controls (Menu, Back, unselected chips and payment tiles) are white with a 1px #CBD5E1 hairline
// and #064E3B text (16b a; was the tint #EEF5F0) and no dark 2px border at rest; the one primary button is filled with no outline; a selected
// chip or tile keeps its 2px dark-green border and its tick; every one shows a focus ring; and the read-only
// "Paying today" panel on 19 (soft tile, white rows) is exactly as before.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 390];
const TO_19 = ["sell:amount", "^8$", "^0$", "^Split$", "^Edit Cash amount$", "type:30", "^Save$", "^Owe$", "^[AK]?Amoto", "^Next", "A little at a time"];

test("tint buttons, chips and tiles: tint, no dark outline at rest, focus ring; the primary has no outline; selected keeps its border and tick (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    assertTintIsNotReadOnlyTile();
    for (const width of WIDTHS) {
      const at = (what) => `${width}: ${what}`;
      // Home: the Menu button, next to the read-only hero.
      await app.open("base", width, 900);
      await waitFor(() => app.evaluate(lookOf("header button[aria-haspopup=dialog]")), "the Menu button");
      const menu = await app.evaluate(lookOf("header button[aria-haspopup=dialog]"));
      assertSecondaryTint(menu, at("Menu"));
      assert.ok(menu.height >= 48, at("Menu stays 48px"));
      assertFocusRing(await readFocusRing(app, "header button[aria-haspopup=dialog]"), at("Menu"));
      // Money spent is the shared PosSecondaryButton (the "other" look), on the Money tab root (Home's content
      // since the V2-1 shell opens on Sell).
      await app.toHome();
      await waitFor(() => app.evaluate(lookOf("[data-home-spent]")), "Money spent");
      const spent = await app.evaluate(lookOf("[data-home-spent]"));
      assertSecondaryTint(spent, at("Money spent (PosSecondaryButton)"));
      assert.ok(spent.height >= 52, at("Money spent stays 52px or more"));
      assertFocusRing(await readFocusRing(app, "[data-home-spent]"), at("Money spent"));
      const heroBg = await app.evaluate(`[...document.querySelectorAll("main *")].some((el) => el.offsetParent && getComputedStyle(el).backgroundColor === ${JSON.stringify(READ_ONLY_TILE_BG)})`);
      assert.equal(heroBg, true, at("the read-only soft tile is still #F1F5F9, not the tint"));

      await app.steps(["sell:amount", "^5$"]);

      // 55 Review and pay: payment tiles.
      await app.steps(["^Next · "]);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-payment-tile]").length > 1`), "the payment tiles");
      const tiles = await app.evaluate(looksOf("[data-payment-tile]:not([aria-pressed=true]):not([disabled])"));
      assert.ok(tiles.length >= 1, at("an unselected payment tile"));
      for (const tile of tiles) assertSecondaryTint(tile, at(`tile ${tile.text}`));
      // Back (the shared PosBackButton) in the bottom row.
      await waitFor(() => app.evaluate(lookOf("button[data-look=other][aria-label=Back]")), "Back");
      const back = await app.evaluate(lookOf("button[data-look=other][aria-label=Back]"));
      assertSecondaryTint(back, at("Back"));
      assert.ok(back.height >= 52, at("Back stays 52px or more"));
      assertFocusRing(await readFocusRing(app, "button[data-look=other][aria-label=Back]"), at("Back"));
      const main = await app.evaluate(lookOf("[data-look=main]"));
      // emerald-900 (#064E3B) is computed as oklch(0.378 0.077 168.94) by Tailwind.
      assert.match(main.bg, /^oklch\(0\.378 /, at("the main button keeps the dark-green fill"));
      assertNoDarkBorderAtRest(main, at("main button"));
      assert.ok(main.height >= 56, at("the main button stays 56px or more"));
      assertFocusRing(await readFocusRing(app, "[data-payment-tile]"), at("payment tile"));
      const selected = await app.evaluate(looksOf("[data-payment-tile][aria-pressed=true]"));
      assert.ok(selected.length >= 1, at("a payment tile is selected"));
      assertSelectedLook(selected[0], at("the selected payment tile"));
      assert.equal(await app.evaluate(`!!document.querySelector("[data-payment-tile][aria-pressed=true] [data-tile-tick]")`), true, at("the selected tile keeps its tick"));

      // 19: chips.
      await app.open("base", width, 900);
      await app.steps(TO_19);
      await waitFor(() => app.evaluate(`!![...document.querySelectorAll("[data-chip]")].length`), "the chips on 19");
      const chips = await app.evaluate(looksOf("[data-chip]"));
      const every2 = chips.find((chip) => /^Every 2/.test(chip.text));
      assertSecondaryTint(every2, at("an unselected chip"));
      const week = await app.evaluate(looksOf("[data-chip][data-selected=true]"));
      assert.ok(week.length >= 1, at("a chip is selected"));
      assertSelectedLook(week[0], at("the selected chip"));
      assert.equal(await app.evaluate(`!!document.querySelector("[data-chip=choice][data-selected=true] [data-chip-tick]")`), true, at("the selected chip keeps its tick"));
      const today = chips.find((chip) => chip.text === "Today");
      // 16b a: the unselected chip is now white too, so the disabled chip differs by its muted text and 2px frame.
      assert.notEqual(today.color, TINT_TEXT, at("a disabled chip is not the secondary look (muted text)"));
      assert.equal(today.color, "rgb(148, 163, 184)", at("the disabled chip keeps its #94A3B8 label"));
      assert.equal(today.top.width, 2, at("the disabled chip keeps its 2px frame"));
      assert.equal(today.top.color, "rgb(203, 213, 225)", at("the disabled chip keeps its disabled look"));
    }
  });
});

test("19 A little at a time: the Paying today panel and its white rows look exactly as before (340, 390px)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("base", width, 900);
      await app.steps(TO_19);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-paying-today]")`), "the Paying today panel");
      await sleep(200);
      const panel = await app.evaluate(lookOf("[data-paying-today]"));
      assert.equal(panel.bg, READ_ONLY_TILE_BG, `${width}: the panel keeps the read-only soft tile fill`);
      assert.equal(panel.radius, "20px", `${width}: the panel keeps its 20px radius`);
      assert.deepEqual(panel.padding, ["12px", "12px", "12px", "12px"], `${width}: the panel keeps its padding`);
      // 16b b (17 Dec 2026): on the grey page the soft tile gains the 1px #E2E8F0 hairline; nothing else changes.
      assert.equal(panel.top.width, 1, `${width}: the 1px hairline on the panel`);
      assert.equal(panel.top.color, "rgb(226, 232, 240)", `${width}: the #E2E8F0 hairline`);
      // The Cash row (the first row of the rows column) and the Still owed row.
      for (const selector of ["[data-paying-today] > div.flex-col > div", "[data-paying-today] [data-still-owed]"]) {
        const row = await app.evaluate(lookOf(selector));
        assert.ok(row, `${width}: ${selector} is on the page`);
        assert.equal(row.bg, "rgb(255, 255, 255)", `${width}: ${selector} keeps its white background`);
        assert.equal(row.radius, "12px", `${width}: ${selector} keeps its radius`);
        assert.deepEqual(row.padding, ["8px", "12px", "8px", "12px"], `${width}: ${selector} keeps its padding`);
        assert.equal(row.top.width, 0, `${width}: ${selector} has no border`);
      }
      // Nothing inside the read-only panel has the secondary (tappable) look: white with the 1px #CBD5E1 line.
      const tinted = await app.evaluate(`[...document.querySelectorAll("[data-paying-today], [data-paying-today] *")].filter((el) => { const cs = getComputedStyle(el); return cs.backgroundColor === ${JSON.stringify(TINT_BG)} && cs.borderTopWidth === "1px" && cs.borderTopColor === ${JSON.stringify(SECONDARY_LINE)}; }).length`);
      assert.equal(tinted, 0, `${width}: nothing inside the read-only panel has the secondary look`);
    }
  });
});
