import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Step 30b, the four faults the first run found (owner, 25 Dec 2026), in real Edge: the payment cards of the Collect sheet
// move nothing, the failed load of Owed on the phone and on wide, and the bottom of the sidebar on a short window.
// Every size is measured and said in the log before anything is checked.
// SWEEP30B_FOLLOWUPS_DIR=<folder> also writes the pictures, with SWEEP30B_FOLLOWUPS_TAG (before or after) in their names.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SWEEP30B_FOLLOWUPS_DIR ?? "";
const TAG = process.env.SWEEP30B_FOLLOWUPS_TAG ?? "after";

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}-${TAG}.png`), Buffer.from(data, "base64"));
}

const SEEDS = {
  owed: `
    await setPreference("posSetupCompleted", true);
    const dueDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 25000, dueDate, now: Date.now() - 9 * 86400000 });`
};

// Where the words and the icon of each payment card stand inside their card, and the card's own size.
const CARDS = `[...document.querySelectorAll("[data-collect-choices] [data-option-card]")].map((card) => {
  const r = card.getBoundingClientRect(), s = getComputedStyle(card);
  const range = document.createRange();
  range.selectNodeContents(card.querySelector("[data-option-label]"));
  const words = range.getBoundingClientRect(), icon = card.querySelector("svg").getBoundingClientRect();
  return { label: card.querySelector("[data-option-label]").textContent, pressed: card.getAttribute("aria-pressed") === "true",
    wordsLeft: words.left - r.left, wordsTop: words.top - r.top, iconLeft: icon.left - r.left, iconTop: icon.top - r.top, width: r.width, height: r.height,
    line: parseFloat(s.borderTopWidth) + Number((/0px 0px 0px (\\d+)px inset/.exec(s.boxShadow) || [0, 0])[1]), tick: !!card.querySelector("[data-option-tick]"), fill: s.backgroundColor };
})`;
const PLACES = ["wordsLeft", "wordsTop", "iconLeft", "iconTop", "width", "height"];

test("Collect at 340 and 1280px: choosing a payment card moves no word and no icon; the chosen one keeps the 2px line, the fill and the tick", { skip, timeout: 300_000 }, async () => {
  const all = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 667], [1280, 800]]) {
      await app.open("owed", width, height);
      await app.tab("Owed");
      await app.click(width < 768 ? "^Collect from Ama" : "^Collect$");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-collect-choices] [data-option-card]").length === 3`), `${width}: the payment cards`);
      for (const label of ["Cash", "MoMo", "Split payment", "Cash"]) {
        await app.evaluate(`([...document.querySelectorAll("[data-collect-choices] [data-option-card]")].find((card) => card.querySelector("[data-option-label]").textContent === ${JSON.stringify(label)}).click(), true)`);
        const cards = await waitFor(async () => { const now = await app.evaluate(CARDS); return now.find((card) => card.label === label).pressed && now; }, `${width}: ${label} chosen`);
        all.push(...cards.map((card) => ({ screen: width, ...card })));
        if (label === "MoMo") await shoot(app, `F1-collect-momo-${width}`);
      }
    }
  });
  const moves = [];
  for (const screen of [340, 1280]) for (const label of ["Cash", "MoMo", "Split payment"]) {
    const seen = all.filter((card) => card.screen === screen && card.label === label);
    assert.deepEqual([...new Set(seen.map((card) => card.pressed))].sort(), [false, true], `${screen} ${label}: seen chosen and not chosen`);
    const move = Object.fromEntries(PLACES.map((place) => [place, +(Math.max(...seen.map((card) => card[place])) - Math.min(...seen.map((card) => card[place]))).toFixed(2)]));
    console.log(`F1 | ${screen} | ${label} | ${JSON.stringify(move)}`);
    moves.push({ at: `${screen} ${label}`, most: Math.max(...Object.values(move)) });
  }
  assert.deepEqual(moves.filter(({ most }) => most > 0), [], "nothing moves");
  for (const card of all) {
    assert.deepEqual([card.line, card.tick], card.pressed ? [2, true] : [1, false], `${card.screen} ${card.label}: the line and the tick`);
    assert.equal(card.fill === "rgb(255, 255, 255)", !card.pressed, `${card.screen} ${card.label}: the fill`);
  }
});

