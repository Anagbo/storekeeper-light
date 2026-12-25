import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. sweep_30b_run2 (owner, 25 Dec 2026) in real Edge at 340, 360 and 1280: the numbers on the Owed chips, the
// corners of Owed, My money without Back, and its section headings beside those of Settings. SHOTS=<folder> keeps a
// picture of each screen, and of the sale strip after a receipt that could not be sent.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const HEIGHTS = { 340: 667, 360: 740, 1280: 800 };
const WIDTHS = [340, 360, 1280];

const DAY = 86_400_000;
const SEEDS = {
  shop: `await openFreshShop();
    await setPreference("hideAmounts", false);
    const on = (days) => new Date(Date.now() + days * ${DAY}).toISOString().slice(0, 10);
    for (const [name, phone, amountPesewas, days] of [["Abena Konadu", "0244123456", 125000, -12], ["Kojo Mensah", "0208765432", 2700, 3], ["Esi Owusu", "", 900, 30]]) {
      await recordCreditSale({ name, phone, amountPesewas, dueDate: on(days), now: Date.now() - 40 * ${DAY} });
    }
    await recordCashSale({ amountPesewas: 9500 });
    await recordExpense({ amountPesewas: 3500, paidAmountPesewas: 3500, category: "transport", paidWith: "cash" });`
};

async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}
const settle = async (app) => { await sleep(350); await app.evaluate("document.fonts.ready.then(() => true)"); };
const resize = (app, width) => app.send("Emulation.setDeviceMetricsOverride", { width, height: HEIGHTS[width], deviceScaleFactor: 2, mobile: true });

// Every drawn corner of the Owed list: what it is, and its radius. The tags and the round tick have their own look, and
// the inside of the card on the right is the person's page (29/43).
const OWED = `(() => {
  const main = document.querySelector("main");
  const all = [...main.querySelectorAll("*")].filter((el) => el.getClientRects().length && !el.closest("svg") && !el.matches("[data-owed-detail] *"));
  const drawn = all.filter((el) => { const s = getComputedStyle(el); return s.borderTopLeftRadius !== "0px" && (s.borderTopWidth !== "0px" || s.backgroundColor !== "rgba(0, 0, 0, 0)") && !el.matches("[data-chip-tick], [data-status-tag]") && !el.closest("[data-party-tag]"); });
  const kind = (el) => el.matches("[data-owed-row]") ? "card" : el.matches("button, a[href]") ? "button" : el.matches("label") ? "search box" : "card";
  return {
    sideways: document.documentElement.scrollWidth - innerWidth,
    corners: drawn.map((el) => ({ kind: kind(el), what: (el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim().slice(0, 40), radius: getComputedStyle(el).borderTopLeftRadius, tag: el.tagName.toLowerCase() })),
    chips: [...main.querySelectorAll("[data-owed-filter]")].map((el) => { const n = el.querySelector("[data-count-tile-number]"); const s = n && getComputedStyle(n); return { height: el.getBoundingClientRect().height, number: s && [s.fontSize, s.fontWeight, s.lineHeight].join(" "), digits: s && [s.fontVariantNumeric, s.paddingLeft].join(" "), label: getComputedStyle(el.querySelector("[data-count-tile-label]")).fontSize }; }),
    pane: (() => { const el = main.querySelector("[data-owed-detail]"); return el && getComputedStyle(el).borderTopLeftRadius; })()
  };
})()`;
// The debts cannot be read until the next load of the page.
const NO_DEBTS_READ = `(() => { for (const read of ["getAll", "getAllRecords", "openCursor"]) { const real = IDBIndex.prototype[read]; if (real) IDBIndex.prototype[read] = function (...args) { if (this.objectStore.name === "debts") throw new Error("the debts cannot be read"); return real.apply(this, args); }; } return true; })()`;

function owedFaults(at, state) {
  const faults = [];
  if (state.sideways > 0) faults.push(`${at}: the page is ${state.sideways}px too wide`);
  for (const { kind, what, radius } of state.corners) {
    const wanted = kind === "button" ? "14px" : "20px";
    if (radius !== wanted) faults.push(`${at}: ${kind} "${what}" has ${radius}, wanted ${wanted}`);
  }
  if (state.pane && state.pane !== "20px") faults.push(`${at}: the card on the right has ${state.pane}`);
  return faults;
}

