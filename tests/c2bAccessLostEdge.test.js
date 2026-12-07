import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// C2b item 7 in real Edge: on screen 92 the buttons do not move when Try again answers "The owner has
// not given you access again yet." A signed-in salesperson whose refresh no longer lists the shop.
const WIDTHS = [[340, 740], [360, 740], [393, 852], [1280, 800]];

const REMOVED = `
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.settings.put({ key: "syncApiUrl", value: "http://stub.invalid" });
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "salesperson", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await appDb.meta.put({ key: "accessLost", reason: "removed_from_shop", shopId, shopName: "Kejetia shop", userId: "u-1", at: Date.now() });
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  window.fetch = async (url) => String(url).includes("/auth/refresh")
    ? json(200, { accessToken: "a-1", refreshToken: "r-2", accessExpiresAt: Date.now() + 9e5, refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "salesperson", shopIds: [], name: "Ama", needsRecoveryCode: false, shops: [] })
    : json(404, { error: "not_found" });
`;

const TOPS = `[...document.querySelectorAll("[data-access-lost] button")].map((el) => el.getBoundingClientRect().top)`;

test("C2b 7: screen 92 buttons stay where they are (340, 360, 393, 1280)", { skip: browser ? false : "no Chrome or Edge found", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { removed: REMOVED } }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("removed", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-access-lost] [data-access-lost-try-again]")`), `${width}: screen 92`);
      await sleep(200);
      const before = await app.evaluate(TOPS);
      await app.click("^Try again$");
      await waitFor(() => app.evaluate(`/not given you access/.test(document.querySelector("[data-access-lost-message]")?.textContent ?? "")`), `${width}: the line`);
      await waitFor(() => app.evaluate(`!document.querySelector("[data-access-lost-try-again]").disabled`), `${width}: done`);
      assert.deepEqual(await app.evaluate(TOPS), before, `${width}: the buttons did not move`);
      assert.ok(await app.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${width}: no sideways scroll`);
    }
  });
});
