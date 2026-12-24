import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS as LOOK_SEEDS } from "./helpers/lookChecks.js";
import { HEADER_STATE } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 11, in real Edge at 340, 800 and 1280: the Collect sheet and the four
// phone-lock sheets (Set, Unlock, Change, Remove) use the shared SheetHeader (title left, h2, 20px; a 48px Close at the
// right with an accessible name and no word); the old-records question is a card title with no Close; the plan limit
// notice title is a card title; the access-lost screen uses the shared ScreenHeader with no Back.
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set: after, or before on the base branch).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const NAME = process.env.HEADER_SHOTS_NAME ?? "after";
// HEADER_SHOTS_NAME=before, run on the base branch's screens: pictures at 340 only, no checks.
const BEFORE = NAME === "before";
const WIDTHS = [[340, 740], [800, 1000], [1280, 800]];
const phone = (width) => width < 768;
const PIN = "4821";
const WAIT_MS = 10_000;

const owner = `
  const shopId = await openFreshShop();
  await createProduct({ name: "Rice", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 700 });
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  const { loadAuth } = await import("./src/sync/auth.js");
  await loadAuth();
`;
const question = `
  const shopId = await openFreshShop();
  await recordCashSale({ amountPesewas: 700 });
  const { askLocalRecordsQuestion } = await import("./src/sync/localRecordsQuestion.js");
  askLocalRecordsQuestion({ localId: shopId, target: "server-shop", next: null, maxShops: null, shopCount: 1, counts: { items: 2, customers: 0, debts: 0, sales: 1, hasRecords: true } });
`;
const removed = `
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
// A short title (centred) next to the long one (from the left).
const revoked = removed.replace("removed_from_shop", "device_revoked");
const full = `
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
    return json(404, { error: "not_found" });
  };
`;

// The topmost visible sheet header: the title, Close and where they sit.
const SHEET_HEADER = `(() => {
  const bar = [...document.querySelectorAll("[data-sheet-header]")].filter((el) => el.getClientRects().length > 0).at(-1);
  if (!bar) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height }; };
  const title = bar.querySelector("h2");
  const close = bar.querySelector("button");
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const style = getComputedStyle(title);
  return {
    words: title.textContent.trim(), size: parseFloat(style.fontSize), bar: box(bar), close: box(close), closeName: close.getAttribute("aria-label"),
    closeWords: close.textContent.trim(), textLeft: Math.min(...rects.map((r) => r.left)), textRight: Math.max(...rects.map((r) => r.right)),
    cut: title.scrollWidth > title.clientWidth + 1, overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

// A card title (the old-records question, the plan limit notice): size, tag, whether it is cut, inside its box, and a Close.
const CARD = (boxSelector) => `(() => {
  const box = document.querySelector(${JSON.stringify(boxSelector)});
  const title = box?.querySelector("[data-card-title]");
  if (!title) return null;
  const range = document.createRange();
  range.selectNodeContents(title);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const b = box.getBoundingClientRect();
  return {
    words: title.textContent.trim(), tag: title.tagName, size: parseFloat(getComputedStyle(title).fontSize),
    cut: title.scrollWidth > title.clientWidth + 1, overflow: document.documentElement.scrollWidth > innerWidth,
    inside: rects.every((r) => r.left >= b.left - 0.5 && r.right <= b.right + 0.5),
    hasClose: [...document.querySelectorAll("[role=dialog] button")].some((el) => (el.getAttribute("aria-label") || "").trim() === "Close"),
    sheetHeader: !!document.querySelector("[data-sheet-header]")
  };
})()`;

function checkSheetHeader(state, at, words) {
  assert.ok(state, `${at}: the shared SheetHeader`);
  if (words instanceof RegExp) assert.match(state.words, words, `${at}: the same words`);
  else assert.equal(state.words, words, `${at}: the same words`);
  assert.equal(state.size, 20, `${at}: the title is 20px`);
  assert.equal(state.closeName, "Close", `${at}: Close has its accessible name`);
  assert.equal(state.closeWords, "", `${at}: Close shows no word`);
  assert.ok(Math.abs(state.close.width - 48) <= 0.5 && Math.abs(state.close.height - 48) <= 0.5, `${at}: Close is a 48px box (${state.close.width} x ${state.close.height})`);
  assert.ok(state.bar.right - state.close.right <= 16.5 && state.close.right <= state.bar.right + 0.5, `${at}: Close at the right`);
  assert.ok(state.textLeft - state.bar.left <= 16.5, `${at}: the title starts at the left (${state.textLeft - state.bar.left}px in)`);
  assert.ok(state.textRight <= state.close.left + 0.5, `${at}: the title stays left of Close`);
  assert.equal(state.cut, false, `${at}: the title is not cut off`);
  assert.equal(state.overflow, false, `${at}: nothing overflows`);
}

const has = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`);
const closeTop = (app) => app.evaluate(`(() => { const bar = [...document.querySelectorAll("[data-sheet-header]")].filter((el) => el.getClientRects().length > 0).at(-1); bar.querySelector("button").click(); return true; })()`);
const shoot = async (app, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}-340-${NAME}.png`, Buffer.from(data, "base64"));
};

