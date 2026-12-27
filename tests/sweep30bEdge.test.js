import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.sweep_30b (the shared looks, run S1) in real Edge at 340 and 1280px: the outline of white buttons, chips
// that do not move, 48px controls, one green button, dialog buttons, the recovery code and a large amount in one piece,
// Settings drawn in one go, and the remembered palette at the start.
// SWEEP30B_SHOTS_DIR=<folder> also writes the pictures (340, 360 and 1280).
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.SWEEP30B_SHOTS_DIR ?? "";
const SIZES = [[340, 667], [1280, 800]];
const ALL = JSON.parse(readFileSync(new URL("./fixtures/contract/capabilities.json", import.meta.url), "utf8")).capabilities;
const BIG = 123456700;

// A signed-in owner whose plan has everything, so Settings has every row it can have.
const SHOP = `
  const shopId = await openFreshShop();
  const shops = await import("./src/db/shops.js");
  await shops.saveShopName("Ama’s Provision Store");
  await shops.updateShopFields({ address: "Makola, Accra", phone: "0244123456" });
  await setPreference("hideAmounts", false);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  const { appDb } = await import("./src/db/appDb.js");
  const plan = { capabilities: ${JSON.stringify(ALL)}, limits: {}, planCapabilities: ${JSON.stringify(ALL)}, planId: "any" };
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 9e8, userId: "owner-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama Mensah", ...plan });
  await rememberShopAccounts([shopId], { userId: "owner-1", role: "owner", ...plan }, { replace: true });
  await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);
  const DAY = 86400000;
  const day = (offset) => { const d = new Date(Date.now() + offset * DAY); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };`;
const RECORDS = `
  const { recordStockArrived } = await import("./src/db/stock.js");
  const bread = await createProduct({ name: "Bread", pricePesewas: 1500, costPricePesewas: 1200, stock: { trackStock: true, unit: "piece", lowStockAtMilli: 2000, countedQuantityMilli: null } });
  await createProduct({ name: "Sugar", pricePesewas: 1800 });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 10000, unitCostPesewas: 1200 }], now: Date.now() - DAY });
  await recordCashSale({ amountPesewas: 1500, saleItems: [{ productId: bread.id, name: "Bread", unit: "piece", quantityMilli: 1000, unitPricePesewas: 1500, total_amount: 1500 }] });
  await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: ${BIG}, dueDate: day(-3), creditReason: "Generator", now: Date.now() - 9 * DAY });
  await recordCreditSale({ name: "Yaw Darko", amountPesewas: 6750, dueDate: day(12), now: Date.now() - DAY });
  await recordExpense({ amountPesewas: 185000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale", phone: "0244999888" }, payBy: day(-4), paidWith: "cash", now: Date.now() - 20 * DAY });
  await recordExpense({ amountPesewas: 96000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Makola Rice Traders" }, payBy: day(2), paidWith: "cash", now: Date.now() - 5 * DAY });`;
const SEEDS = {
  shop: `${SHOP}${RECORDS}`,
  code: SHOP,
  teal: `${SHOP}${RECORDS} await db.shop.update(shopId, { appPalette: "teal" });`
};

// The page's own clock of what is drawn. Settings: every state of the page from its title on.
const EACH_LOAD = `
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => (/^https?:\\/\\/127\\.0\\.0\\.1/.test(String(url)) || !/^http/.test(String(url)) ? realFetch(url, init) : new Response("{}", { status: 404 }));
  window.__settings = [];
  let tapped = 0;
  document.addEventListener("click", () => { tapped = performance.now(); }, true);
  const settingsState = () => {
    const title = [...document.querySelectorAll("main h1")].find((h) => h.textContent.trim() === "Settings");
    if (!title) return null;
    const main = title.closest("main");
    const controls = [...main.querySelectorAll("button, input, h2")].map((el) => (el.id || el.getAttribute("aria-label") || el.textContent.trim()) + (el.matches("[type=checkbox]") ? (el.checked ? " on" : " off") : "") + (el.disabled ? " off" : "") + (el.matches("input:not([type=checkbox])") ? "=" + el.value : ""));
    return { words: main.innerText.replace(/\\s+/g, " ").trim(), controls: controls.join("|"), rows: main.querySelectorAll("input, h2").length };
  };
  let lastSettings = "";
  const seeSettings = (painted) => {
    const now = settingsState();
    if (!now) { lastSettings = ""; return; }
    const key = JSON.stringify(now);
    if (key !== lastSettings) { lastSettings = key; window.__settings.push({ ...now, ms: Math.round(performance.now() - tapped), frames: 0 }); }
    if (painted) window.__settings.at(-1).frames += 1;
  };
  new MutationObserver(() => seeSettings(false)).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  const eachFrame = () => { seeSettings(true); requestAnimationFrame(eachFrame); };
  requestAnimationFrame(eachFrame);
  if (new URLSearchParams(location.search).get("case") === "code") {
    const flow = await import("./src/sync/signInFlow.js");
    flow.holdRecoveryCode("K7MQ-4XPD-9TWE");
    flow.setStartRoute("RecoveryCode");
  }
`;

