import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.owner_lock in a real browser, through the app's own start (App.jsx) and its own screens, at 340px and
// wide: Lock (the PIN set the first time), still locked after a reload, Back never returns to an owner screen,
// Unlock, and the owner screens open again. Also measured: the two sheets and the rows fit, and their targets.
const PIN = "4821";
const WAIT_MS = 10_000;
const seeds = {
  owner: `
    const shopId = await openFreshShop();
    await createProduct({ name: "Rice", pricePesewas: 500 });
    await recordCashSale({ amountPesewas: 700 });
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    const { loadAuth } = await import("./src/sync/auth.js");
    await loadAuth();
  `
};

const TEXT = `document.querySelector("main")?.innerText ?? ""`;
const SHEET = `document.querySelector('[role="dialog"][aria-labelledby="owner-lock-title"]')`;
const MENU_ROWS = `[...document.querySelectorAll("[data-account-sheet] [data-account-row], [data-side-nav] [data-side-row], [data-side-nav] [data-side-lock]")].map((row) => row.getAttribute("data-account-row") ?? row.getAttribute("data-side-row") ?? row.getAttribute("data-side-lock"))`;
// The sheet's box, what is wider than its place, and every button that is under 48px.
const FIT = `(() => {
  const sheet = ${SHEET};
  const box = sheet.getBoundingClientRect();
  return {
    inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight + 0.5,
    page: document.documentElement.scrollWidth <= innerWidth,
    wider: [...sheet.querySelectorAll("*")].filter((el) => el.tagName !== "INPUT" && el.getClientRects().length && el.getBoundingClientRect().right > box.right + 0.5).length,
    small: [...sheet.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().height < 47.5).map((el) => el.textContent),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): the shared text-helper class.
    sizes: [...new Set([...sheet.querySelectorAll("h2, p:not(.text-helper), label, button")].map((el) => getComputedStyle(el).fontSize))].filter((size) => parseFloat(size) < 15 || size === "16px")
  };
})()`;
const GOOD = { inside: true, page: true, wider: 0, small: [], sizes: [] };

test("Lock, reload, Back, Unlock at 340px and wide", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const [width, height] of [[340, 640], [1280, 800]]) {
      const wide = width > 400;
      const at = `${width}px`;
      const is = (expression, when) => waitFor(() => app.evaluate(expression).catch(() => false), `${at}: ${when}`, WAIT_MS);
      const shows = (pattern, when) => waitFor(async () => pattern.test(await app.evaluate(TEXT)), `${at}, ${when}: ${pattern}`, WAIT_MS);
      const onSell = (when) => is(`!!document.querySelector('[role="radio"][aria-label="Sell by amount"]')`, `${when}: Sell`);
      const tapRow = async (row) => {
        if (!wide) await app.openMenu();
        await is(`(() => { const row = document.querySelector('[data-account-row="${row}"], [data-side-lock="${row}"]'); if (!row) return false; row.click(); return true; })()`, `the ${row} row`);
      };
      const field = (id) => is(`(() => { const input = document.getElementById("${id}"); if (!input || input.disabled) return false; input.focus(); return document.activeElement === input; })()`, id);
      const back = async () => {
        await app.evaluate("history.back(), true");
        await app.evaluate("new Promise((resolve) => setTimeout(() => resolve(true), 300))");
      };

      await app.open("owner", width, height);
      await onSell("the start");
      await app.tab("Money");
      await shows(/My money/, "My money");

      // Lock: the PIN is set the first time.
      await tapRow("lock");
      await is(`${SHEET}?.innerText.includes("Set your lock PIN")`, "the Set sheet");
      await is("document.activeElement?.id === 'owner-lock-pin'", "the first PIN field has the focus");
      assert.deepEqual(await app.evaluate(FIT), GOOD, `${at}: the Set sheet`);
      await app.type(PIN);
      await is("document.activeElement?.id === 'owner-lock-pin-again'", "the second PIN field has the focus");
      await app.type(PIN);
      await app.click("^Save and lock$");
      await is(`!${SHEET}`, "the sheet goes");
      await onSell("locked");
      const closed = async (when) => {
        assert.doesNotMatch(await app.evaluate(TEXT), /My money|Money left/, `${at}, ${when}`);
        assert.equal(await app.evaluate(`!!document.querySelector('[data-tab="MyMoney"], [data-side-row="MyMoney"]')`), false, `${at}, ${when}: no Money`);
      };
      await closed("locked");

      // The page loaded again: still locked.
      await app.reload();
      await onSell("after a reload");
      await closed("after a reload");
      if (!wide) await app.openMenu();
      await is(`${MENU_ROWS}.includes("unlock")`, "the Unlock row");
      const rows = await app.evaluate(MENU_ROWS);
      assert.deepEqual(["lock", "sign-out", "MoreDetails", "MyMoney"].filter((row) => rows.includes(row)), [], `${at}: ${rows}`);
      assert.equal(await app.evaluate(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && /^Sign out$/.test(b.textContent.trim()))`), false, `${at}: no Sign out`);
      if (!wide) await back();

      // Back from a screen of the locked phone: Sell, never an owner screen. (At the root Back leaves the app.)
      if (wide) await is(`(() => { const row = document.querySelector('[data-side-row="SettingsProfitTools"]'); row?.click(); return !!row; })()`, "Settings");
      else await app.menuRow("Settings");
      await shows(/Signed in as Ama/, "Settings");
      assert.doesNotMatch(await app.evaluate(TEXT), /Sign out|New recovery code|024/);
      await back();
      await onSell("Back from Settings");
      await closed("Back");

      // Unlock.
      await tapRow("unlock");
      await is(`${SHEET}?.innerText.includes("Enter your lock PIN")`, "the Unlock sheet");
      await is("document.activeElement?.id === 'owner-lock-pin'", "the PIN field has the focus");
      assert.deepEqual(await app.evaluate(FIT), GOOD, `${at}: the Unlock sheet`);
      await app.type("1111");
      await is(`${SHEET}?.innerText.includes("That PIN is not right. Try again.")`, "a wrong PIN");
      await field("owner-lock-pin");
      await app.type(PIN);
      await is(`!${SHEET}`, "unlocked");
      await app.tab("Money");
      await shows(/My money/, "My money again");

      // The same owner locks again (no PIN asked), from My money: Back does not return there.
      if (!wide) await app.openMenu();
      if (!wide) await is(`(() => { const row = document.querySelector('[data-account-row="lock"]'); return !!row && row.getBoundingClientRect().height >= 56 && document.documentElement.scrollWidth <= innerWidth; })()`, "the Lock row fits");
      await is(`(() => { const row = document.querySelector('[data-account-row="lock"], [data-side-lock="lock"]'); if (!row) return false; row.click(); return true; })()`, "Lock");
      await onSell("locked again");
      await closed("locked again");
      await app.tab("Home");
      await shows(/Total owed|Money in/, "Home");
      await back();
      await onSell("Back from Home");
      await closed("Back from Home");
    }
  });
});
