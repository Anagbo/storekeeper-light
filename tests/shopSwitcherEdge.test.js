import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { pressKeys } from "./helpers/fastTyping.js";

// Wiring 85 and 86 in real Edge at 360 (phone: the Menu's shop block opens a bottom sheet), 800 (rail)
// and 1280 (sidebar: the shop block opens a dialog). Only an owner with two or more shops sees the
// switcher; a one-shop owner and a salesperson see a plain shop block. Add a shop opens the new shop on
// Home; switching with an amount typed on Sell asks first (Stay / Switch).

const WIDTHS = [[360, 740], [800, 1024], [1280, 800]];

const twoShops = (role) => `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum shop");
  await rememberShopAccounts([shopId, other.id], { userId: "u-1", role: ${JSON.stringify(role)} }, { replace: true });
`;

// A signed-in owner with one shop and a server that answers a refresh and POST /v1/shops.
const signedInOneShop = `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.settings.put({ key: "syncApiUrl", value: "http://stub.invalid" });
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  let shopIds = [shopId];
  const json = (status, body) => new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  window.__shopsCalls = [];
  window.fetch = async (url, init = {}) => {
    const path = String(url).replace("http://stub.invalid/v1", "").split("?")[0];
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === "/auth/refresh") return json(200, { accessToken: "a-1", refreshToken: "r-2", accessExpiresAt: Date.now() + 9e5, refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds, name: "Ama", needsRecoveryCode: false, shops: [] });
    if (path === "/shops") {
      window.__shopsCalls.push({ body, authorization: init.headers?.authorization });
      shopIds = [...shopIds, body.shopId];
      return json(201, { shopId: body.shopId, accessToken: "a-2", accessExpiresAt: Date.now() + 9e5, shopIds, shops: [] });
    }
    return json(404, { error: "not_found" });
  };
`;

const seeds = {
  ownerTwo: twoShops("owner"),
  salespersonTwo: twoShops("salesperson"),
  ownerOne: `const shopId = await openFreshShop(); await becomeRole(shopId, "owner");`,
  neverSignedIn: `await openFreshShop();`,
  addShop: signedInOneShop
};

const phone = (width) => width < 768;
const headerShop = (app) => app.evaluate(`(document.querySelector("[data-side-shop]") || document.querySelector("header"))?.textContent || ""`);

// layout_v2 point 4: the account sheet (the header's account button) replaces the Menu drawer on the phone.
async function openMenu(app) {
  await app.openMenu();
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-account-sheet]")`), "the account sheet");
}

// The person-and-shop row opens Your shops only for an owner with two or more shops (then it is a button).
const shopBlock = (width) => JSON.stringify(phone(width) ? 'button[data-account-row="shop"]' : "[data-side-shop-block]");

// Whether there is a shop block that opens Your shops now.
async function switcherBlock(app, width) {
  if (phone(width)) await openMenu(app);
  return app.evaluate(`!!document.querySelector(${shopBlock(width)})`);
}

async function openSwitcher(app, width) {
  if (phone(width)) await openMenu(app);
  // The shops are read after the first paint, so the block can come a moment later.
  await waitFor(() => app.evaluate(`!!document.querySelector(${shopBlock(width)})`), `the shop block opens Your shops at ${width}px`);
  await app.evaluate(`document.querySelector(${shopBlock(width)}).click(), true`);
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-switcher]")`), "Your shops");
}

