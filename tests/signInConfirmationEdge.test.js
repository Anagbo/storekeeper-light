import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 22 "Signed-in confirmation" in real Edge: a real sign-in on 74 lands on Home with the line over
// the top, above note 91; Home does not move when it goes, nothing scrolls sideways, and a sign-in that
// returns to Settings says so there, once.

// A server that signs in a salesperson of the open shop; the phone also holds a parked shop (note 91).
const server = (start) => `
  sessionStorage.clear();
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  const parked = await shops.createShop("");
  await shops.parkShop(parked.id, { items: 12, sales: 34 });
  const { getMeta, setShopIdentity } = await import("./src/db/meta.js");
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  const auth = await import("./src/sync/auth.js");
  auth.setAuthFetch(async (url) => {
    const login = url.endsWith("/auth/login");
    const reply = login ? { accessToken: "a", accessExpiresAt: Date.now() + 900000, refreshToken: "r", refreshExpiresAt: Date.now() + 9000000, userId: "u-1", name: "akosua owusu-agyemang boatemaa", role: "salesperson", capabilities: ["sell", "view_today"], limits: {}, planId: "pilot", shopIds: [shopId] } : { error: "unavailable" };
    return { ok: login, status: login ? 200 : 503, text: async () => JSON.stringify(reply) };
  });
  await auth.setApiUrl("http://localhost:8080");
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  ${start}
`;

const LINE = "Signed in as Akosua Owusu-Agyemang Boatemaa.";
const lineText = `document.querySelector("[data-signed-in-line]")?.textContent ?? null`;

async function signIn(app) {
  for (const [selector, text] of [["input[type=tel]", "0244123456"], ["input[inputmode=numeric]", "482913"]]) {
    await waitFor(() => app.evaluate(`(() => { const field = document.querySelector("main ${selector}"); if (!field) return false; field.focus(); return true; })()`), selector);
    await app.type(text);
  }
  await app.click("^Sign in$");
}

const measure = (app) => app.evaluate(`(() => {
  const box = (selector) => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null; };
  const line = document.querySelector("[data-signed-in-line] p");
  return {
    line: box("[data-signed-in-line] p"),
    size: line ? parseFloat(getComputedStyle(line).fontSize) : null,
    note: box("[data-local-records-note]"),
    money: box('[role="radiogroup"]'),
    sideways: document.documentElement.scrollWidth > innerWidth,
    width: innerWidth
  };
})()`);

test("74 to Sell at 340, 360, 393 and 1280: the line above note 91, no jump, no sideways scroll", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  const seeds = { signIn: server(`setStartRoute("SignIn");`) };
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[340, 700], [360, 740], [393, 800], [1280, 800]]) {
      await app.open("signIn", width, height);
      await signIn(app);
      await waitFor(async () => (await app.evaluate(lineText)) === LINE, `the line at ${width}px`);
      // A salesperson lands on Sell (layout_v2 point 2); note 91 is drawn there, above the Items/Amount switch.
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-local-records-note]") && !!document.querySelector('[role="radiogroup"]')`), `Sell at ${width}px`);
      const shown = await measure(app);
      assert.equal(shown.sideways, false, `${width}: no sideways scroll`);
      assert.ok(shown.size >= 17, `${width}: 17px or larger`);
      assert.ok(shown.line.left >= 0 && shown.line.right <= shown.width, `${width}: inside the screen`);
      // On a phone it lies over the top of the note until it goes; on wide it sits beside the title, higher.
      assert.ok(shown.line.top <= shown.note.top, `${width}: above note 91`);
      assert.ok(shown.note.bottom <= shown.money.top, `${width}: note 91 above the Items/Amount switch`);
      if (width >= 1024) {
        assert.ok(shown.line.right - shown.line.left <= 560.5, `${width}: not stretched`);
        assert.ok(shown.line.bottom <= shown.note.top, `${width}: clear of note 91`);
      }
      await waitFor(async () => (await app.evaluate(lineText)) === null, `the line gone at ${width}px`);
      const after = await measure(app);
      assert.deepEqual([after.note, after.money, after.sideways], [shown.note, shown.money, false], `${width}: Sell did not move`);
    }
  });
});

test("a sign-in that returns to Settings is announced there, and not again on a later Home",{ skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  // Sign in opened from Settings (its history below), as the Settings button does.
  const seeds = { settings: server(`setStartRoute("SettingsProfitTools");`) };
  await withEdgeApp({ seeds }, async (app) => {
    await app.open("settings", 1280, 800);
    await app.click("^Sign in");
    await signIn(app);
    await waitFor(() => app.evaluate(`!document.querySelector("main input[type=tel]") && /Signed in as/.test(document.body.innerText)`), "back on Settings");
    await waitFor(async () => (await app.evaluate(lineText)) === LINE, "the line on Settings");
    await waitFor(async () => (await app.evaluate(lineText)) === null, "the line gone");
    await app.click("^Home$");
    await waitFor(() => app.evaluate(`!!document.querySelector('[data-block="money-in"]')`), "Home");
    await sleep(500);
    assert.equal(await app.evaluate(lineText), null);
  });
});
