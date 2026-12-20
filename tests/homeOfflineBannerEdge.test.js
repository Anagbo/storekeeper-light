import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.home_layout point 8: the Can’t reach the server strip never covers Home while the page scrolls. The
// server is "stopped" by pointing the app at a closed port (as serverUnreachable.test.js); the browser stays online.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const SEED = `
  const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner" }, { replace: true });
  for (let index = 0; index < 4; index += 1) await recordCashSale({ amountPesewas: 2500 + index * 100, cashReceivedPesewas: 2500 + index * 100 });
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 6000, now: Date.now() - 3 * 86400000 });
  await auth.setApiUrl("http://127.0.0.1:1");`;

// Every part of Home that can be seen (inside the scrolling page area) and lies under the strip, or under the full
// status line a tap on the strip opens.
const COVERED = `(() => {
  const strip = document.querySelector('[data-sync-strip="unreachable"]');
  if (!strip) return null;
  const message = document.querySelector("[data-sync-message]");
  const s = { top: strip.getBoundingClientRect().top, bottom: Math.max(strip.getBoundingClientRect().bottom, message ? message.getBoundingClientRect().bottom : 0) };
  const area = document.querySelector("[data-page-area]").getBoundingClientRect();
  return [...document.querySelectorAll("main button, main a[href], main [data-block], main [data-owed-card]")].filter((el) => {
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, area.top);
    const bottom = Math.min(r.bottom, area.bottom);
    return bottom > top && top < s.bottom - 0.5 && bottom > s.top + 0.5;
  }).map((el) => (el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim().slice(0, 40));
})()`;

test("Home at 340px with the server stopped: the strip pushes the page down and covers nothing while it scrolls", { skip, timeout: 300_000 }, async (t) => {
  // The app's real start (App.jsx): it loads the session, so the sync runs and gets no answer.
  await withEdgeApp({ seeds: { down: SEED }, startUp: true }, async (app) => {
    await app.open("down", 340, 640);
    // The app opens on Sell (layout_v2 point 2).
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar]")`), "the bottom bar", 60_000).catch(async (error) => {
      throw new Error(`${error.message}: ${await app.evaluate(`document.body.innerText.slice(0, 300)`)}`);
    });
    await app.toHome();
    await waitFor(() => app.evaluate(`!!document.querySelector('[data-sync-strip="unreachable"]') && !!document.querySelector("main [data-owed-card]")`), "the strip and Home", 60_000).catch(async (error) => {
      const seen = await app.evaluate(`[document.querySelector("[data-sync-strip]")?.getAttribute("data-sync-strip") ?? "no strip", document.querySelector("[data-sync-shape], [data-sync-dot]")?.outerHTML.slice(0, 80) ?? "no shape", document.querySelector("main")?.innerText.slice(0, 300)].join(" | ")`);
      throw new Error(`${error.message}: ${seen}`);
    });
    const box = await app.evaluate(`(() => {
      const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
      const area = document.querySelector("[data-page-area]");
      return { header: r("[data-pos-header]"), strip: r('[data-sync-strip="unreachable"]'), area: r("[data-page-area]"), scrolls: area.scrollHeight > area.clientHeight };
    })()`);
    t.diagnostic(`340px: header ${box.header.top}-${box.header.bottom}, strip ${box.strip.top}-${box.strip.bottom}, page area ${box.area.top}-${box.area.bottom}, Home scrolls: ${box.scrolls}`);
    assert.ok(box.scrolls, "Home is longer than the screen, so it scrolls");
    assert.ok(box.area.top >= box.strip.bottom, "the page starts under the strip");
    for (const step of [0, 40, 80, 120, 200, 400, 10_000]) {
      await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = ${step}, true)`);
      await sleep(100);
      assert.deepEqual(await app.evaluate(COVERED), [], `scrolled ${step}px: nothing under the strip`);
    }
    // A tap on the strip opens the full status line (as the dot does); it too covers nothing.
    await app.evaluate(`(document.querySelector('[data-sync-strip="unreachable"]').click(), true)`);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sync-message]")`), "the full status line");
    const opened = await app.evaluate(`(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return { message: Math.round(r("[data-sync-message]").top) + "-" + Math.round(r("[data-sync-message]").bottom), area: Math.round(r("[data-page-area]").top), header: Math.round(r("[data-pos-header]").height) }; })()`);
    t.diagnostic(`340px: full status line ${opened.message}, page area from ${opened.area}`);
    assert.equal(opened.header, 56, "the header keeps its 56px");
    for (const step of [0, 40, 80, 120, 200, 400, 10_000]) {
      await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = ${step}, true)`);
      await sleep(100);
      assert.deepEqual(await app.evaluate(COVERED), [], `status line open, scrolled ${step}px: nothing under it`);
    }
  });
});