// The phone's own index of the debts refuses to be read, until window.__debtsBack().
const NO_DEBTS = `(() => {
  const kept = {};
  for (const read of ["getAll", "getAllRecords", "openCursor"]) {
    const real = IDBIndex.prototype[read];
    if (!real) continue;
    kept[read] = real;
    IDBIndex.prototype[read] = function (...args) { if (this.objectStore.name === "debts") throw new Error("the debts cannot be read"); return real.apply(this, args); };
  }
  window.__debtsBack = () => { Object.assign(IDBIndex.prototype, kept); return true; };
  return true;
})()`;
async function failedOwed(app, width, height) {
  await app.open("owed", width, height);
  await app.evaluate(NO_DEBTS);
  await app.tab("Owed");
  await waitFor(() => app.evaluate(`!!document.querySelector("main section[role=alert]")`), `${width}: the card of the failed load`);
  await sleep(200);
}

for (const [width, height] of [[340, 667], [1280, 800]]) test(`Owed at ${width}px, a failed load: its card has the corner of the other cards; Retry brings the list back`, { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await failedOwed(app, width, height);
    await shoot(app, `F2-owed-failed-load-${width}`);
    const corners = await app.evaluate(`["main section[role=alert]", "main [data-owed-summary]"].map((one) => getComputedStyle(document.querySelector(one)).borderTopLeftRadius)`);
    console.log(`F2 | ${width} | failed-load card ${corners[0]}, summary card ${corners[1]}`);
    await app.evaluate("window.__debtsBack()");
    await app.click("^Retry$");
    await waitFor(() => app.evaluate(`document.querySelectorAll("[data-owed-person]").length === 1 && !document.querySelector("main section[role=alert]")`), "the list again");
    assert.deepEqual(corners, ["20px", "20px"]);
  });
});

test("wide Owed at 1024 and 1280px, a failed load: no empty card on the right; the person is there once the load works", { skip, timeout: 300_000 }, async () => {
  const boxes = [];
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[1024, 768], [1280, 800]]) {
      await failedOwed(app, width, height);
      await shoot(app, `F3-owed-failed-load-${width}`);
      boxes.push(await app.evaluate(`document.querySelectorAll("[data-owed-detail]").length`));
      console.log(`F3 | ${width} | cards on the right while the load failed: ${boxes.at(-1)}`);
      await app.evaluate("window.__debtsBack()");
      await app.click("^Retry$");
      await waitFor(() => app.evaluate(`document.querySelector("[data-owed-detail]")?.getAttribute("aria-label") === "Ama Boateng"`), `${width}: the person on the right`);
      await sleep(200);
      await shoot(app, `F3-owed-after-retry-${width}`);
    }
  });
  assert.deepEqual(boxes, [0, 0]);
});

// The sidebar: a signed-in owner, with a fake server. sync "down": the server cannot be reached.
const SIGNED_IN = ({ two = false, sync = "" } = {}) => `
  localStorage.clear(); sessionStorage.clear();
  const shopId = await openFreshShop();
  const { appDb } = await import("./src/db/appDb.js");
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Ama’s Provision Store");
  const shopIds = [shopId${two ? `, (await shops.createShop("Adum shop")).id` : ""}];
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds, phone: "+233244123456", name: "Ama Mensah" });
  await rememberShopAccounts(shopIds, { userId: "u-1", role: "owner" }, { replace: true });
  await (await import("./src/sync/connection.js")).rememberConnectedShops(shopIds);
  await (await import("./src/sync/auth.js")).setApiUrl("http://fake.test");
  sessionStorage.setItem("fakeServer", JSON.stringify({ shopIds, sync: ${JSON.stringify(sync)} }));
  await db.outbox.clear();`;