async function openCollect(app, width, height) {
  await app.open("base", width, height);
  if (phone(width)) await app.steps(["^Owed$", "^Collect from Amoto"]);
  else {
    await waitFor(() => app.evaluate(`(() => { const b = document.querySelector('[data-side-row="PeopleWhoOweYou"]'); if (!b) return false; b.click(); return true; })()`), "the Owed side row");
    await app.click("^Collect");
  }
  await waitFor(() => has(app, "#collect-title"), `${width}px: the Collect sheet`);
  await sleep(300);
}

// The lock sheets, through the app's own start. Steps at one width.
function lockSteps(app, width) {
  const wide = !phone(width);
  const SHEET = `document.querySelector('[role="dialog"][aria-labelledby="owner-lock-title"]')`;
  const is = (expression, when) => waitFor(() => app.evaluate(expression).catch(() => false), `${width}px: ${when}`, WAIT_MS);
  const click = (selector, when = selector) => is(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.focus(); el.click(); return true; })()`, when);
  const typePin = async (id, pin) => {
    await is(`(() => { const input = document.getElementById("${id}"); if (!input || input.disabled) return false; input.focus(); return document.activeElement === input; })()`, id);
    await app.type(pin);
  };
  const lockRow = async (row) => {
    if (!wide) await app.openMenu();
    await click(wide ? `[data-side-lock="${row}"]` : `[data-account-row="${row}"]`, `the ${row} row`);
  };
  const header = async (words, name) => {
    await is(`!!document.querySelector('[role="dialog"][aria-labelledby="owner-lock-title"] ${BEFORE ? "h2" : "[data-sheet-header]"}')`, `the ${name} sheet`);
    await sleep(300);
    if (width === 340) await shoot(app, `batch11-lock-${name.toLowerCase()}`);
    if (!BEFORE) checkSheetHeader(await app.evaluate(SHEET_HEADER), `${width}px ${name}`, words);
  };
  const closeIt = async (name) => {
    if (BEFORE) await app.click("^Cancel$");
    else await closeTop(app);
    await is(`!${SHEET}`, `${name}: Close closes the sheet`);
  };
  return { is, click, typePin, lockRow, header, closeIt, SHEET };
}

test("batch 11 at 340, 800 and 1280: Collect uses the shared SheetHeader", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: LOOK_SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await openCollect(app, width, height);
      if (width === 340) await shoot(app, "batch11-collect");
      if (BEFORE) continue;
      checkSheetHeader(await app.evaluate(SHEET_HEADER), `${width}px Collect`, /^Collect from (Amoto|Kwabena Asamoah-Boateng)$/);
      await closeTop(app);
      await waitFor(async () => !(await has(app, "#collect-title")), `${width}px: Close closes the Collect sheet`);
    }
  });
});

test("batch 11 at 340, 800 and 1280: the Set, Unlock, Change and Remove lock sheets use the shared SheetHeader", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: { owner }, startUp: true }, async (app) => {
    for (const [width, height] of WIDTHS) {
      const on = lockSteps(app, width);
      await app.open("owner", width, height);
      await on.is(`!!document.querySelector('[role="radio"][aria-label="Sell by amount"]')`, "the start");
      await on.lockRow("lock");
      await on.header("Set your lock PIN", "Set");
      await on.closeIt("Set");
      await on.lockRow("lock");
      await on.typePin("owner-lock-pin", PIN);
      await on.typePin("owner-lock-pin-again", PIN);
      await app.click("^Save and lock$");
      await on.is(`!document.querySelector('[role="dialog"][aria-labelledby="owner-lock-title"]') && !!document.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "locked");
      await on.lockRow("unlock");
      await on.header("Enter your lock PIN", "Unlock");
      await on.closeIt("Unlock");
      await on.lockRow("unlock");
      await on.typePin("owner-lock-pin", PIN);
      await on.is(`!${on.SHEET} && !document.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "unlocked");
      if (!phone(width)) await on.click('[data-side-row="SettingsProfitTools"]');
      else await app.menuRow("Settings");
      await on.is(`!!document.querySelector("[data-settings-account]")`, "Settings");
      await on.click('[data-lock-pin-open="change"]');
      await on.header("Change lock PIN", "Change");
      await on.closeIt("Change");
      await on.click('[data-lock-pin-open="remove"]');
      await on.header("Remove the lock PIN? You will not be able to lock this phone.", "Remove");
      await on.closeIt("Remove");
    }
  });
});

test("batch 11 at 340, 800 and 1280: the old-records question is a card title with no Close", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { question } }, async (app) => {
    for (const [width, height] of WIDTHS) {
      await app.open("question", width, height);
      await waitFor(() => has(app, "[data-local-records-question]"), `${width}px: the question`);
      await sleep(300);
      if (width === 340) await shoot(app, "batch11-old-records");
      if (BEFORE) continue;
      const state = await app.evaluate(CARD("[data-local-records-question]"));
      assert.ok(state, `${width}px: a card title`);
      assert.equal(state.words, "This phone has records from before");
      assert.equal(state.tag, "H2");
      assert.equal(state.size, 18, `${width}px: the 18px card title`);
      assert.equal(state.hasClose, false, `${width}px: no new Close`);
      assert.equal(state.sheetHeader, false, `${width}px: no sheet header`);
      assert.equal(state.cut, false);
      assert.equal(state.inside, true);
      assert.equal(state.overflow, false, `${width}px: nothing overflows`);
    }
  });
});

test("batch 11 at 340, 800 and 1280: the access-lost screen uses the shared header, no Back", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { removed, revoked } }, async (app) => {
    for (const [seed, words] of [["removed", "You were removed from Kejetia shop"], ["revoked", "This phone was removed"]]) {
      for (const [width, height] of WIDTHS) {
        await app.open(seed, width, height);
        await waitFor(() => has(app, BEFORE ? "[data-access-lost] h1" : "[data-access-lost] [data-header-bar]"), `${width}px: the screen`);
        await sleep(300);
        if (width === 340 && seed === "removed") await shoot(app, "batch11-access-lost");
        if (BEFORE) continue;
        const state = await app.evaluate(HEADER_STATE.replace(`document.querySelector("[data-header-bar]")`, `document.querySelector("[data-access-lost] [data-header-bar]")`));
        assert.equal(state.title, words);
        assert.equal(state.size, phone(width) ? 24 : 30, `${width}px: title size`);
        // sweep_30b point U24 (24 Dec 2026): the long title and the short one both start at the left, as on a sheet.
        const at = `${width}px Access lost (${seed})`;
        assert.deepEqual([state.back, state.cut, state.overflow], [null, false, false], `${at}: no Back, not cut off, nothing overflows`);
        for (const left of state.text.lefts) assert.ok(Math.abs(left - state.bar.left) <= 1, `${at}: every line starts at the left (${left}, not ${state.bar.left})`);
      }
    }
  });
});

test("batch 11 at 340, 800 and 1280: the plan limit notice title is a card title", { skip, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { full }, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      const settings = phone(width) ? ["menu:open", "^Settings$"] : ["^Settings$"];
      await app.open("full", width, height);
      await app.steps([...settings, "Add a shop"]);
      await waitFor(() => has(app, "[data-plan-limit-notice]"), `${width}px: the notice`);
      await sleep(300);
      if (width === 340) await shoot(app, "batch11-plan-limit");
      if (BEFORE) continue;
      const state = await app.evaluate(CARD("[data-plan-limit-notice]"));
      assert.ok(state, `${width}px: a card title`);
      assert.equal(state.words, "You have reached your plan’s limit.");
      assert.equal(state.size, 18, `${width}px: the 18px card title`);
      assert.equal(state.cut, false);
      assert.equal(state.inside, true);
      assert.equal(state.overflow, false, `${width}px: nothing overflows`);
    }
  });
});