const inApp = (work, more = {}) => withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: EACH_LOAD, ...more }, work);

async function openSettings(app, width) {
  if (width < 768) await app.steps(["menu:open", "^Settings"]);
  else await app.click("^Settings$");
}

// The buttons and fields of the topmost dialog, or of the page: the size of what a finger can hit, the computed line and fill.
const PAGE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]");
  const dialog = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter(shown).at(-1);
  const scope = dialog ?? document;
  const fill = (name) => { const el = document.createElement("i"); el.className = name; document.body.append(el); const colour = getComputedStyle(el).backgroundColor; el.remove(); return colour; };
  const GREEN = [fill("bg-primary"), fill("bg-primary-alt")];
  const controls = [...scope.querySelectorAll("button, a[href], input, select, textarea")].filter(shown).map((el) => {
    // A checkbox is as big as its row (the label).
    const target = el.matches("[type=checkbox], [type=radio]") ? el.closest("label") ?? el : el;
    const box = target.getBoundingClientRect(), style = getComputedStyle(el);
    // A field drawn inside a frame (₵, the search glass) is as big as the frame.
    const frame = el.matches("input") && style.borderTopWidth === "0px" && el.parentElement.getBoundingClientRect().height > box.height ? el.parentElement.getBoundingClientRect() : box;
    return {
      name: (el.getAttribute("aria-label") || el.textContent.trim() || el.id || el.type).replace(/\\s+/g, " ").slice(0, 60), button: el.matches("button, a"), disabled: el.disabled === true,
      width: frame.width, height: frame.height, left: box.left, right: box.right, line: parseFloat(style.borderTopWidth), lineColour: style.borderTopColor, fill: style.backgroundColor,
      green: GREEN.includes(style.backgroundColor) && !!el.closest("main, [role=dialog], [role=alertdialog]") && el.matches("button, a")
    };
  });
  const inner = dialog && (() => { const panel = dialog.matches("[data-wide-dialog]") ? dialog : dialog.querySelector("form") ?? dialog; const s = getComputedStyle(panel); return panel.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); })();
  const main = document.querySelector("main");
  return { dialog: !!dialog, inner, controls, title: (dialog?.querySelector("h1, h2") ?? document.querySelector("main h1"))?.textContent.trim() ?? "", overflow: document.documentElement.scrollWidth > innerWidth || (main ? main.scrollWidth > main.clientWidth + 1 : false) };
})()`;

// Chooses each chip that is not chosen: how far its words and its box moved, against the chip's own corner.
const CHOOSE = (chips) => `(async () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const list = () => [...document.querySelectorAll(${JSON.stringify(chips)})].filter((el) => el.getClientRects().length && !el.disabled);
  const words = (el) => { const range = document.createRange(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node = walk.nextNode(); while (node && !node.textContent.trim()) node = walk.nextNode(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
  const said = [];
  for (let i = 0; i < list().length; i += 1) {
    const chip = list()[i];
    if (chip.getAttribute("aria-pressed") === "true") continue;
    const at = (el) => { const w = words(el), b = el.getBoundingClientRect(); return { x: w.left - b.left, y: w.top - b.top, width: b.width, height: b.height }; };
    const before = at(chip);
    chip.click();
    await wait(250);
    const now = list()[i];
    if (!now) break;
    const after = at(now);
    // The tick against the letters as they are drawn (the box of a line of text is taller than its letters).
    const tick = now.querySelector("[data-chip-tick]")?.getBoundingClientRect(), line = words(now), style = getComputedStyle(now);
    const pen = document.createElement("canvas").getContext("2d");
    pen.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
    const letters = pen.measureText(now.textContent.trim());
    const lettersTop = line.top + letters.fontBoundingBoxAscent - letters.actualBoundingBoxAscent;
    said.push({ name: now.textContent.trim(), chosen: now.getAttribute("aria-pressed") === "true", tick: !!tick, tickOnLetters: !!tick && tick.left < line.right && tick.bottom > lettersTop, moved: Math.max(...Object.keys(before).map((key) => Math.abs(after[key] - before[key]))) });
  }
  return said;
})()`;

const GREY_300 = "rgb(203, 213, 225)", GREY_400 = "rgb(148, 163, 184)", WHITE = "rgb(255, 255, 255)";

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

// Each screen from a fresh start, by its number: how a person gets there.
const open = {
  settings: async (app, wide) => { await openSettings(app, wide ? 1280 : 340); await waitFor(() => app.evaluate(`!!document.getElementById("settings-profit")`), "47"); },
  home: async (app) => { await app.toHome(); await app.shows("^Collect"); },
  today: async (app) => { await app.toHome(); await app.click("^Today’s transactions"); await waitFor(() => app.evaluate(`document.querySelectorAll("main [data-chip]").length >= 5`), "24's filters"); },
  owed: (app) => app.tab("Owed"),
  person: async (app, wide) => { await app.tab("Owed"); await app.click(wide ? "Ama Boateng" : "^Open Ama Boateng"); await app.shows("Edit contact"); await sleep(300); },
  collect: async (app, wide) => { await open.person(app, wide); await app.click("^Collect"); },
  money: async (app) => { await app.tab("Money"); await app.shows("^See list|You owe"); },
  suppliers: async (app) => { await app.tab("Money"); await app.click("See list|^You owe"); await app.shows("^Pay Kofi"); },
  spent: async (app) => { await app.toHome(); await app.click("^Money spent"); },
  split: async (app) => { await app.steps(["sell:amount", "^5$", "^Next · ", "^Split payment$", "^Next$"]); },
  customerSends: async (app) => { await app.steps(["sell:amount", "^5$", "^Next · "]); await app.click("^MoMo$"); await sleep(150); await app.click("^Next$"); await sleep(300); await app.click("Customer sends to my number"); await app.shows("Copy number"); },
  reasons: async (app) => { await app.steps(["sell:amount", "^5$", "^Next · "]); await app.click("^Owe$"); await sleep(150); await app.click("^Next$"); await sleep(500); await app.click("Yaw Darko"); await app.click("^Next"); await sleep(500); },
  delivery: async (app) => { await app.tab("Items"); await app.click("^Bread"); await app.click("^Deliveries$"); await waitFor(() => app.evaluate(`(() => { const el = document.querySelector("[data-correct-delivery]"); el?.click(); return !!el; })()`), "Correct"); await sleep(300); }
};
async function go(app, name, width, height) {
  await app.open("shop", width, height);
  await open[name](app, width >= 768);
  await sleep(300);
  return app.evaluate(PAGE);
}

for (const [width, height] of SIZES) {
  test(`the shared looks at ${width}px: outlines, 48px controls, one green button, dialog buttons, a large amount`, { skip, timeout: 300_000 }, async () => {
    await inApp(async (app) => {
      const wide = width >= 768;
      const outlined = new Set();
      for (const name of ["settings", "home", "today", "person", "money", "suppliers", "split", "customerSends", "reasons"]) {
        const m = await go(app, name, width, height);
        const at = `${width}px ${name} (${m.title})`;
        await shoot(app, `${name}-${width}`);
        assert.ok(m.controls.length > 2, `${at}: its controls were found`);
        assert.equal(m.overflow, false, `${at}: no sideways scroll`);
        // Point 1.
        for (const c of m.controls.filter((one) => one.button && one.line > 0 && one.fill === WHITE)) {
          assert.notEqual(c.lineColour, GREY_300, `${at}: "${c.name}" has the old pale outline`);
          if (c.lineColour === GREY_400) outlined.add(name);
        }
        // Point 45.
        assert.deepEqual(m.controls.filter((c) => c.height < 47.5 || c.width < 47.5).map((c) => `${c.name} ${c.width.toFixed(1)}x${c.height.toFixed(1)}`), [], `${at}: every control is 48px or more`);
        // Point 41: the person page and the suppliers on both, Home on wide.
        const green = m.controls.filter((c) => c.green && !c.disabled).map((c) => c.name);
        if (name === "person") assert.equal(green.length, 1, `${at}: Collect is the one green button (${green})`);
        if (name === "suppliers") assert.deepEqual(green, [], `${at}: every Pay is outlined`);
        if (name === "home" && wide) assert.ok(green.length <= 1 && !green.some((words) => /Collect/.test(words)), `${at}: at most one green button, never Collect (${green})`);
        if (name === "person") {
          const amount = await app.evaluate(`(() => { const el = [...document.querySelectorAll("main *")].find((node) => !node.children.length && node.textContent.trim() === "₵1,234,567.00" && node.getClientRects().length); if (!el) return null; const range = document.createRange(); range.selectNodeContents(el); const ink = range.getBoundingClientRect(); let cut = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline"; for (let up = el; up && up.matches("main *"); up = up.parentElement) { const box = up.getBoundingClientRect(); if (getComputedStyle(up).overflowX !== "visible" && (ink.right > box.right + 0.5 || ink.left < box.left - 0.5)) cut = true; } return { cut, left: ink.left, right: ink.right, size: getComputedStyle(el).fontSize }; })()`);
          assert.ok(amount, `${at}: ₵1,234,567.00 is there`);
          assert.ok(!amount.cut && amount.left >= 0 && amount.right <= width, `${at}: the amount is whole (${JSON.stringify(amount)})`);
        }
      }
      assert.ok(outlined.size >= 4, `the #94A3B8 outline is on most screens (${[...outlined]})`);
      if (wide) {
        // Point 33: 25 and 40.
        // sheet_no_back: a form dialog (Correct this delivery) has no Cancel and its Save is 160 to 240px.
        for (const [name, words] of [["collect", [/^(Received|Next)/]], ["delivery", [/^Save/]]]) {
          const m = await go(app, name, width, height);
          await shoot(app, `${name}-${width}`);
          assert.ok(m.dialog, `${name}: a dialog`);
          const found = words.map((re) => m.controls.find((c) => c.button && re.test(c.name)));
          for (const [index, button] of found.entries()) {
            assert.ok(button, `${name}: ${words[index]} in ${m.controls.map((c) => c.name)}`);
            if (name === "delivery") assert.ok(button.width >= 160 && button.width <= 240.5, `${name}: "${button.name}" is 160 to 240px (${button.width})`);
            else assert.ok(Math.abs(button.width - m.inner) <= 1, `${name}: "${button.name}" is as wide as the dialog (${button.width} of ${m.inner})`);
          }
          if (name === "delivery") assert.ok(!m.controls.some((c) => c.button && c.name === "Cancel"), `${name}: no Cancel`);
        }
      }
    });
  });

  test(`the words of a chip do not move when it is chosen, at ${width}px`, { skip, timeout: 300_000 }, async () => {
    await inApp(async (app) => {
      for (const [name, chips] of [["spent", "main [data-chip]"], ["money", "main [data-periods] button"], ["reasons", "main [data-chip]"]]) {
        await go(app, name, width, height);
        const moves = await app.evaluate(CHOOSE(chips));
        await shoot(app, `chosen-chips-${name}-${width}`);
        assert.ok(moves.length >= 2 && moves.some((chip) => chip.chosen), `${name}: chips were chosen (${JSON.stringify(moves)})`);
        for (const chip of moves) {
          assert.ok(chip.moved < 0.1, `${width}px ${name}: "${chip.name}" moved ${chip.moved}px`);
          assert.equal(chip.tick, chip.chosen, `${width}px ${name}: "${chip.name}" has its tick`);
          assert.equal(chip.tickOnLetters, false, `${width}px ${name}: the tick is on the letters of "${chip.name}"`);
        }
      }
    });
  });
}

