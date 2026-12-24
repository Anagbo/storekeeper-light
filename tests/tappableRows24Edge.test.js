import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// layout_v2 point 11 (V2-4) TAPPABLE ROWS ON 24, real Edge at 340x667 and 360x740 (phone only): the row of a cash
// sale, a merchant-confirmed MoMo sale or a Cash + MoMo split is one button, the whole row, 56px or taller, white
// with the 1px #94A3B8 line and no chevron; it opens 30 in view mode (no New sale) and Back returns to 24 where
// it was scrolled. Every other row (credit, part payment, money spent) looks as today and is not a button.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740]];
const SHOTS = process.env.STRIP_SHOTS || "";
const MINUTE = 60_000;
// Today: ten cash sales, a merchant-confirmed MoMo sale, a Cash + MoMo split, a credit sale, a part payment and
// money spent, one after the other in the last 40 minutes (enough rows to scroll at 340x667). Until 00:40 the part of
// those minutes that is today: 40 minutes before now would be yesterday.
const DAY = `
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  const start = Math.max(new Date().setHours(0, 0, 0, 0), Date.now() - 40 * ${MINUTE});
  const step = Math.floor((Date.now() - start) / 40);
  for (let i = 0; i < 10; i += 1) await recordCashSale({ amountPesewas: 500 + i * 100, now: start + i * step });
  await recordCashSale({ amountPesewas: 600, cashReceivedPesewas: 0, momoReceivedPesewas: 600, parts: [{ paymentMethod: "momo", amountPesewas: 600, verification: "merchant_confirmed" }], now: start + 11 * step });
  await recordCashSale({ amountPesewas: 1000, cashReceivedPesewas: 400, momoReceivedPesewas: 600, parts: [{ paymentMethod: "cash", amountPesewas: 400 }, { paymentMethod: "momo", amountPesewas: 600, verification: "merchant_confirmed" }], now: start + 12 * step });
  await recordCreditSale({ name: "Juju", amountPesewas: 900, now: start + 13 * step });
  await recordCreditSale({ name: "Ama", amountPesewas: 1200, initialPaymentPesewas: 200, paymentMethod: "cash", now: start + 14 * step });
  await recordExpense({ amountPesewas: 300, paidAmountPesewas: 300, category: "transport", paidWith: "cash", now: start + 15 * step });`;
// Run on every load, before the app draws: the page's clock starts at 00:05 today and goes on from there.
const AT_FIVE_PAST_MIDNIGHT = `
  const RealDate = Date;
  const shift = new RealDate().setHours(0, 5, 0, 0) - RealDate.now();
  window.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
    static now() { return RealDate.now() + shift; }
  };`;
// A salesperson's phone: the owner's sale and money spent before, the salesperson's own sale today.
const SELLER = `
  const shopId = await openFreshShop();
  await createProduct({ name: "Bread", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 4400, now: Date.now() - 86400000 });
  await recordExpense({ amountPesewas: 300, paidAmountPesewas: 300, category: "transport", paidWith: "cash" });
  await becomeRole(shopId, "salesperson");
  await recordCashSale({ amountPesewas: 1100 });`;
const SEEDS = { day: DAY, seller: SELLER };

