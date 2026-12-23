import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.setup_checklist, EMPTY LINES, in real Edge at 340px: 32 with nobody owing, 46 with nobody to pay and 82
// with no salesperson show one plain 17px line, with no box, where the list would be, and the button it names is on the screen.
// SETUP_SHOTS_DIR=<folder> saves the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SETUP_SHOTS_DIR;

const startOn = (route) => `(await import("./src/sync/signInFlow.js")).setStartRoute("${route}");`;
const seeds = {
  owed: `const shopId = await openFreshShop();\n${startOn("PeopleWhoOweYou")}`,
  // A salesperson has no Add debt.
  owedSalesperson: `const shopId = await openFreshShop();\nawait becomeRole(shopId, "salesperson");\n${startOn("PeopleWhoOweYou")}`,
  suppliers: `const shopId = await openFreshShop();\n${startOn("YouOweSuppliers")}`,
  // A signed-in owner whose staff list, from a fake server in the page, holds only the owner.
  staff: `const shopId = await openFreshShop();
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  const session = { refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u-1", role: "owner", shopIds: [shopId] };
  await appDb.meta.put({ key: "auth", ...session, phone: "+233244123456", name: "Ama Mensah" });
  await becomeRole(shopId, "owner");
  await auth.setApiUrl("http://fake.test");
  const { deviceId } = await getDevice();
  const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  auth.setAuthFetch(async (url) => {
    const path = new URL(url).pathname;
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", accessExpiresAt: Date.now() + 900000, ...session });
    if (path === "/v1/shops/" + shopId + "/staff") return json(200, [{ userId: "u-1", name: "Ama Mensah", phone: "+233244123456", role: "owner", devices: [] }]);
    if (path === "/v1/devices") return json(200, [{ id: deviceId, name: "Tecno Spark 10", lastSeenAt: Date.now(), revokedAt: null, users: [{ userId: "u-1", userName: "Ama Mensah", role: "owner" }] }]);
    return json(404, { error: "not_found" });
  });
  await auth.loadAuth();
  ${startOn("StaffAndDevices")}`
};

const LINE = `(() => {
  const found = [...document.querySelectorAll("main [data-empty-hint]")];
  if (found.length !== 1) return null;
  const [line] = found;
  const main = document.querySelector("main");
  const r = line.getBoundingClientRect();
  const cs = getComputedStyle(line);
  return {
    text: line.textContent, tag: line.tagName, size: cs.fontSize, left: r.left, right: r.right, innerWidth,
    boxed: (() => { for (let el = line; el && el !== main; el = el.parentElement) { const s = getComputedStyle(el); if (s.borderTopWidth !== "0px" || !["rgba(0, 0, 0, 0)", "transparent"].includes(s.backgroundColor)) return true; } return false; })(),
    sideways: document.documentElement.scrollWidth > innerWidth,
    buttons: [...main.querySelectorAll("button")].map((b) => b.textContent.replace(/^\\+\\s*/, "").trim())
  };
})()`;

const LINES = {
  owed: ["No debts yet. Tap Add debt when someone buys on credit.", "Add debt"],
  owedSalesperson: ["No debts yet.", null],
  suppliers: ["No suppliers to pay yet. Tap Stock arrived when you get stock on credit.", "Stock arrived"],
  staff: ["No salesperson yet. Tap Add a salesperson when someone sells for you.", "Add a salesperson"]
};

const title = (app, text) => waitFor(() => app.evaluate(`[...document.querySelectorAll("main h1")].some((h) => h.textContent.trim() === ${JSON.stringify(text)})`), `the screen ${text}`);

async function shot(app, name, width) {
  if (!SHOTS) return;
  await sleep(200);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/empty-${name}-${width}.png`, Buffer.from(data, "base64"));
}

test("340px: the empty lines of 32, 46 and 82", { skip, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [seed, [words, button]] of Object.entries(LINES)) {
      await app.open(seed, 340, 740);
      const line = await waitFor(() => app.evaluate(LINE), `${seed}: the empty line`);
      assert.equal(line.text, words);
      assert.deepEqual([line.tag, line.size, line.boxed, line.sideways], ["P", "17px", false, false], `${seed}: plain text, 17px, no box, no sideways scroll`);
      assert.ok(line.left >= 0 && line.right <= line.innerWidth, `${seed}: inside the screen`);
      if (button) assert.ok(line.buttons.includes(button), `${seed}: the button it names (${line.buttons.join(", ")})`);
      else assert.ok(!line.buttons.includes("Add debt"), `${seed}: no Add debt, so the line names none`);
      await shot(app, seed, 340);
    }
  });
});

test("46 with nobody to pay, 340 and 1280px: Stock arrived under the line opens Stock arrived, and Back returns to 46", { skip, timeout: 180_000 }, async () => {
  await withEdgeApp({ seeds }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      await app.open("suppliers", width, height);
      const line = await waitFor(() => app.evaluate(LINE), `${width}px: the empty line`);
      assert.deepEqual([line.text, line.size, line.sideways], [LINES.suppliers[0], "17px", false], `${width}px`);
      const button = await app.evaluate(`(() => {
        const button = document.querySelector("[data-empty-stock-arrived]");
        const r = button.getBoundingClientRect();
        const text = document.querySelector("main [data-empty-hint]").getBoundingClientRect();
        return { text: button.textContent, look: button.dataset.look, width: r.width, height: r.height, right: r.right, below: r.top >= text.bottom, left: Math.abs(r.left - text.left) < 1, size: parseFloat(getComputedStyle(button).fontSize) };
      })()`);
      assert.deepEqual([button.text, button.look, button.below, button.left], ["Stock arrived", "other", true, true], `${width}px: the secondary look, under the line`);
      assert.ok(button.height >= 48 && button.size >= 17 && button.right <= width && (width < 1024 || button.width <= 240), `${width}px: ${JSON.stringify(button)}`);
      await shot(app, "suppliers", width);
      await app.click("^Stock arrived$");
      await title(app, "Stock arrived");
      await app.click("^Back$");
      await title(app, "You owe suppliers");
      assert.equal((await waitFor(() => app.evaluate(LINE), `${width}px: 46 again`)).text, LINES.suppliers[0]);
    }
  });
});
