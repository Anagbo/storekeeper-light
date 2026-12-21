import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.screen_hierarchy, roll-out batch 9, in real Edge at 340, 800 and 1280: the shared SheetHeader on the
// Menu sheet (phone), Your shops (sheet on the phone, dialog on wide) and the Review and pay sheet (phone only).
// Title left (h2, 20px), a 48px Close at the right with an accessible name and no word, nothing overflows.
const skip = !browser && "no browser";

const SEEDS = {
  ownerTwo: `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum shop");
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
  await setPreference("posSetupCompleted", true);`
};

const SHEET_HEADER = `(() => {
  // The topmost one: Your shops opens over the Menu sheet.
  const bar = [...document.querySelectorAll("[data-sheet-header]")].filter((el) => el.getClientRects().length > 0).at(-1);
  if (!bar) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  const title = bar.querySelector("h2");
  const close = bar.querySelector("button");
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const style = getComputedStyle(title);
  return {
    words: title.textContent.trim(), size: parseFloat(style.fontSize), bar: box(bar), close: box(close), closeName: close.getAttribute("aria-label"),
    closeWords: close.textContent.trim(), textLeft: Math.min(...rects.map((r) => r.left)), textRight: Math.max(...rects.map((r) => r.right)),
    cut: title.scrollWidth > title.clientWidth + 1, overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

function checkSheetHeader(state, at, words, closeName = "Close") {
  assert.ok(state, `${at}: the shared SheetHeader`);
  assert.equal(state.words, words, `${at}: the same words`);
  assert.equal(state.size, 20, `${at}: the title is 20px`);
  assert.equal(state.closeName, closeName, `${at}: Close has its accessible name`);
  assert.equal(state.closeWords, "", `${at}: Close shows no word`);
  assert.ok(Math.abs(state.close.width - 48) <= 0.5 && Math.abs(state.close.height - 48) <= 0.5, `${at}: Close is a 48px box (${state.close.width} x ${state.close.height})`);
  assert.ok(state.bar.right - state.close.right <= 16.5 && state.close.right <= state.bar.right + 0.5, `${at}: Close at the right (${state.bar.right - state.close.right}px from the edge)`);
  assert.ok(state.textLeft - state.bar.left <= 16.5, `${at}: the title starts at the left (${state.textLeft - state.bar.left}px in)`);
  assert.ok(state.textRight <= state.close.left + 0.5, `${at}: the title stays left of Close`);
  assert.equal(state.cut, false, `${at}: the title is not cut off`);
  assert.equal(state.overflow, false, `${at}: nothing overflows`);
}

const phone = (width) => width < 768;
const has = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);

test("batch 9 at 340, 800 and 1280: the Menu sheet, Your shops and Review and pay use the shared SheetHeader", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      await app.open("ownerTwo", width, height);
      if (phone(width)) {
        await app.openMenu();
        await waitFor(() => has(app, "[data-account-sheet]"), "the Menu sheet");
        await sleep(300);
        checkSheetHeader(await app.evaluate(SHEET_HEADER), `menu ${width}`, "Menu", "Close menu");
        await app.evaluate(`document.querySelector('button[data-account-row="shop"]').click(), true`);
      } else {
        await waitFor(() => has(app, "[data-side-shop-block]"), "the shop block");
        await app.evaluate(`document.querySelector("[data-side-shop-block]").click(), true`);
      }
      await waitFor(() => has(app, "[data-shop-switcher]"), "Your shops");
      await sleep(300);
      checkSheetHeader(await app.evaluate(SHEET_HEADER), `shops ${width}`, "Your shops");
      await app.click("^Close$");
      await waitFor(async () => !(await has(app, "[data-shop-switcher]")), "Your shops closed");
      if (phone(width)) {
        await app.open("ownerTwo", width, height);
        await app.steps(["sell:amount", "^5$", "^Next · "]);
        await waitFor(() => has(app, "[data-charge-sheet]"), "Review and pay");
        await sleep(300);
        checkSheetHeader(await app.evaluate(SHEET_HEADER), `review ${width}`, "Review and charge");
      }
    }
  });
});
