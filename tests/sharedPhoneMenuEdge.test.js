import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// Wiring 23 and 47 in real Edge, on a shared phone: the Menu block without Sign out (drawer, sidebar,
// rail) and the dialog from Settings with its extra line.

const NAME = "Akosua Owusu-Agyemang Boatemaa";

// A salesperson signed in, offline for the server, on a phone with one seller on its list.
const seed = `
  sessionStorage.clear();
  localStorage.clear();
  const shopId = await openFreshShop();
  const { setPreference } = await import("./src/db/preferences.js");
  await setPreference("posSetupCompleted", true);
  const { getMeta, setShopIdentity } = await import("./src/db/meta.js");
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  const auth = await import("./src/sync/auth.js");
  auth.setAuthFetch(async (url) => {
    const login = url.endsWith("/auth/login");
    const reply = login ? { accessToken: "a", accessExpiresAt: Date.now() + 900000, refreshToken: "r", refreshExpiresAt: Date.now() + 9000000, userId: "u-1", name: "akosua owusu-agyemang boatemaa", role: "salesperson", limits: {}, planId: "pilot", shopIds: [shopId] } : { error: "unavailable" };
    return { ok: login, status: login ? 200 : 503, text: async () => JSON.stringify(reply) };
  });
  await auth.setApiUrl("http://localhost:8080");
  await auth.login({ phone: "0244123456", pin: "482913" });
  const { writeStoredSellers } = await import("./src/sync/sellerList.js");
  const { currentShopDatabase } = await import("./src/db/db.js");
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [{ userId: "u-9", name: "Kofi", pinSet: false }] });
`;

const measure = (app, selector) => app.evaluate(`(() => {
  const root = document.querySelector(${JSON.stringify(selector)});
  if (!root) return null;
  const r = root.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, buttons: [...root.querySelectorAll("button")].map((b) => ({ text: b.textContent.trim(), height: b.getBoundingClientRect().height })), sideways: document.documentElement.scrollWidth > innerWidth, inside: root.scrollWidth <= root.clientWidth + 1, width: innerWidth, height: innerHeight, text: root.textContent };
})()`);

const exists = (app, selector) => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const fits = (box, width) => {
  assert.equal(box.sideways, false, `${width}: no sideways scroll`);
  assert.equal(box.inside, true, `${width}: nothing overflows`);
  assert.ok(box.left >= 0 && box.right <= box.width && box.top >= 0 && box.bottom <= box.height, `${width}: on screen`);
};

test("shared phone: the Menu block and the question from Settings at 340, 360, 393, 768 and 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { shared: seed } }, async (app) => {
    for (const [width, height] of [[340, 640], [360, 740], [393, 800], [768, 700], [1280, 800]]) {
      const phone = width < 768;
      await app.open("shared", width, height);
      await waitFor(() => exists(app, "[data-menu-account], header"), `the app at ${width}px`);
      // layout_v2 points 4 and 5: on the phone the account block is the account sheet (the header's account button);
      // the sidebar and rail keep the block at the bottom.
      if (phone) await app.openMenu();
      await waitFor(() => exists(app, phone ? "[data-account-note]" : "[data-menu-account-shared]"), `the block at ${width}px`);
      await sleep(300);
      const block = await measure(app, phone ? "[data-account-sheet] aside" : "[data-menu-account]");
      fits(block, width);
      if (phone) {
        // layout_v2 point 4: the sheet's first row is the person (name and role) and the shop; the shared phone's
        // note stays where Sign out is. No row of the sheet is Sign out.
        const lines = await app.evaluate(`["[data-account-person]", "[data-account-role]", "[data-account-note]"].map((s) => document.querySelector(s)?.textContent ?? "").join("")`);
        assert.equal(lines, `${NAME}SalespersonSign out is in Settings.`, `${width}`);
        assert.equal(block.buttons.some((b) => /^Sign out$/.test(b.text)), false, `${width}: no Sign out in the sheet`);
      } else {
        assert.equal(block.text, `${NAME}Shared phoneSign out is in Settings.`, `${width}`);
        assert.deepEqual(block.buttons, [], `${width}: no Sign out in the Menu`);
      }

      await app.click("^Settings");
      await waitFor(() => exists(app, "[data-settings-account] button"), `Settings at ${width}px`);
      await app.click("^Sign out$");
      await waitFor(() => exists(app, "[data-sign-out-shared]"), `the question at ${width}px`);
      await sleep(300);
      const asked = await measure(app, "[role=alertdialog]");
      fits(asked, width);
      assert.match(asked.text, /Unsent records stay on this phone\.Other sellers use it too\./);
      assert.deepEqual(asked.buttons.map((b) => b.text), ["Stay signed in", "Sign out"]);
      assert.ok(asked.buttons.every((b) => b.height >= 48), `${width}: 48px buttons`);
      await app.evaluate(`document.querySelector("[data-sign-out-confirm]").click()`);
      await waitFor(async () => (await app.evaluate(`document.querySelector("[data-signed-in-line]")?.textContent ?? null`)) === "Signed out.", `signed out at ${width}px`);
    }
  });
});