const SIDE_SEEDS = {
  online: SIGNED_IN(),
  bothwarnings: `${SIGNED_IN({ sync: "down" })}
  await recordCashSale({ amountPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`,
  notsent: `${SIGNED_IN({ two: true })}
  await db.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });`
};
const EACH_LOAD = `
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    if (!String(url).startsWith("http://fake.test")) return realFetch(url, init);
    const { shopIds, sync } = JSON.parse(sessionStorage.getItem("fakeServer"));
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const path = new URL(url).pathname;
    if (path.endsWith("/auth/refresh")) return json(200, { accessToken: "a", accessExpiresAt: Date.now() + 9e5, refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", name: "Ama Mensah", shopIds });
    if (sync === "down" && path.includes("/sync")) throw new TypeError("Failed to fetch");
    return json(404, { error: "not_found" });
  };`;
// hidden: how many px of a part are out of sight, below the rows' own scroll area or below the window.
const SIDE = `(() => {
  const nav = document.querySelector("[data-side-nav]"), scroller = nav.querySelector("[data-side-scroll]");
  scroller.scrollTop = 0;
  const hidden = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return +Math.max(0, r.bottom - (scroller.contains(el) ? Math.min(innerHeight, scroller.getBoundingClientRect().bottom) : innerHeight)).toFixed(1); };
  const out = {
    mode: nav.getAttribute("data-side-nav"),
    status: hidden(nav.querySelector("[data-side-status]").closest("[role=status]")),
    chip: hidden(nav.querySelector("[data-sync-chip]")),
    account: hidden(nav.querySelector("[data-menu-account-action=sign-out]")),
    rowsScrollBy: scroller.scrollHeight - scroller.clientHeight,
    words: nav.querySelector("[data-side-status]").closest("[role=status]").getAttribute("aria-label"),
    statusTop: +nav.querySelector("[data-side-status]").closest("[role=status]").getBoundingClientRect().top.toFixed(1),
    sideways: nav.scrollWidth > nav.clientWidth || scroller.scrollWidth > scroller.clientWidth
  };
  scroller.scrollTop = scroller.scrollHeight;
  const area = scroller.getBoundingClientRect(), last = [...scroller.querySelectorAll("[data-side-row], [data-side-lock]")].at(-1).getBoundingClientRect();
  out.lastRowReached = last.top >= area.top - 0.5 && last.bottom <= area.bottom + 0.5;
  scroller.scrollTop = 0;
  return out;
})()`;
// The last one is a window where everything fits: the parts stand where they stood.
const WINDOWS = [[1280, 640], [1280, 620], [1366, 657], [1024, 640], [768, 640], [1280, 800]];

test("the sidebar on short windows: the status lines, the badge and the account row are always whole; the rows above them scroll", { skip, timeout: 300_000 }, async () => {
  const seen = [];
  await withEdgeApp({ seeds: SIDE_SEEDS, env: ENV, startUp: true, eachLoad: EACH_LOAD }, async (app) => {
    for (const [state, chip, words] of [["online", null, "Online"], ["bothwarnings", "waiting", "Can’t reach the server"], ["notsent", "notSent", "Online"]]) {
      await app.open(state, 1280, 800);
      await waitFor(() => app.evaluate(`(() => {
        const nav = document.querySelector("[data-side-nav]");
        return !!nav?.querySelector("[data-menu-account-action=sign-out]") && nav.querySelector("[data-side-status]").closest("[role=status]").getAttribute("aria-label").startsWith(${JSON.stringify(words)}) && ${chip ? `!!nav.querySelector("[data-sync-chip=${chip}]")` : `!nav.querySelector("[data-sync-chip]")`};
      })()`), `${state}: the bottom of the sidebar`);
      for (const [width, height] of WINDOWS) {
        await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(350);
        const now = await app.evaluate(SIDE);
        seen.push({ at: `${state} ${width}x${height}`, ...now });
        console.log(`F4 | ${state} ${width}x${height} | ${JSON.stringify(now)}`);
        await shoot(app, `F4-${state}-${width}x${height}`);
      }
    }
  });
  assert.equal(seen.length, 18);
  for (const one of seen) {
    assert.deepEqual([one.status, one.chip ?? 0, one.account], [0, 0, 0], `${one.at}: nothing of the bottom is hidden (${JSON.stringify(one)})`);
    assert.equal(one.lastRowReached, true, `${one.at}: the last row can be scrolled to`);
    assert.equal(one.sideways, false, `${one.at}: nothing scrolls sideways`);
  }
});