test("the amber band is 28px to look at and 48px to tap", { skip, timeout: 300_000 }, async () => {
  await inApp(async (app) => {
    await app.open("shop", 340, 667);
    await app.toHome();
    await app.send("Network.enable");
    await app.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sync-strip]")`), "the band");
    await shoot(app, "amber-band-340");
    const band = await app.evaluate(`(() => { const band = document.querySelector("[data-sync-strip]"), box = band.getBoundingClientRect(); let tall = 0; for (let y = box.top - 30; y < box.bottom + 40; y += 0.5) if (document.elementFromPoint(170, y) === band || band.contains(document.elementFromPoint(170, y))) tall += 0.5; return { height: box.height, tall }; })()`);
    assert.equal(band.height, 28);
    assert.ok(band.tall >= 47.5, `the tap area is ${band.tall}px`);
  });
});

// The pictures of the changed screens (SWEEP30B_SHOTS_DIR), for the report: 340, 360 and 1280.
const PICTURES = {
  ...open,
  "settings-end": async (app, wide) => { await open.settings(app, wide); await app.evaluate(`(document.querySelector("[data-settings-detail]") ?? document.querySelector("[data-page-area]")).scrollTo(0, 99999), true`); },
  "home-end": async (app) => { await open.home(app); await app.evaluate(`document.querySelector("[data-page-area]").scrollTo(0, 99999), true`); },
  "money-chosen": async (app) => { await app.tab("Money"); await app.click("^This month$"); },
  "profit-details": async (app) => { await app.tab("Money"); await app.click("^This month$"); await sleep(400); await app.click("^Profit counts "); },
  "other-dates": async (app) => { await app.tab("Money"); await app.click("^Other dates$"); },
  "pay-supplier": async (app) => { await open.suppliers(app); await app.click("^Pay Kofi"); },
  "edit-contact": async (app, wide) => { await open.person(app, wide); await app.click("^Edit contact"); },
  "spent-chosen": async (app) => { await open.spent(app); await app.shows(" Transport$"); await app.evaluate(`[...document.querySelectorAll("main [data-chip]")].filter((el) => el.getClientRects().length)[1].click(), true`); },
  items: (app) => app.tab("Items"),
  "count-stock": async (app) => { await app.tab("Items"); await app.click("^Count stock$"); },
  "stock-arrived": async (app) => { await app.tab("Items"); await app.click("^Stock arrived$"); await sleep(300); await app.click("^Bread"); },
  "account-sheet": (app) => (app.wide ? undefined : app.openMenu()),
  "sign-out-question": async (app, wide) => { await open.settings(app, wide); await app.click("^Sign out$"); },
  backup: async (app, wide) => { await open.settings(app, wide); await app.click("^Backup and restore"); }
};
for (const [width, height] of [...SIZES, [360, 740]]) {
  test(`pictures at ${width}px`, { skip: SHOTS ? skip : "set SWEEP30B_SHOTS_DIR to take the pictures", timeout: 300_000 }, async (t) => {
    await inApp(async (app) => {
      for (const [name, walk] of Object.entries(PICTURES)) {
        await app.open("shop", width, height);
        app.wide = width >= 768;
        try {
          await walk(app, width >= 768);
          await sleep(500);
        } catch (error) {
          t.diagnostic(`${name} at ${width}: ${error.message}`);
        }
        await shoot(app, `${name}-${width}`);
      }
    });
  });
}

