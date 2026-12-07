import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 90 reload rule in a real browser at 360 and 1280, through the app's own start (App.jsx, so
// PendingRecordsQuestion and layout.js's StandaloneLayout, with no PosApp behind it): a pending records
// question is asked at start and again after a reload, a bottom sheet on the phone and a dialog on wide.
const seeds = {
  pending: `
    const shopId = await openFreshShop();
    await recordCashSale({ amountPesewas: 700 });
    const shops = await import("./src/db/shops.js");
    const server = await shops.createShop("Adum shop");
    const { appDb } = await import("./src/db/appDb.js");
    await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [server.id], phone: "+233244123456", name: "Ama" });
    await rememberShopAccounts([server.id], { userId: "u-1", role: "owner" }, { replace: true });
    await shops.markPendingChoice(shopId);
    await shops.closeShop();
  `
};

const READ = `(() => {
  const box = document.querySelector("[data-local-records-question]");
  return {
    text: box.textContent,
    labels: [...box.querySelectorAll("button")].map((button) => button.textContent),
    sheet: !!document.querySelector("[data-local-records-sheet]"),
    dialog: !!box.closest("[data-wide-dialog]"),
    appBehind: !!document.querySelector("[data-side-nav], header")
  };
})()`;

test("90 at start-up, 360 and 1280: the pending records question is still shown after a reload", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const [width, height] of [[360, 740], [1280, 800]]) {
      const asked = async (when) => {
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-local-records-question]")`), `${width}px: the question ${when}`);
        const look = await app.evaluate(READ);
        assert.match(look.text, /This phone has records from before/, `${width}px ${when}`);
        assert.match(look.text, /1 sale/, `${width}px ${when}: the count`);
        assert.deepEqual(look.labels, ["Keep as another shop", "Leave on this phone only"], `${width}px ${when}`);
        assert.equal(look.sheet, width < 768, `${width}px ${when}: a bottom sheet on the phone only`);
        assert.equal(look.dialog, width >= 768, `${width}px ${when}: a dialog on wide only`);
        assert.equal(look.appBehind, false, `${width}px ${when}: no app behind it`);
      };
      await app.open("pending", width, height);
      await asked("at start");
      await app.evaluate("window.__beforeReload = true");
      await app.reload();
      assert.equal(await app.evaluate("window.__beforeReload ?? false"), false, `${width}px: the page really reloaded`);
      await asked("after the reload");
    }
  });
});
