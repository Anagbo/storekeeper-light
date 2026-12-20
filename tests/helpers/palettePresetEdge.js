import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PALETTES } from "../../src/theme/palettes.js";
import { browser, sleep, waitFor, withEdgeApp } from "./edgeApp.js";
import { checkControls, ENV } from "./lookChecks.js";
import { CLOCK, HEIGHT, picture, SCREENS, SEEDS, WIDTH } from "./paletteScreens.js";

// Palette run 4 item 4: a preset in the real app at 340px, picked with the development switch as the owner does.
// The presets are split over two test files, so that the two run side by side.
//   PALETTE_PRESET_PICTURES=<folder>   also keeps a picture of every screen there: <preset>-<screen>.png
const KEEP = process.env.PALETTE_PRESET_PICTURES;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

// As main.jsx starts the app in development.
const START = `
  const { applyPalette } = await import("./src/theme/applyPalette.js");
  const { devPalette } = await import("./src/theme/devPalette.js");
  applyPalette(devPalette());`;

const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

// The selected slot of the bottom bar and the main buttons that can be pressed, with their drawn colours.
const LOOK = `(() => {
  const style = (el) => el && getComputedStyle(el);
  const tab = document.querySelector('[data-tab-bar] [aria-current="page"]');
  const circle = tab?.querySelector("[data-sell-circle]");
  return {
    tab: tab && {
      route: tab.getAttribute("data-tab"), bar: style(tab).borderTopColor, fill: style(tab).backgroundColor, word: style(tab.querySelector("span:last-child")).color,
      circle: circle && style(circle).backgroundColor, ring: circle && style(circle).boxShadow
    },
    main: [...document.querySelectorAll("button.bg-primary, button.bg-primary-alt, button .bg-primary")]
      .filter((el) => el.getClientRects().length && !el.closest("button").disabled)
      .map((el) => ({ text: el.textContent.trim(), fill: style(el).backgroundColor, words: style(el).color }))
  };
})()`;

// Opens the app with an address the app.open helper does not write (?palette=…).
async function openWith(app, search) {
  await app.evaluate("window.__seeded = false, true");
  await app.send("Page.navigate", { url: `${await app.evaluate("location.origin")}/?case=shop${search}` });
  await waitFor(() => app.evaluate("window.__seeded === true && !!document.querySelector('main')").catch(() => false), `the app with ${search}`, 60_000);
}

export function checkPresets(keys) {
  for (const key of keys) {
    test(`${key} at 340px: nothing overflows, the selected tab and the main button have its colours`, { skip, timeout: 300_000 }, async (context) => {
      if (KEEP) mkdirSync(KEEP, { recursive: true });
      const { primary, onPrimary, light, accent } = PALETTES[key];
      const button = rgb(primary.primary);
      await withEdgeApp({ seeds: SEEDS, env: { ...ENV, DEV: true }, eachLoad: START }, async (app) => {
        await app.send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK });
        await app.open("shop", WIDTH, HEIGHT);
        await openWith(app, `&palette=${key}`);
        for (const [name, reach] of SCREENS) {
          const what = `${key} ${name}`;
          // Without ?palette: the phone remembers it.
          await app.open("shop", WIDTH, HEIGHT);
          await reach(app);
          // An item in the sale, so that Next can be pressed and the count badge shows.
          if (name === "Sell") {
            await app.click("Rice");
            await app.click("^Add 1$");
            await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "Sell again");
          }
          await sleep(400);
          const data = await picture(app, what);
          if (KEEP) writeFileSync(join(KEEP, `${key}-${name}.png`), Buffer.from(data, "base64"));

          checkControls(await app.measure(), what, { looks: ["main", "other"], minHeight: 48 });
          const { tab, main } = await app.evaluate(LOOK);
          context.diagnostic(`${what}: tab ${tab?.route ?? "none"}, main ${main.map(({ text }) => text || "(icon)").join(" | ") || "none"}`);
          for (const { text, fill, words } of main) assert.deepEqual([fill, words], [button, rgb(onPrimary["on-primary"])], `${what}: ${text}`);
          if (name === "Sell") {
            assert.deepEqual([tab.circle, tab.word], [rgb(primary["primary-ink"]), rgb(accent["accent-label"])], `${what}: the Sell slot`);
            assert.ok(tab.ring.startsWith(rgb(light.light)), `${what}: the ring ${tab.ring}`);
          } else if (tab) {
            assert.deepEqual([tab.bar, tab.fill, tab.word], [accent.accent, light["light-tab"], accent["accent-word"]].map(rgb), `${what}: the selected tab`);
          }
          if (["Sell", "Items", "Owed", "Money"].includes(name)) assert.ok(tab, `${what}: a selected tab`);
          if (["Sell", "Owed"].includes(name)) assert.ok(main.length > 0, `${what}: a main button that can be pressed`);
        }
        await openWith(app, "&palette=default");
        assert.equal(await app.evaluate("document.documentElement.getAttribute('style') || ''"), "", `${key}: default clears it`);
        await app.open("shop", WIDTH, HEIGHT);
        assert.equal(await app.evaluate("document.documentElement.getAttribute('style') || ''"), "", `${key}: and it stays cleared`);
      });
    });
  }
}