const has = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.offsetParent)`);
const addShopRow = (width) => (phone(width) ? '[aria-labelledby="settings-add-shop-row-title"]' : '[data-settings-row="add-shop"]');

async function openSettings(app, width) {
  if (phone(width)) await openMenu(app);
  await app.click("^Settings$");
  await waitFor(() => has(app, "[data-settings-account]"), "Settings");
}

const onAddShop = (app) => waitFor(() => has(app, "[data-add-shop-note]"), "Add a shop");

test("47 at 360 and 1280: the Add a shop row for every signed-in owner, and Back from 86", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      const row = addShopRow(width);
      for (const caseName of ["ownerOne", "ownerTwo"]) {
        await app.open(caseName, width, height);
        await openSettings(app, width);
        await waitFor(() => has(app, row), `${caseName} sees Add a shop at ${width}px`);
        if (phone(width)) {
          // Wiring 47 "Settings sections": Add a shop under Your shops, above the Staff card.
          const layout = await app.evaluate(`(() => {
            const [shops, staff] = ["settings-shops", "settings-staff"].map((id) => document.querySelector('section[aria-labelledby="' + id + '"]'));
            return { heading: shops.querySelector("h2").innerText, inShops: !!shops.querySelector(${JSON.stringify(row)}), inStaff: !!staff.querySelector(${JSON.stringify(row)}), staffRows: staff.querySelectorAll("button").length, above: shops.getBoundingClientRect().bottom <= staff.getBoundingClientRect().top, overflow: document.documentElement.scrollWidth > window.innerWidth };
          })()`);
          // screen_hierarchy: section headings are in sentence case (no capitals look any more).
          assert.deepEqual(layout, { heading: "Your shops", inShops: true, inStaff: false, staffRows: 1, above: true, overflow: false }, `${caseName} at ${width}px`);
        }
      }
      for (const caseName of ["salespersonTwo", "neverSignedIn"]) {
        await app.open(caseName, width, height);
        await openSettings(app, width);
        // The shops are read after the first paint: give a wrong row the time to appear.
        await sleep(600);
        assert.equal(await has(app, row), false, `${caseName} has no Add a shop at ${width}px`);
      }

      // Two shops: from the Settings row, Back returns to Settings. On wide 86 is a pane of Settings (wide_v2 F): the
      // list stays and there is no Back; the row Shop goes back to the first pane.
      await app.open("ownerTwo", width, height);
      await openSettings(app, width);
      await app.click("^Add a shop");
      await onAddShop(app);
      if (phone(width)) await app.click("^Back$");
      else {
        assert.equal(await has(app, '[data-settings-pane="add-shop"] [data-add-shop-submit]'), true, "86 is a pane");
        assert.equal(await has(app, row), true, "the Settings list stays");
        assert.equal(await has(app, 'main button[aria-label="Back"]'), false, "a pane has no Back");
        await app.evaluate(`document.querySelector('[data-settings-row="shop"]').click(), true`);
        await waitFor(() => has(app, '[data-settings-pane="shop"]'), "the Shop pane");
      }
      await waitFor(() => has(app, row), `Back returns to Settings at ${width}px`);
      assert.equal(await has(app, "[data-shop-switcher]"), false, "no list after Back to Settings");

      // From Your shops, the on-screen Back and the phone's Back return to the list; Back again closes it.
      await openSwitcher(app, width);
      for (const goBack of [() => app.click("^Back$"), () => app.evaluate("history.back(), true")]) {
        await app.click("Add another shop");
        await onAddShop(app);
        await goBack();
        await waitFor(() => has(app, "[data-shop-switcher]"), `Back returns to Your shops at ${width}px`);
        await sleep(200);
      }
      await app.evaluate("history.back(), true");
      await waitFor(async () => !(await has(app, "[data-shop-switcher]")), "Back closes Your shops");
      // The sheet is position: fixed (no offsetParent), so it is looked up, not measured.
      assert.equal(await app.evaluate(`!!document.querySelector("[data-account-sheet]")`), phone(width), "on the phone the account sheet stays under the list");
      assert.equal(await has(app, row), true, "Settings is still the page underneath");
    }
  });
});

test("85 and 86 at 360, 800 and 1280: who sees the switcher, Add a shop, and the unsaved-input question",{ skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of WIDTHS) {
      // An owner with two shops: the block opens the list, the open shop selected, the other by name.
      await app.open("ownerTwo", width, height);
      await openSwitcher(app, width);
      const rows = await app.evaluate(`[...document.querySelectorAll("[data-shop-row]")].map((row) => ({ text: row.textContent, checked: row.getAttribute("aria-checked"), height: row.getBoundingClientRect().height }))`);
      assert.equal(rows.length, 2, `two shops at ${width}px`);
      assert.equal(rows.filter((row) => row.checked === "true").length, 1, "the open shop is selected");
      assert.match(rows.find((row) => row.checked === "true").text, /Kejetia shop/);
      assert.match(rows.find((row) => row.checked !== "true").text, /Adum shop/);
      assert.ok(rows.every((row) => row.height >= 48), "rows are 48px or taller");
      assert.ok(await app.evaluate(`[...document.querySelectorAll("[data-add-shop]")].some((el) => el.offsetParent)`), "+ Add another shop");
      // Choosing the other shop switches to it, on Home.
      await app.click("^Adum shop");
      await waitFor(async () => /Adum shop/.test(await headerShop(app)), `the header shows Adum shop at ${width}px`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-shop-switcher]")`), false, "the list closed");

      // A one-shop owner and a salesperson: a plain block, no chevron, no list.
      for (const caseName of ["ownerOne", "salespersonTwo"]) {
        await app.open(caseName, width, height);
        assert.equal(await switcherBlock(app, width), false, `${caseName} has no switcher at ${width}px`);
      }

      // The unsaved-input question: an amount typed on Sell; Stay keeps it, Switch opens the other shop.
      await app.open("ownerTwo", width, height);
      await app.toSell();
      await pressKeys(app, ["2", "5"], "frame");
      await sleep(200);
      await openSwitcher(app, width);
      await app.click("^Adum shop");
      // shows() reads "aria-label text", so a control with no aria-label starts with a space.
      await app.shows("\\bStay$");
      assert.ok(await app.evaluate(`document.body.textContent.includes("You have something not saved here. Switch anyway?")`));
      await app.click("^Stay$");
      await sleep(200);
      assert.match(await headerShop(app), /Kejetia shop/, "Stay keeps the open shop");
      await openSwitcher(app, width);
      await app.click("^Adum shop");
      await app.click("^Switch$");
      await waitFor(async () => /Adum shop/.test(await headerShop(app)), "Switch opens the other shop");

      // Add a shop (86) from Settings, as an owner with one shop: the new shop opens on Home.
      await app.open("addShop", width, height);
      if (phone(width)) await openMenu(app);
      await app.click("^Settings$");
      await app.click("^Add a shop");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-add-shop-note]")`), "Add a shop");
      assert.equal(await app.evaluate(`document.querySelector("[data-add-shop-submit]").disabled`), true, "Add shop waits for a name");
      await app.steps(["type:Kumasi shop"]);
      await app.click("^Add shop$");
      await waitFor(async () => /Kumasi shop/.test(await headerShop(app)), `the new shop is open at ${width}px`);
      const calls = await app.evaluate("window.__shopsCalls");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].body.shopName, "Kumasi shop");
      // Now two shops: the switcher is there, with the new one selected.
      await openSwitcher(app, width);
      assert.equal(await app.evaluate(`document.querySelectorAll("[data-shop-row]").length`), 2);
    }
  });
});
