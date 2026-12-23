import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 7, in real Edge: Settings, Backup and restore, Staff and devices,
// Add a salesperson, Salesperson, Phone and the planned screen at 340, 800 and 1280, against a fake server in the
// page. HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const phone = (width) => width < 768;

const signedIn = (role) => `
  const shopId = await openFreshShop();
  const { appDb, getDevice } = await import("./src/db/appDb.js");
  const auth = await import("./src/sync/auth.js");
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: ${JSON.stringify(role)}, shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: ${JSON.stringify(role)} }, { replace: true });
  await auth.setApiUrl("http://fake.test");
  const { deviceId } = await getDevice();
  const staff = [{ userId: "u-2", name: "Kofi Boateng", phone: "+233208765432", role: "salesperson", devices: [{ id: "d-2", name: "Samsung A14", lastSeenAt: Date.now() - 60000, revokedAt: null }] }];
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });
  auth.setAuthFetch(async (url) => {
    const path = new URL(url).pathname;
    if (path.startsWith("/v1/sync")) return json(404, { error: "not_found" });
    if (path === "/v1/auth/refresh") return json(200, { accessToken: "a", refreshToken: "stub-refresh", accessExpiresAt: Date.now() + 900000, refreshExpiresAt: Date.now() + 86400000, userId: "owner-1", role: ${JSON.stringify(role)}, shopIds: [shopId] });
    if (path === "/v1/shops/" + shopId + "/staff") return json(200, staff);
    if (path.endsWith("/sellers")) return json(200, { shared: true, sellers: [{ userId: "u-2", name: "Kofi Boateng", pinSet: true }] });
    if (path === "/v1/devices") return json(200, [
      { id: deviceId, name: "Tecno Spark 10", lastSeenAt: Date.now(), revokedAt: null, users: [{ userId: "owner-1", userName: "Ama Mensah", role: "owner" }] },
      { ...staff[0].devices[0], shared: true, users: [{ userId: "u-2", userName: "Kofi Boateng", role: "salesperson" }] }
    ]);
    return json(404, { error: "not_found" });
  });
`;
const SEEDS = {
  owner: signedIn("owner"),
  salesperson: signedIn("salesperson"),
  // No screen leads to the planned screen: it is the safety net for a route with no built screen.
  planned: `${signedIn("owner")}
  const { setStartRoute } = await import("./src/sync/signInFlow.js");
  setStartRoute("NoSuchScreen");`
};
const ENV = { VITE_ENABLE_SUBSCRIPTION: "true" };

const SETTINGS = ["^Settings$"];
const STAFF = [...SETTINGS, "^Staff and devices"];
// headings / wideHeadings: the section headings and card titles on the phone and on wide. pane: on wide it is a
// Settings pane, whose own title is batch 13, so there is no header of its own. screen_hierarchy: the wide pane
// title (Shop, the pane open by default) is a card title, so it is among the headings.
const SCREENS = [
  { name: "settings", title: /^Settings$/, steps: SETTINGS, headings: ["Shop", "Preferences", "Payments and plan", "Your records", "Your shops", "Staff"], wideHeadings: ["Shop", "Preferences"], wideBack: false },
  { name: "settings-salesperson", seed: "salesperson", title: /^Settings$/, steps: SETTINGS, headings: ["Account"], wideHeadings: ["Account"], wideBack: false },
  { name: "backup", title: /^Backup and restore$/, steps: [...SETTINGS, "^Backup and restore"], headings: ["Save a backup", "Restore from a backup"], wideHeadings: ["Backup and restore", "Save a backup", "Restore from a backup"], pane: "backup" },
  { name: "staff", title: /^Staff and devices$/, steps: STAFF, headings: ["Staff", "Phones"], wideHeadings: ["Staff and devices", "Staff", "Phones"], pane: "staff" },
  { name: "add-salesperson", title: /^Add a salesperson$/, steps: [...STAFF, "Add a salesperson$"], headings: [] },
  { name: "salesperson", title: /^Kofi Boateng$/, steps: [...STAFF, "^Kofi Boateng, "], headings: [] },
  { name: "phone", title: /^Shared phone$/, steps: [...STAFF, "^Shared phone"], headings: ["People on this phone"] },
  // Opened as the first page: on wide nothing is behind it, so no Back (wide_v2 H); the sidebar leaves it.
  { name: "planned", seed: "planned", title: /^This screen$/, steps: [], headings: [], wideBack: false }
];

const HEADINGS = `[...document.querySelectorAll("main [data-section-heading], main [data-card-title]")].filter((el) => el.offsetParent).map((el) => ({ words: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))`;
const shown = (app, source) => waitFor(() => app.evaluate(source), source);

async function reach(app, screen, width, height) {
  await app.open(screen.seed ?? "owner", width, height);
  if (screen.steps.length && phone(width)) await app.openMenu("^Open menu$|^Menu$");
  for (const step of screen.steps) await app.click(step);
  if (!phone(width) && screen.pane) await shown(app, `!!document.querySelector("[data-settings-pane=${screen.pane}]")`);
  else await shown(app, `[...document.querySelectorAll("main h1")].some((h) => ${screen.title}.test(h.textContent.trim()))`);
  const wanted = phone(width) ? screen.headings : screen.wideHeadings ?? screen.headings;
  await shown(app, `${HEADINGS}.length >= ${wanted.length}`);
  await sleep(250);
  return wanted;
}

test("pictures of the batch 7 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      // The base branch has no data-section-heading, so wait for the title only.
      await reach(app, { ...screen, headings: [] }, 340, 900);
      await sleep(600);
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(`${SHOTS}/${screen.name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
    }
  });
});

test("batch 7 at 340, 800 and 1280: the shared header and headings on Settings, Backup and Staff", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of SCREENS) {
        const at = `${screen.name} ${width}`;
        const wanted = await reach(app, screen, width, height);
        if (phone(width) || !screen.pane) {
          const header = await app.evaluate(HEADER_STATE);
          assert.match(header.title, screen.title, `${at}: the same words`);
          checkHeader(header, at, { back: phone(width) || screen.wideBack !== false });
        }
        const headings = await app.evaluate(HEADINGS);
        assert.deepEqual(headings.map((heading) => heading.words), wanted, at);
        assert.ok(headings.every((heading) => heading.size >= 17), `${at}: 17px or larger`);
        assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing overflows`);
      }
    }
  });
});
