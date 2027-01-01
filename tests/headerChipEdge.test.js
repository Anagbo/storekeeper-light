import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { atEverySize } from "./helpers/uploadSizes.js";

// SLOW tier, real Edge. The sync chip and the Menu button (31 Dec 2026) in every sync state at every size. On a phone the
// chip is an icon next to the shop name (the amber ones add the number, or Sign in) and Menu is its icon alone; on a
// shared phone the short name stays beside it. "My shop" is whole at 340 and 360 in every state; a long name ends in an
// ellipsis and never pushes anything out. From 768px the full words, with the same icon, are in the sidebar or the rail.
// HEADER_SHOTS_DIR=<folder> keeps a picture of each.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.HEADER_SHOTS_DIR ?? "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const COMMON = `
  const shopId = await openFreshShop();
  const { saveShopName } = await import("./src/db/shops.js");
  const { appDb } = await import("./src/db/appDb.js");
  await saveShopName("My shop");
`;
const CONNECTED = `await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });`;
const session = (role) => `await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u-1", role: "${role}", shopIds: [shopId], phone: "+233244123456", name: "Kennedy Mensah" });`;
const SIGNED_IN = `${CONNECTED}${session("owner")}`;
const SALE = `await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });`;
const LATE = `${SALE}
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`;
const REFUSED = `for (const recordId of ["r1", "r2"]) await db.syncRejected.add({ recordId, table: "transactions", reason: "future_time", at: Date.now() });`;
const SHARED = `${CONNECTED}${session("salesperson")}
  await becomeRole(shopId, "salesperson");
  const { writeStoredSellers } = await import("./src/sync/sellerList.js");
  await writeStoredSellers(db, { shared: true, sellers: [{ userId: "u-9", name: "Kofi", pinSet: false }] });`;

// state: [seed, kind, drawn on a phone, the full wording, the pill's look]
const STATES = {
  saved: [`${COMMON}${SIGNED_IN}
  await db.outbox.clear();`, "saved", /^$/, /^Saved ✓$/, "saved"],
  device: [COMMON, "device", /^$/, /^Saved on this device$/, "calm"],
  syncing: [`${COMMON}${SIGNED_IN}${SALE}
  const { setApiUrl } = await import("./src/sync/auth.js");
  await setApiUrl("http://stub.invalid");
  window.fetch = () => new Promise(() => {});`, "syncing", /^$/, /^Syncing…$/, "calm"],
  waiting: [`${COMMON}${SIGNED_IN}${LATE}`, "waiting", /^\(\d+\)$/, /^Waiting to sync \(\d+\)$/, "amber"],
  notSent: [`${COMMON}${CONNECTED}${REFUSED}`, "notSent", /^\(2\)$/, /^Not sent \(2\)$/, "amber"],
  signIn: [`${COMMON}${CONNECTED}`, "signIn", /^Sign in$/, /^Sign in to sync$/, "amber"]
};
// The Menu button: the short name on a shared phone only.
const SHARED_STATES = {
  "shared-saved": [`${COMMON}${SHARED}
  await db.outbox.clear();`, "saved", /^$/, /^Saved ✓$/, "saved"],
  "shared-waiting": [`${COMMON}${SHARED}${LATE}`, "waiting", /^\(\d+\)$/, /^Waiting to sync \(\d+\)$/, "amber"]
};
const ALL = { ...STATES, ...SHARED_STATES };
const SEEDS = Object.fromEntries(Object.entries(ALL).map(([name, [seed]]) => [name, seed]));
const LONG = "Nana Akosua Boateng Wholesale and Provisions Shop";

