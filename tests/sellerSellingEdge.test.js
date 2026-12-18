import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// The shared phone, selling side, in real Edge at 360 and 1280: Done on 15 opens 87 (a sheet on phone,
// a dialog on wide), a person without a PIN is greyed, 88 USE says a wrong PIN, the owner's PIN asks
// CHANGE, the sale goes on and 15 shows "Selling as". At 1280 WebCrypto is taken away, so the PIN is
// checked and hashed by the plain JavaScript path (as on http://192.168.x.x). No sideways scroll,
// nothing cut off, targets 48px or taller, no PIN kept.
const seller = (plain) => `
  ${plain ? `Object.defineProperty(globalThis.crypto, "subtle", { configurable: true, get: () => undefined });` : ""}
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "sp-1", role: "salesperson", shopIds: [shopId], phone: "+233244123456", name: "Shop phone" });
  await rememberShopAccounts([shopId], { userId: "sp-1", role: "salesperson" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "sp-1", role: "salesperson", shopIds: [shopId] });
    if (init.method === "POST" && path === "/v1/device/sellers/c3/pin") return json(200, { userId: "c3", pinVersion: 2 });
    return json(404, { error: "not_found" });
  });
  const { writeStoredSellers } = await import("./src/sync/sellerList.js");
  await writeStoredSellers(db, { shared: true, sellers: [
    { userId: "c3", name: "Kofi Boateng", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 },
    { userId: "c4", name: "Ama Owusu", pinSet: false, salt: null, hash: null, pinVersion: 0, iterations: 20000 }
  ] });
`;
// The same phone after the owner removed everyone from the list: the switch is still on.
const emptyList = `${seller(false)}
  await writeStoredSellers(db, { shared: true, sellers: [] });
`;
const SEEDS = { seller: seller(false), sellerPlain: seller(true), emptyList };

const text = (app) => app.evaluate("document.body.innerText");
const shows = (app, re, what) => waitFor(async () => re.test(await text(app)), what);

async function fits(app, where) {
  const measured = await app.measure();
  assert.ok(measured.scrollWidth <= measured.innerWidth, `${where}: no sideways scroll`);
  assert.deepEqual(measured.controls.filter((control) => control.overflow).map((control) => control.text || control.label), [], `${where}: nothing cut off`);
  const small = await app.evaluate(`[...document.querySelectorAll("[role=dialog] button, [data-wide-dialog] button, [data-selling-as] button")].filter((el) => el.offsetParent && el.getBoundingClientRect().height < 47.5).map((el) => el.textContent.trim() || el.getAttribute("aria-label"))`);
  assert.deepEqual(small, [], `${where}: 48px targets`);
}

async function fillPin(app, form, index, value) {
  await waitFor(() => app.evaluate(`(() => { const el = document.querySelectorAll("${form} [data-pin-field] input")[${index}]; if (!el || el.disabled) return false; el.focus(); return true; })()`), `${form} PIN field ${index}`);
  await app.type(value);
}

test("shared phone, selling: 15 to 87 and 88 (USE, CHANGE) at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    let where = "";
    // A failed click names the width and what the page showed.
    const click = (source) => app.click(source).catch(async (error) => {
      throw new Error(`${where}: ${error.message}. The page showed: ${(await text(app)).slice(0, 400)}`);
    });
    for (const [width, height, seedName] of [[360, 740, "seller"], [1280, 800, "sellerPlain"]]) {
      where = `${width}px`;
      await app.open(seedName, width, height);
      assert.equal(await app.evaluate("Boolean(globalThis.crypto.subtle)"), seedName === "seller", `${width}: WebCrypto ${seedName === "seller" ? "on" : "taken away"}`);
      await click("^Sell$");
      await shows(app, /Customer pays/, `${width}: 15`);
      assert.doesNotMatch(await text(app), /Selling as/, `${width}: no chip while nobody is chosen`);
      await click("^1$");
      await click("^2$");
      await click("^Next · ");

      await shows(app, /Who is selling\?/, `${width}: 87`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-who-is-selling]")`), width >= 768, `${width}: a dialog on wide only`);
      assert.equal(await app.evaluate(`document.querySelector('[data-seller-row="c4"]').disabled`), true, `${width}: Ama is greyed`);
      await shows(app, /Ask the owner to set your seller PIN./, `${width}: the reason`);
      await fits(app, `${width} 87`);

      await click("^Kofi Boateng$");
      await shows(app, /Kofi Boateng, type your seller PIN/, `${width}: 88 USE`);
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-seller-pin-use] [data-pin-box]").length`), 4, `${width}: four boxes`);
      await fillPin(app, "[data-seller-pin-use]", 0, "0000");
      await shows(app, /That PIN is not right\. Try again\./, `${width}: wrong PIN`);
      await fits(app, `${width} 88 wrong`);
      await fillPin(app, "[data-seller-pin-use]", 0, "4821");

      await shows(app, /Kofi Boateng, choose your own seller PIN/, `${width}: 88 CHANGE`);
      await fillPin(app, "[data-seller-pin-change]", 0, "2580");
      await fillPin(app, "[data-seller-pin-change]", 1, "2581");
      await shows(app, /The two PINs are not the same/, `${width}: the mismatch`);
      await fits(app, `${width} 88 change`);
      await app.evaluate(`document.querySelectorAll("[data-seller-pin-change] [data-pin-field] input")[1].select()`);
      await fillPin(app, "[data-seller-pin-change]", 1, "2580");
      await click("^Save PIN$");

      await waitFor(() => app.evaluate(`!document.querySelector("[data-seller-pin-change]")`), `${width}: 88 closed`);
      await click("^Done$");
      await shows(app, /Sale recorded/, `${width}: the sale went on`);
      // V2-4: on the phone the cash sale returns to Sell with the strip (no 30, no New sale); wide keeps 30.
      if (width >= 768) await click("^New sale$");
      else assert.equal(await app.evaluate(`!!document.querySelector("[data-sale-strip]")`), true, `${width}: the strip`);
      await shows(app, /Selling as Kofi Boateng/, `${width}: the chip`);
      await fits(app, `${width} 15 chip`);

      const stored = await app.evaluate(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), history.state])`);
      assert.equal(/4821|2580|2581/.test(stored), false, `${width}: no PIN kept`);
    }
  });
});

test("shared phone with an empty seller list sells as the signed-in account at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      await app.open("emptyList", width, height);
      await app.toSell().catch(async (error) => { throw new Error(`${width}px: ${error.message}. The page showed: ${(await text(app)).slice(0, 400)}`); });
      await shows(app, /Customer pays/, `${width}: 15`);
      await app.click("^1$");
      await app.click("^2$");
      await app.click("^Next · ");
      await app.click("^Done$");
      await shows(app, /Sale recorded/, `${width}: the sale was recorded without a question`);
      const page = await text(app);
      assert.doesNotMatch(page, /Who is selling\?|No one is on this phone/, `${width}: no question and no dead end`);
      // V2-4: on the phone the strip is on Sell already (no New sale); wide keeps 30 and its New sale.
      if (width >= 768) await app.click("^New sale$");
      await shows(app, /Customer pays/, `${width}: back on 15`);
      assert.doesNotMatch(await text(app), /Selling as/, `${width}: no chip`);
      await fits(app, `${width} 15`);
    }
  });
});
