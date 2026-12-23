import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// 83 Move to another shop in a real browser at 360 and 1280, against a fake server in the page: the owner of
// two shops opens the salesperson, picks the other shop, answers the question, and 82 says where the person
// went. Moving a salesperson leaves the owner's open shop as it is; the owner then switches to that shop
// from the shop block, which shows it, and the salesperson is listed there.
const seeds = {
  owner: `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const other = await shops.createShop("Adum shop");
  const shopIds = [shopId, other.id];
  const { appDb } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds, phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts(shopIds, { userId: "owner-1", role: "owner" }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const staff = { [shopId]: [{ userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [] }], [other.id]: [] };
  window.__otherShop = other.id;
  window.__moves = [];
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: "owner", shopIds });
    if (path === "/v1/devices") return json(200, []);
    const [, , , shop, , userId, action] = path.split("/");
    if (init.method === "GET" && path === "/v1/shops/" + shop + "/staff") return json(200, staff[shop] ?? []);
    if (init.method === "POST" && action === "move") {
      const { toShopId } = JSON.parse(init.body);
      window.__moves.push({ from: shop, userId, toShopId });
      staff[toShopId].push(...staff[shop].splice(staff[shop].findIndex((person) => person.userId === userId), 1));
      return json(204);
    }
    return json(404, { error: "not_found" });
  });
`
};

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

test("83 Move to another shop at 360 and 1280: opens, moves, and the shop block shows the new shop", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      const phone = width < 768;
      // layout_v2 point 4: on the phone the person-and-shop row of the account sheet (a button for an owner with two shops).
      const block = phone ? 'button[data-account-row="shop"]' : "[data-side-shop-block]";
      // 82 on wide is a pane of Settings (wide_v2 F): its title is the pane's.
      const heading = (title) => waitFor(() => app.evaluate(`(document.querySelector("#settings-pane-staff") ?? document.querySelector("main h1"))?.textContent === ${JSON.stringify(title)}`), `${width}: ${title}`);
      const shows = (pattern, what) => waitFor(async () => pattern.test(await app.evaluate("document.body.innerText")), `${width}: ${what}`);
      const openMenu = async () => {
        if (!phone) return;
        await app.openMenu();
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-account-sheet]")`), `${width}: the account sheet`);
      };
      const openStaff = async () => {
        await openMenu();
        await app.click("^Settings$");
        await app.click("^Staff and devices");
        await heading("Staff and devices");
      };
      const blockText = () => waitFor(() => app.evaluate(`document.querySelector(${JSON.stringify(block)})?.textContent`), `${width}: the shop block`);

      await app.open("owner", width, height);
      await openStaff();
      await app.click("^Kofi Boateng");
      await heading("Kofi Boateng");

      // The sheet: the other shop only, then the question. A dialog on wide screens.
      await app.click("^Move to another shop$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-staff-move-shop]").length === 1`), `${width}: the other shop`);
      assert.match(await app.evaluate(`document.querySelector("[data-staff-move-shop]").textContent`), /Adum shop/);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-wide-dialog] [data-staff-move-shop]")`), !phone, `${width}: a dialog on wide only`);
      await app.click("^Adum shop");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-staff-move-confirm]")`), `${width}: the question`);
      assert.deepEqual(await app.evaluate("window.__moves"), [], `${width}: nothing moved before the answer`);
      await app.evaluate(`document.querySelector("[data-staff-move-confirm]").click(), true`);

      await heading("Staff and devices");
      await shows(/Kofi Boateng[^\n]*Adum shop/, "the moved notice");
      const moves = await app.evaluate("window.__moves");
      assert.equal(moves.length, 1, `${width}: moved once`);
      assert.deepEqual([moves[0].userId, moves[0].toShopId], ["u-2", await app.evaluate("window.__otherShop")]);

      // The owner is still in Kejetia; switching from the shop block shows Adum, with the salesperson.
      await openMenu();
      assert.match(await blockText(), /Kejetia shop/, `${width}: the open shop is unchanged`);
      await app.evaluate(`document.querySelector(${JSON.stringify(block)}).click(), true`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-shop-switcher]")`), `${width}: Your shops`);
      await app.click("^Adum shop");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-shop-switcher]")`), `${width}: the list closed`);
      await openMenu();
      await waitFor(async () => /Adum shop/.test(await blockText()), `${width}: the shop block shows Adum shop`);
      await app.click("^Settings$");
      await app.click("^Staff and devices");
      await heading("Staff and devices");
      await shows(/Kofi Boateng/, "the salesperson in Adum shop");
    }
  });
});