const ROWS = `(() => {
  const look = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { height: r.height, top: r.top, bottom: r.bottom, bg: cs.backgroundColor, border: cs.borderTopColor, borderWidth: cs.borderTopWidth, chevron: !!el.querySelector("svg.lucide-chevron-right"), text: el.textContent.replace(/\\s+/g, " ").trim().slice(0, 40) }; };
  return {
    open: [...document.querySelectorAll("[data-row-open]")].filter((b) => b.offsetParent).map(look),
    plain: [...document.querySelectorAll("article[role=listitem]")].filter((a) => a.offsetParent).map((a) => ({ ...look(a), button: !!a.querySelector("button") })),
    scrollTop: document.querySelector("[data-page-area]").scrollTop
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function to24(app) {
  await app.tab("Home");
  const open = `(() => { const b = [...document.querySelectorAll("main button")].find((x) => x.offsetParent && /Today’s transactions/.test((x.getAttribute("aria-label") || "") + " " + x.textContent)); if (!b) return false; b.click(); return true; })()`;
  await waitFor(() => app.evaluate(open), "Home's transactions").catch(async (error) => {
    throw new Error(`${error.message}; Home's buttons: ${await app.evaluate(`[...document.querySelectorAll("main button")].filter((x) => x.offsetParent).map((x) => (x.getAttribute("aria-label") || "") + "|" + x.textContent.trim().slice(0, 30)).join(" ; ")`)}`);
  });
  await waitFor(() => app.evaluate(`document.querySelectorAll("[role=listitem]").length > 0`), "24's rows");
  await sleep(300);
}

// The rows marked for the screenshot: a tappable row in a solid blue outline, the others in a dashed orange one.
const MARK = `(() => { for (const b of document.querySelectorAll("[data-row-open]")) b.style.outline = "3px solid #2563EB"; for (const a of document.querySelectorAll("article[role=listitem]")) a.style.outline = "3px dashed #EA580C"; return true; })()`;
const UNMARK = `(() => { for (const el of document.querySelectorAll("[data-row-open], article[role=listitem]")) el.style.outline = ""; return true; })()`;

test("24 on the phone: cash, MoMo and Cash + MoMo rows are whole-row buttons (56px, the hairline, no chevron); 30 in view mode; Back returns at the scroll (340, 360)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = (what) => `${width}x${height} ${what}`;
      await app.open("day", width, height);
      await to24(app);
      // Five rows first (rules_global.list_limit): Show more until all fifteen are drawn.
      await waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-show-more]"); b?.click(); return !b; })()`), at("every row shows"));
      const rows = await app.evaluate(ROWS);
      assert.equal(rows.open.length, 12, at(`twelve tappable rows: ten cash, a MoMo, a Cash + MoMo (${rows.open.map((r) => r.text).join(" | ")} // ${rows.plain.map((r) => r.text).join(" | ")})`));
      assert.equal(rows.plain.length, 3, at("three rows as today: credit, part payment, money spent"));
      for (const row of rows.open) {
        assert.ok(row.height >= 55.5, at(`${row.text}: 56px or taller (${row.height})`));
        assert.deepEqual([row.bg, row.border, row.borderWidth], ["rgb(255, 255, 255)", "rgb(148, 163, 184)", "1px"], at(`${row.text}: white with the hairline`));
        assert.equal(row.chevron, false, at(`${row.text}: no chevron`));
      }
      for (const row of rows.plain) assert.equal(row.button, false, at(`${row.text}: not a button`));
      await app.evaluate(MARK);
      await shot(app, `24-rows-marked-${width}`);
      await app.evaluate(UNMARK);
      // Scroll, open a row on screen, Back: 24 where it was.
      await app.evaluate(`document.querySelectorAll("[data-row-open]")[4].scrollIntoView({ block: "center" }), true`);
      await sleep(300);
      await app.evaluate(MARK);
      await shot(app, `24-rows-marked-scrolled-${width}`);
      await app.evaluate(UNMARK);
      const before = await app.evaluate(ROWS);
      assert.ok(before.scrollTop > 100, at(`24 scrolls (${before.scrollTop})`));
      const visible = await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]").getBoundingClientRect(); const all = [...document.querySelectorAll("[data-row-open]")]; const b = all.find((x) => { const r = x.getBoundingClientRect(); return r.top >= area.top && r.bottom <= area.bottom; }); if (!b) return "NONE " + JSON.stringify({ area: [area.top, area.bottom], rows: all.map((x) => Math.round(x.getBoundingClientRect().top)) }); const text = b.textContent.replace(/\\s+/g, " ").trim(); b.click(); return text; })()`);
      assert.ok(visible && !visible.startsWith("NONE"), at(`a tappable row on screen (${visible})`));
      await app.shows("Copy receipt");
      const view = await app.evaluate(`document.body.innerText`);
      assert.match(view, /Sale recorded/, at("30"));
      assert.doesNotMatch(view, /New sale/, at("view mode: no New sale"));
      await shot(app, `30-view-from-row-${width}`);
      await app.evaluate(`history.back(), true`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-row-open]")`), at("back on 24"));
      await sleep(400);
      const after = await app.evaluate(ROWS);
      assert.ok(Math.abs(after.scrollTop - before.scrollTop) <= 2, at(`Back returns at the scroll (${before.scrollTop} then ${after.scrollTop})`));
      // The on-screen Done does the same.
      await app.evaluate(`[...document.querySelectorAll("[data-row-open]")][0].click(), true`);
      await app.shows(" Done$");
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-row-open]")`), at("Done returns to 24"));
    }
  });
});

