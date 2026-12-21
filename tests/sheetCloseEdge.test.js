import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. The sheet Close (SheetHeader) has the look of the page Back: at 340 the Close of Collect, Menu and
// Your shops has the 1px soft hairline, the same border colour, fill, icon colour, radius and 48px square.
// SHOTS=<folder> keeps pictures of the Collect sheet and the Menu.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SEEDS = {
  shop: `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum shop");
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
  await setPreference("posSetupCompleted", true);
  await recordCreditSale({ name: "Ama", phone: "0244123456", amountPesewas: 1750, dueDate: new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 40 });`
};

const LOOK = (selector) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((b) => b.getClientRects().length > 0).at(-1);
  if (!el) return null;
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return { width: s.borderTopWidth, style: s.borderTopStyle, colour: s.borderTopColor, left: s.borderLeftWidth, fill: s.backgroundColor, icon: s.color, radius: s.borderTopLeftRadius, w: Math.round(r.width), h: Math.round(r.height) };
})()`;
const CLOSE = "[data-sheet-header] button";
const BACK = "button[aria-label='Back']";

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function look(app, selector, what) {
  await waitFor(() => app.evaluate(LOOK(selector)), what);
  await sleep(300);
  return app.evaluate(LOOK(selector));
}

test("at 340 the Close of Collect, Menu and Your shops looks like the page Back", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("shop", 340, 740);
    await app.menuRow("My money");
    await app.steps(["You owe suppliers"]);
    const back = await look(app, BACK, "a page Back");
    assert.equal(back.width, "1px", "the page Back has the hairline");

    const check = async (what, name) => {
      const close = await look(app, CLOSE, `${what}: its Close`);
      assert.deepEqual(close, back, `${what}: Close looks like the page Back`);
      if (name) await shot(app, name);
    };

    await app.open("shop", 340, 740);
    await app.tab("Owed");
    await waitFor(() => app.evaluate(`[...document.querySelectorAll("main button")].some((b) => b.getAttribute("aria-label") === "Collect from Ama")`), "the Owed list");
    await app.click("^Collect from Ama$");
    await check("Collect", "collect-340");

    await app.open("shop", 340, 740);
    await app.openMenu();
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-account-sheet]")`), "the Menu sheet");
    await check("Menu", "menu-340");

    await app.evaluate(`document.querySelector('button[data-account-row="shop"]').click(), true`);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-switcher]")`), "Your shops");
    await check("Your shops");
  });
});