test("the recovery code is on one line at 340px", { skip, timeout: 300_000 }, async () => {
  await inApp(async (app) => {
    for (const width of [340, 360, 1280]) {
      await app.open("code", width, width < 768 ? 667 : 800);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-recovery-code]")`), "76");
      await sleep(300);
      await shoot(app, `recovery-code-${width}`);
      const code = await app.evaluate(`(() => { const tile = document.querySelector("[data-recovery-code]"); const range = document.createRange(); range.selectNodeContents(tile.firstElementChild); const ink = range.getBoundingClientRect(), box = tile.getBoundingClientRect(); return { words: tile.textContent, lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, inside: ink.left >= box.left && ink.right <= box.right }; })()`);
      assert.deepEqual(code, { words: "K7MQ-4XPD-9TWE", lines: 1, inside: true }, `${width}px`);
    }
  });
});

// On the real production build: every frame of a start, with the palette it is painted in and how many coloured parts it shows.
const COLOURS = `(() => {
  window.__colours = [];
  const SHOWN = "[class*=bg-primary], [class*=text-primary], [class*=border-primary], [class*=bg-light], [class*=text-accent], [class*=border-accent], [class*=text-on-light]";
  const look = () => {
    const root = document.documentElement;
    if (root && document.body) {
      const now = { palette: root.style.getPropertyValue("--color-primary-ink").trim() ? "shop" : "build", coloured: [...document.querySelectorAll(SHOWN)].filter((el) => el.getClientRects().length).length, app: !!document.querySelector("[data-tab-bar]") };
      const last = window.__colours.at(-1);
      if (last && JSON.stringify(last.now) === JSON.stringify(now)) last.frames += 1;
      else window.__colours.push({ ms: Math.round(performance.now()), frames: 1, now });
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

test("the start paints the remembered palette from its first frame (cold, app kept, reload; also on a slow phone)", { skip, timeout: 300_000 }, async (t) => {
  const { buildApp, createSite, WORKER_READY } = await import("./helpers/builtApp.js");
  const site = createSite(await buildApp());
  await withEdgeApp({ seeds: SEEDS, site }, async (app) => {
    await app.open("teal", 340, 667);
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: COLOURS });
    // The build's colours on parts that are drawn, before the shop's (Teal).
    const wrongFrames = async (how) => {
      const frames = await waitFor(async () => {
        const all = await app.evaluate("window.__colours ?? []").catch(() => []);
        return all.at(-1)?.now.palette === "shop" && all.at(-1).now.app && all;
      }, `${how}: the shop's colours`, 30_000);
      const wrong = frames.filter(({ now }) => now.coloured > 0 && now.palette === "build");
      const right = frames.find(({ now }) => now.palette === "shop");
      const count = wrong.reduce((sum, one) => sum + one.frames, 0);
      t.diagnostic(`${how}: the build's colours for ${wrong.length ? right.ms - wrong[0].ms : 0} ms, ${count} frame(s)`);
      return count;
    };
    await app.visit();
    await wrongFrames("the very first start, nothing remembered");
    assert.equal(await app.evaluate(`localStorage.getItem("shop.palette")`), "teal", "only the palette's name is remembered");
    for (const slower of [1, 4]) {
      for (const time of [1, 2]) {
        const at = (how) => `${how}, ${slower}x slower, start ${time}`;
        // A frame before the app's script has run is an empty page: it has no coloured part and does not count.
        const check = async (how) => assert.equal(await wrongFrames(at(how)), 0, `${at(how)}: no frame with a part in the build's colours`);
        await app.forgetApp();
        await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
        await app.visit();
        await check("cold start");
        await app.evaluate(WORKER_READY);
        await app.visit();
        await check("start with the app kept");
        await app.evaluate("window.__colours = undefined, true");
        await app.send("Page.reload");
        await check("reload");
        await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      }
    }
  });
});

