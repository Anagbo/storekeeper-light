import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 90 and 85 in real Edge at 360 (phone: a bottom sheet) and 1280 (sidebar: the shared dialog).
// The records question: title, count line, note, two answers 48px or taller, no Close; Escape and the
// phone back leave it open. Your shops for a signed-in owner: the parked shop's row with the grey tag.

const seeds = {
  question: `
    const shopId = await openFreshShop();
    await recordCashSale({ amountPesewas: 700 });
    const { askLocalRecordsQuestion } = await import("./src/sync/localRecordsQuestion.js");
    askLocalRecordsQuestion({ localId: shopId, target: "server-shop", next: null, maxShops: null, shopCount: 1, counts: { items: 2, customers: 0, debts: 0, sales: 1, hasRecords: true } });
  `,
  parkedOwner: `
    const shopId = await openFreshShop();
    const shops = await import("./src/db/shops.js");
    await shops.saveShopName("Kejetia shop");
    const parked = await shops.createShop("");
    await shops.parkShop(parked.id);
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.settings.put({ key: "syncApiUrl", value: "http://stub.invalid" });
    await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    window.fetch = async (url) => String(url).includes("/auth/refresh")
      ? json(200, { accessToken: "a-1", refreshToken: "r-2", accessExpiresAt: Date.now() + 9e5, refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], name: "Ama", needsRecoveryCode: false, shops: [] })
      : json(404, { error: "not_found" });
    await (await import("./src/sync/auth.js")).loadAuth();
  `
};

const phone = (width) => width < 768;

test("90 and 85 at 360 and 1280: the records question and the parked shop's row", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("question", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-local-records-question]")`), `the question at ${width}px`);
      const look = await app.evaluate(`(() => {
        const box = document.querySelector("[data-local-records-question]");
        const buttons = [...box.querySelectorAll("button")];
        return {
          sheet: !!document.querySelector("[data-local-records-sheet]"),
          dialog: !!box.closest("[data-wide-dialog]"),
          text: box.textContent,
          labels: buttons.map((button) => button.textContent),
          heights: buttons.map((button) => button.getBoundingClientRect().height),
          smallest: Math.min(...[...box.querySelectorAll("h2, p, button")].map((el) => parseFloat(getComputedStyle(el).fontSize)))
        };
      })()`);
      assert.equal(look.sheet, phone(width), `a bottom sheet on the phone only (${width}px)`);
      assert.equal(look.dialog, !phone(width), `the shared dialog on wide (${width}px)`);
      assert.match(look.text, /This phone has records from before/);
      assert.match(look.text, /2 items and 1 sale are on this phone and are not in your shop yet\./);
      assert.deepEqual(look.labels, ["Keep as another shop", "Leave on this phone only"], "no Close");
      assert.ok(look.heights.every((h) => h >= 48), `answers 48px or taller at ${width}px`);
      assert.ok(look.smallest >= 17, `text 17px or larger at ${width}px (${look.smallest})`);
      await app.evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })), history.back(), true`);
      await sleep(400);
      assert.ok(await app.evaluate(`!!document.querySelector("[data-local-records-question]")`), `Escape and Back leave the question open at ${width}px`);

      await app.open("parkedOwner", width, height);
      // layout_v2 point 4: on the phone the person-and-shop row of the account sheet opens Your shops.
      const block = phone(width) ? 'button[data-account-row="shop"]' : "[data-side-shop-block]";
      if (phone(width)) {
        await app.openMenu();
        await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(block)})`), "the account sheet's shop row");
      }
      await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(block)})`), `the shop block opens Your shops at ${width}px`);
      await app.evaluate(`document.querySelector(${JSON.stringify(block)}).click(), true`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-switcher]")`), "Your shops");
      const rows = await app.evaluate(`[...document.querySelectorAll("[data-shop-row]")].map((row) => ({ text: row.textContent, tag: row.querySelector("[data-parked-tag]") ? parseFloat(getComputedStyle(row.querySelector("[data-parked-tag] span")).fontSize) : 0, height: row.getBoundingClientRect().height }))`);
      assert.equal(rows.length, 2, `the open shop and the parked one at ${width}px`);
      const parkedRow = rows.find((row) => row.tag);
      assert.match(parkedRow.text, /Shop on this phone/);
      assert.match(parkedRow.text, /On this phone only/);
      assert.ok(parkedRow.tag >= 15, "the tag is 15px or larger");
      assert.equal(rows.filter((row) => row.tag).length, 1, "no tag on any other shop");
      assert.ok(rows.every((row) => row.height >= 48));
    }
  });
});