test("at 00:05 the sales of the seed are today's too", { skip: SKIP, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV, eachLoad: AT_FIVE_PAST_MIDNIGHT }, async (app) => {
    await app.open("day", ...SIZES[0]);
    assert.match(await app.evaluate(`new Date().toTimeString()`), /^00:05/, "the clock of the page");
    await to24(app);
    await waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-show-more]"); b?.click(); return !b; })()`), "every row shows");
    const rows = await app.evaluate(ROWS);
    assert.deepEqual([rows.open.length, rows.plain.length], [12, 3]);
  });
});

test("a merchant-confirmed MoMo sale on the phone ends on Sell with the strip (340, 360)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      await app.open("day", width, height);
      await app.toSell();
      await app.click("^8$");
      await app.click("^Next · ");
      await app.click("^MoMo$");
      await app.click("^Next$");
      await app.click("Customer sends to my number");
      await app.click("^Received$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), `${width}: the strip`);
      assert.match(await app.evaluate(`document.querySelector("[data-sale-strip-line]").textContent`), /Sale recorded · ₵8\.00/);
      await sleep(300);
      await shot(app, `strip-momo-${width}`);
    }
  });
});

test("a part payment (Cash + Owe) on the phone keeps the full 30 with New sale and no strip (340, 360)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      await app.open("day", width, height);
      await app.toSell();
      await app.click("^8$");
      await app.click("^Next · ");
      await app.click("^Split payment$");
      await app.click("^Next$");
      await app.click("Edit Cash amount");
      await waitFor(() => app.evaluate(`(() => { const input = document.querySelector("[role=dialog] input, main input"); if (!input) return false; input.focus(); input.select(); return true; })()`), "the part editor");
      await app.type("3.00");
      await app.click("^Save$");
      await app.click("^Owe$");
      await app.click("Juju");
      await app.click("^Next");
      await app.click("^Save · ");
      await app.click("^Done$");
      await app.shows("New sale$");
      assert.equal(await app.evaluate(`!!document.querySelector("[data-sale-strip]")`), false, `${width}: no strip`);
      await sleep(300);
      await shot(app, `30-part-payment-new-sale-${width}`);
    }
  });
});

test("a salesperson's phone: the strip after a cash sale, and 24 opens only their own sales (340, 360)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      await app.open("seller", width, height);
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "Sell");
      await app.click("^Bread, ");
      await app.click("^Add \\d");
      await sleep(200);
      await app.click("^Next · ");
      await app.click("^Cash$");
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), `${width}: the strip`);
      await sleep(300);
      await shot(app, `salesperson-strip-${width}`);
      await to24(app);
      const rows = await app.evaluate(ROWS);
      const texts = rows.open.map((row) => row.text).join(" | ");
      assert.doesNotMatch(texts + rows.plain.map((row) => row.text).join(" | "), /Transport|Money spent/, `${width}: no money spent`);
      assert.ok(rows.open.length >= 1, `${width}: their sales are tappable (${texts})`);
      await app.evaluate(MARK);
      await shot(app, `salesperson-24-${width}`);
      await app.evaluate(UNMARK);
    }
  });
});