test("47 is drawn in one go: its title, then every row at once, at 340 and 1280 and on a slow phone", { skip, timeout: 300_000 }, async (t) => {
  await inApp(async (app) => {
    for (const [width, height] of SIZES) {
      for (const slower of [1, 4]) {
        for (const opening of [1, 2, 3]) {
          await app.open("shop", width, height);
          await app.send("Emulation.setCPUThrottlingRate", { rate: slower });
          await openSettings(app, width);
          await waitFor(() => app.evaluate("window.__settings.at(-1)?.rows > 4"), `${width}: Settings`);
          await sleep(900);
          const states = await app.evaluate("window.__settings");
          await app.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          const withRows = states.filter((state) => state.rows > 0);
          const at = `${width}px, ${slower}x slower, opening ${opening}`;
          t.diagnostic(`${at}: title ${states[0].ms} ms, rows ${withRows[0].ms} ms, last change ${states.at(-1).ms} ms, ${withRows.length} state(s) with rows`);
          for (const id of ["settings-profit", "settings-require-items", "settings-colours", "settings-export-look", "Sign out"]) assert.ok(withRows.at(-1).controls.includes(id), `${at}: ${id} is there`);
          assert.equal(withRows.length, 1, `${at}: no row comes late or changes\n${withRows.map((state) => `${state.ms} ms ${state.controls}`).join("\n")}`);
        }
      }
    }
  });
});
