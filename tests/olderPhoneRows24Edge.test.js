import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// OLDER PHONES (28 Dec 2026, the owner's Huawei nova, Chrome 112): on 24 the amount and the time of every row stand
// at the right edge: cash sales (tappable), a credit sale, a payment collected and money spent. Checked in today's
// Edge as it is, and again with the one rule of the older browser put back: before Chrome 133 the browser's own
// stylesheet gives every <button> align-items: flex-start (Chromium html.css at tag 112.0.5615.48; dropped by the
// ButtonNoAlignItems feature, stable in 133). The rule goes in a layer under every rule of the app, as the
// browser's own would be. This is not Chrome 112: only such a phone can confirm it.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360, 393, 430];
const SHOTS = process.env.STRIP_SHOTS || "";
const NAME = "Akosua Serwaa Agyemang-Boakye of Adum Market";
// The page's clock starts at 15:00 today, so the rows and their times are the same on every run.
const AT_THREE = `
  const RealDate = Date;
  const shift = new RealDate().setHours(15, 0, 0, 0) - RealDate.now();
  window.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + shift); }
    static now() { return RealDate.now() + shift; }
  };`;
const DAY = `
  const { recordDebtPayment } = await import("./src/db/debts.js");
  const at = (minute) => new Date().setHours(10, minute, 0, 0);
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("momoReceivingNetwork", "MTN");
  await recordCashSale({ amountPesewas: 50, now: at(1) });
  await recordCashSale({ amountPesewas: 1234500, now: at(2) });
  await recordCashSale({ amountPesewas: 1234500, cashReceivedPesewas: 34500, momoReceivedPesewas: 1200000, parts: [{ paymentMethod: "cash", amountPesewas: 34500 }, { paymentMethod: "momo", amountPesewas: 1200000, verification: "merchant_confirmed" }], now: at(3) });
  const { debtId } = await recordCreditSale({ name: ${JSON.stringify(NAME)}, amountPesewas: 1234500, now: at(4) });
  await recordDebtPayment({ debtId, amountPesewas: 1234500, paymentMethod: "cash", now: at(5) });
  await recordExpense({ amountPesewas: 1234500, paidAmountPesewas: 1234500, category: "transport", paidWith: "cash", now: at(6) });`;

const OLD_BUTTON = `(() => { const style = document.createElement("style"); style.textContent = "@layer older-browser { button { align-items: flex-start; } }"; document.head.prepend(style); return true; })()`;

// Each row of 24: how far its amount and its time stop short of the row's inner right edge.
const ROWS = `(() => [...document.querySelectorAll("[data-row-title]")].filter((title) => title.offsetParent).map((title) => {
  const row = title.closest("[role=listitem]");
  const box = row.querySelector("[data-row-open]") ?? row;
  const look = getComputedStyle(box);
  const right = box.getBoundingClientRect().right - parseFloat(look.borderRightWidth) - parseFloat(look.paddingRight);
  const short = (part) => Math.round((right - row.querySelector(part).getBoundingClientRect().right) * 10) / 10;
  return { title: title.textContent, tappable: box !== row, amount: short("[data-row-amount]"), time: short("time"), overflow: box.scrollWidth - box.clientWidth, alignItems: look.alignItems };
}))()`;

async function to24(app) {
  await app.tab("Home");
  await waitFor(() => app.evaluate(`(() => { const b = [...document.querySelectorAll("main button")].find((x) => x.offsetParent && /Today’s transactions/.test((x.getAttribute("aria-label") || "") + " " + x.textContent)); if (!b) return false; b.click(); return true; })()`), "Home's transactions");
  await waitFor(() => app.evaluate(`document.querySelectorAll("[role=listitem]").length > 0`), "24's rows");
  await waitFor(() => app.evaluate(`(() => { const b = document.querySelector("[data-show-more]"); b?.click(); return !b; })()`), "every row shows");
  await sleep(300);
}

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

test("24: amounts and times at the right edge, today's browser and the older one (340, 360, 393, 430)", { skip: SKIP, timeout: 600_000 }, async (t) => {
  const wrong = [];
  await withEdgeApp({ seeds: { day: DAY }, env: ENV, eachLoad: AT_THREE }, async (app) => {
    for (const width of WIDTHS) {
      await app.open("day", width, 1500);
      await to24(app);
      for (const browserName of ["today", "older"]) {
        if (browserName === "older") await app.evaluate(OLD_BUTTON);
        await sleep(150);
        const rows = await app.evaluate(ROWS);
        const titles = rows.map((row) => row.title).join(" | ");
        assert.equal(rows.filter((row) => row.tappable).length, 3, `${width}: three tappable sale rows (${titles})`);
        for (const title of ["Sold on credit", "Payment collected", "Spent"]) assert.ok(rows.some((row) => row.title === title), `${width}: a ${title} row (${titles})`);
        const tappable = rows.find((row) => row.tappable);
        t.diagnostic(`${width} ${browserName}: a tappable row's align-items is ${tappable.alignItems}; its amount stops ${tappable.amount}px short, its time ${tappable.time}px`);
        for (const row of rows) {
          if (Math.abs(row.amount) > 0.6 || Math.abs(row.time) > 0.6 || row.overflow > 0) wrong.push(`${width} ${browserName} ${row.title}${row.tappable ? " (tappable)" : ""}: amount ${row.amount}, time ${row.time}, overflow ${row.overflow}`);
        }
        assert.ok((await app.evaluate(`document.documentElement.scrollWidth`)) <= width, `${width} ${browserName}: nothing overflows`);
        await shot(app, `24-${browserName}-${width}`);
      }
    }
  });
  assert.deepEqual(wrong, []);
});