const LOOK = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const words = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
  const header = document.querySelector("[data-pos-header]");
  const over = document.documentElement.scrollWidth > innerWidth;
  if (header) {
    const chip = header.querySelector("[data-sync-chip], [data-syncing]"), menu = header.querySelector("[data-account-button]"), shop = header.querySelector("[data-header-shop]");
    if (!chip || !menu) return null;
    const pill = chip.querySelector("[data-chip-look]");
    const old = shop.textContent;
    const measure = () => ({ over: document.documentElement.scrollWidth > innerWidth, whole: shop.scrollWidth <= shop.clientWidth, shop: box(shop), chip: box(chip), pill: box(pill), menu: box(menu), pillCut: pill.scrollWidth > pill.clientWidth });
    const short = measure();
    shop.textContent = ${JSON.stringify(LONG)};
    const long = measure();
    shop.textContent = old;
    return { phone: true, over, height: box(header).height, kind: pill.querySelector("[data-sync-icon]")?.dataset.syncIcon, look: pill.dataset.chipLook, shown: words(pill), name: chip.getAttribute("aria-label") ?? words(chip), strip: !!document.querySelector("[data-sync-strip]"), menuName: menu.getAttribute("aria-label"), menuShown: words(menu), short, long };
  }
  const nav = document.querySelector("[data-side-nav]");
  const rail = nav?.dataset.sideNav === "rail";
  const status = nav?.querySelector("[data-side-status]")?.closest("[role=status]");
  const chip = nav?.querySelector("[data-sync-chip], [data-syncing]") ?? status;
  if (!chip) return null;
  const icon = chip.querySelector("[data-sync-icon]");
  const area = box(nav);
  const inside = [...nav.querySelectorAll("[data-sync-chip], [data-side-status], [data-sync-icon]")].filter((el) => el.getClientRects().length && !el.closest(".sr-only")).every((el) => { const r = box(el); return r.left >= area.left - 0.5 && r.right <= area.right + 0.5; });
  return { phone: false, rail, over, inside, kind: icon?.dataset.syncIcon, name: (chip.getAttribute("aria-label") ?? words(chip)).replace(/^Online · /, ""), shown: words(chip).replace(/^Online · /, ""), chip: box(chip), button: chip.tagName === "BUTTON" };
})()`;

function check(state, size, width, m) {
  const [, kind, shown, name, look] = ALL[state];
  const at = `${state} ${size}`;
  const shared = state.startsWith("shared");
  assert.equal(m.kind, kind, at);
  assert.match(m.name, name, `${at}: the accessible name is the full wording`);
  assert.equal(m.over, false, `${at}: no sideways scroll`);
  if (!m.phone) {
    assert.ok(width >= 768, at);
    assert.ok(m.inside, `${at}: inside the sidebar or rail`);
    assert.match(m.shown, m.rail && m.button ? /^$/ : name, `${at}: the full words`);
    if (m.button) assert.ok(m.chip.height >= 48, `${at}: a 48px target`);
    return;
  }
  assert.ok(width < 768, at);
  assert.match(m.shown, shown, `${at}: beside the icon`);
  assert.equal(m.look, look, at);
  assert.equal(m.strip, false, `${at}: no strip`);
  assert.ok(m.height <= 56, `${at}: the header is 56px`);
  assert.equal(m.menuShown, shared ? "Kennedy" : "", `${at}: what stands beside the Menu icon`);
  assert.equal(m.menuName, shared ? "Kennedy Mensah" : "Menu", `${at}: Menu's name (the person's only beside the shown name)`);
  assert.ok(m.short.whole, `${at}: My shop is whole (${m.short.shop.width}px)`);
  assert.equal(m.long.whole, false, `${at}: control: the long name is too long`);
  for (const [name_, now] of [["My shop", m.short], ["a long name", m.long]]) {
    assert.equal(now.over, false, `${at}, ${name_}: no sideways scroll`);
    assert.equal(now.pillCut, false, `${at}, ${name_}: the chip is not cut`);
    assert.ok(now.pill.height >= 40 && now.pill.height < 48, `${at}, ${name_}: the chip is on one line (${now.pill.height})`);
    assert.ok(now.chip.height >= 48 && now.chip.width >= 48, `${at}, ${name_}: the chip is a 48px target`);
    assert.ok(now.menu.height >= 48 && now.menu.width >= 48, `${at}, ${name_}: Menu is a 48px target`);
    assert.ok(now.shop.right <= now.chip.left && now.chip.right <= now.menu.left && now.menu.right <= width, `${at}, ${name_}: beside one another`);
  }
}

const SIZES = [["340x667", 340, 667], ["360x740", 360, 740], ["412x915", 412, 915], ["768x1024", 768, 1024], ["1032x1376", 1032, 1376], ["1280-open", 1280, 800], ["1280-folded", 1280, 800], ["1440x900", 1440, 900]];

for (const [title, states] of [["every state of the chip, and Menu as its icon", STATES], ["a shared phone keeps the short name beside the Menu icon", SHARED_STATES]]) {
  test(`${title}, at every size`, { skip, timeout: 600_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      const pictures = [];
      for (const state of Object.keys(states)) {
        await app.open(state, 412, 915);
        await atEverySize(app, async (size, width) => {
          const last = {};
          const now = await waitFor(async () => { last.seen = await app.evaluate(LOOK); return last.seen?.kind === ALL[state][1] ? last.seen : null; }, `${state} ${size}`, 30_000)
            .catch(async (error) => { throw new Error(`${error.message}; ${JSON.stringify(last.seen)}; ${await app.evaluate("document.body.innerText.slice(0, 200)")}`); });
          check(state, size, width, now);
          if (!SHOTS) return;
          const { data } = await app.send("Page.captureScreenshot", { format: "png" });
          writeFileSync(`${SHOTS}/header-${state}-${size}.png`, Buffer.from(data, "base64"));
          const clip = width < 768 ? { x: 0, y: 0, width, height: 72, scale: 1 } : await app.evaluate(`(() => { const r = document.querySelector("[data-side-nav]").getBoundingClientRect(); return { x: 0, y: r.bottom - 230, width: r.width, height: 230, scale: 1 }; })()`);
          pictures.push([`${state} ${size}`, width < 768, (await app.send("Page.captureScreenshot", { format: "png", clip })).data]);
        }, SIZES);
      }
      if (!SHOTS) return;
      // The headers side by side, and the ends of the sidebar and rail side by side.
      for (const phone of [true, false]) {
        await app.send("Page.navigate", { url: "about:blank" });
        await sleep(300);
        await app.send("Emulation.setDeviceMetricsOverride", { width: 1500, height: phone ? 760 : 1700, deviceScaleFactor: 1, mobile: false });
        await app.evaluate(`(document.body.style.cssText = "margin:8px;display:flex;flex-wrap:wrap;gap:12px;background:#777;font:14px sans-serif;color:#fff", true)`);
        for (const [name, , data] of pictures.filter(([, small]) => small === phone)) await app.evaluate(`new Promise((resolve) => { const box = document.createElement("div"); box.textContent = ${JSON.stringify(name)}; const image = new Image(); image.style.cssText = "display:block;height:${phone ? 72 : 230}px"; image.onload = () => resolve(true); image.src = "data:image/png;base64,${data}"; box.append(image); document.body.append(box); })`);
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${SHOTS}/sheet-header-${Object.keys(states)[0]}-${phone ? "phone" : "wide"}.png`, Buffer.from(data, "base64"));
      }
    });
  });
}
