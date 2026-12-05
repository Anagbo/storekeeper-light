import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Plan limit notice (wiring 84 and 86, 5 Dec 2026) in real Edge at 360 and 1280: amber, under the title
// and above the form, the fields and the green button off, no sideways scroll.

const SEEDS = { full: `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Kejetia shop");
  const { appDb } = await import("./src/db/appDb.js");
  const { CAPABILITIES } = await import("./src/sync/capabilities.js");
  const plan = { userId: "u-1", role: "owner", capabilities: [...CAPABILITIES], limits: { max_shops: 1, max_salespersons: 1 }, planId: "basic" };
  await appDb.settings.put({ key: "syncApiUrl", value: "http://stub.invalid" });
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, shopIds: [shopId], phone: "+233244123456", name: "Ama", ...plan });
  await rememberShopAccounts([shopId], plan, { replace: true });
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  window.fetch = async (url) => {
    const path = String(url).replace("http://stub.invalid/v1", "").split("?")[0];
    if (path === "/auth/refresh") return json(200, { accessToken: "a-1", refreshToken: "r-2", accessExpiresAt: Date.now() + 9e5, refreshExpiresAt: Date.now() + 9e8, shopIds: [shopId], name: "Ama", needsRecoveryCode: false, shops: [], ...plan });
    if (path === "/shops/" + shopId + "/staff") return json(200, [{ userId: "s-1", role: "salesperson", name: "Kofi", phone: "+233244000000" }]);
    if (path === "/devices") return json(200, []);
    return json(404, { error: "not_found" });
  };
` };

const MEASURE = `(() => {
  const notice = document.querySelector("[data-plan-limit-notice]");
  const form = document.querySelector("main form");
  const submit = form.querySelector("button[type=submit]");
  const title = document.querySelector("main h1");
  const n = notice.getBoundingClientRect();
  return {
    lines: [...notice.querySelectorAll("p")].map((p) => p.textContent),
    background: getComputedStyle(notice).backgroundColor,
    underTitle: title.getBoundingClientRect().bottom <= n.top,
    aboveForm: n.bottom <= form.getBoundingClientRect().top,
    inputsOff: [...form.querySelectorAll("input")].every((input) => input.matches(":disabled")),
    dimmed: getComputedStyle(form.querySelector("[data-plan-fields]")).opacity,
    submitOff: submit.disabled,
    sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;

async function check(app, width, line) {
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-plan-limit-notice]")`), `${width}px: the notice`);
  assert.deepEqual(await app.evaluate(MEASURE), {
    lines: ["You have reached your plan’s limit.", line],
    background: "rgb(254, 243, 199)",
    underTitle: true,
    aboveForm: true,
    inputsOff: true,
    dimmed: "0.5",
    submitOff: true,
    sideways: false
  }, `${width}px`);
}

test("plan limit notice on 86 and 84 in Edge at 360 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      const settings = width < 768 ? ["^Open menu$", "^Settings$"] : ["^Settings$"];
      await app.open("full", width, height);
      await app.steps([...settings, "Add a shop"]);
      await check(app, width, "Your plan allows 1 shop. Contact StoreKeeper to add more.");
      await app.open("full", width, height);
      await app.steps([...settings, "Staff and devices", "Add a salesperson"]);
      await check(app, width, "Your plan allows 1 salesperson. Contact StoreKeeper to add more.");
    }
  });
});