test("Owed: the chip numbers are 19px bold, chips and buttons have 14px corners, the search box and the cards 20px", { skip, timeout: 300_000 }, async (t) => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const faults = [];
    for (const width of WIDTHS) {
      await app.open("shop", width, HEIGHTS[width]);
      await app.tab("Owed");
      await waitFor(() => app.evaluate(`!!document.querySelector("main [data-count-tile-number]") && !!document.querySelector("main [data-owed-person]")`), `${width}: the people`);
      await settle(app);
      await shoot(app, `owed-${width}`);
      const listed = await app.evaluate(OWED);
      t.diagnostic(`${width}: chips ${JSON.stringify(listed.chips)}`);
      t.diagnostic(`${width}: corners ${[...new Set(listed.corners.map(({ kind, what, radius }) => `${kind} ${what} ${radius}`))].join(" | ")} | the card on the right ${listed.pane}`);
      faults.push(...owedFaults(`${width}, people`, listed));
      for (const chip of listed.chips) {
        if (chip.number !== "19px 700 28px") faults.push(`${width}: a chip number is ${chip.number}`);
        // The number of a wide chip keeps 10px beside it: the chip sizes to its words.
        if (chip.digits !== `tabular-nums ${width === 1280 ? "10px" : "0px"}`) faults.push(`${width}: the digits of a chip are ${chip.digits}`);
        if (chip.label !== "17px") faults.push(`${width}: a chip label is ${chip.label}`);
        if (chip.height < 56) faults.push(`${width}: a chip is ${chip.height}px`);
      }
      // A search with no match: the empty card, and on wide Pick a person.
      await app.evaluate(`document.querySelector("main label input").focus(), true`);
      await app.type("zzz");
      await waitFor(() => app.evaluate(`!!document.querySelector("main [data-owed-empty]")`), `${width}: the empty card`);
      faults.push(...owedFaults(`${width}, no match`, await app.evaluate(OWED)));
      await app.open("shop", width, HEIGHTS[width]);
      await app.evaluate(NO_DEBTS_READ);
      await app.tab("Owed");
      await waitFor(() => app.evaluate(`!!document.querySelector("main [role=alert]")`), `${width}: the failed load`);
      await settle(app);
      await shoot(app, `owed-failed-load-${width}`);
      const failed = await app.evaluate(OWED);
      t.diagnostic(`${width}: failed load, corners ${failed.corners.map(({ kind, what, radius }) => `${kind} ${what} ${radius}`).join(" | ")}`);
      faults.push(...owedFaults(`${width}, failed load`, failed));
    }
    assert.deepEqual(faults, []);
  });
});

const MONEY = `(() => {
  const main = document.querySelector("main");
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10, top: Math.round(r.top * 10) / 10 }; };
  const look = (el) => { const s = getComputedStyle(el); return { words: el.textContent.trim(), tag: el.tagName, size: s.fontSize, weight: s.fontWeight, colour: s.color, transform: s.textTransform, fill: s.backgroundColor, border: s.borderTopWidth, above: s.paddingTop, inCard: !!el.closest("[data-card], [data-strip-card], [data-block]") }; };
  return {
    sideways: document.documentElement.scrollWidth - innerWidth,
    back: [...main.querySelectorAll("button")].filter((el) => el.getClientRects().length && el.getAttribute("aria-label") === "Back").length,
    title: box(main.querySelector("[data-header-title]")), bar: box(main.querySelector("[data-header-bar]")), eye: box(main.querySelector("[data-header-right] button")),
    headings: [...main.querySelectorAll("[data-section-heading], [data-my-money-section] > h3")].filter((el) => el.getClientRects().length).map(look),
    cardTitles: [...new Set([...main.querySelectorAll("[data-card-title]")].map((el) => getComputedStyle(el).fontSize))]
  };
})()`;

test("My money: no Back, also in a window made wide; Hide amounts at the right; its headings are those of Settings", { skip, timeout: 300_000 }, async (t) => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const faults = [];
    const check = (what, seen, wanted) => { if (JSON.stringify(seen) !== JSON.stringify(wanted)) faults.push(`${what}: ${JSON.stringify(seen)}, wanted ${JSON.stringify(wanted)}`); };
    for (const width of WIDTHS) {
      // Opened by the tab of a phone-sized window: made wide afterwards, the page was not opened from the sidebar.
      await app.open("shop", Math.min(width, 360), HEIGHTS[360]);
      await app.tab("Money");
      await waitFor(() => app.evaluate(`!!document.querySelector("main [data-block=money-left]")`), `${width}: My money`);
      await resize(app, width);
      await settle(app);
      await shoot(app, `my-money-${width}`);
      const money = await app.evaluate(MONEY);
      t.diagnostic(`${width}: title ${JSON.stringify(money.title)}, row ${JSON.stringify(money.bar)}, eye ${JSON.stringify(money.eye)}, card titles ${money.cardTitles}`);
      check(`${width}: sideways`, money.sideways <= 0, true);
      check(`${width}: Back`, money.back, 0);
      check(`${width}: Hide amounts at the right end of the row`, money.eye?.right, money.bar.right);
      check(`${width}: the title in the middle of the row`, Math.abs((money.title.left + money.title.right) - (money.bar.left + money.bar.right)) <= 2, true);
      if (width === 1280) continue;
      check(`${width}: the headings`, money.headings.map(({ words }) => words), ["Money", "Sales", "Profit", "Owed"]);
      await app.evaluate(`document.querySelector("[data-my-money-section=Sales]")?.scrollIntoView(), true`);
      await settle(app);
      await shoot(app, `my-money-sales-${width}`);
      await app.openMenu();
      await app.click("^Settings");
      await waitFor(() => app.evaluate(`!!document.querySelector("main section [data-section-heading]")`), `${width}: Settings`);
      const settings = (await app.evaluate(MONEY)).headings[0];
      for (const heading of money.headings) check(`${width}: the look of ${heading.words}`, { ...heading, words: "" }, { ...settings, words: "" });
      check(`${width}: a Settings heading`, [settings.size, settings.transform, settings.fill, settings.inCard], ["22px", "none", "rgba(0, 0, 0, 0)", false]);
      for (const size of money.cardTitles) check(`${width}: a card title is smaller`, parseFloat(size) < 22, true);
      // The Home tab still leaves My money.
      await app.tab("Money");
      await app.tab("Home");
      await waitFor(() => app.evaluate(`!document.querySelector("main [data-block=money-left] [data-money-columns], main [data-my-money-section]")`), `${width}: Home`);
    }
    assert.deepEqual(faults, []);
  });
});

test("The sale strip after a receipt that could not be sent: Copy receipt is on the strip, as its line says", { skip, timeout: 200_000 }, async (t) => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of [340, 360]) {
      await app.open("shop", width, HEIGHTS[width]);
      await app.evaluate(`Object.defineProperty(navigator, "share", { configurable: true, value: () => Promise.reject(new Error("no share sheet")) }), window.open = () => { throw new Error("blocked"); }, true`);
      await app.sellByAmount();
      for (const control of ["^5$", "^Next · ", "^Cash$", "^Done$", "Send receipt"]) await app.click(control);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip-message] [role=alert]")`), `${width}: the failed line`);
      await settle(app);
      await shoot(app, `failed-receipt-strip-${width}`);
      const strip = await app.evaluate(`({ line: document.querySelector("[data-sale-strip-message] [role=alert]").textContent, buttons: [...document.querySelectorAll("[data-sale-strip-buttons] button")].map((el) => el.textContent.trim()), sideways: document.documentElement.scrollWidth - innerWidth })`);
      t.diagnostic(`${width}: ${JSON.stringify(strip)}`);
      assert.ok(strip.buttons.includes("Copy receipt"), `${width}: Copy receipt is on the strip`);
      assert.ok(strip.sideways <= 0, `${width}: nothing overflows`);
    }
  });
});
