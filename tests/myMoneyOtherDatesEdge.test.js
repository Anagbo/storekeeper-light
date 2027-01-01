import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { CLOCK } from "./helpers/paletteScreens.js";

// M2a item 2 in real Edge at 340 (phone) and 1280 (wide): the Other dates row, the sheet with Pick dates
// open, and the chip of a picked range. Nothing overflows, every control is 48px or taller, Show these
// dates fills the sheet on the phone and is at most 240px in the wide dialog.
const SEEDS = { money: `await setPreference("posSetupCompleted", true);
  await recordCashSale({ amountPesewas: 1234500 });` };

// Rows for Sales by seller (You, a second seller, and an old sale with no seller; the card needs two
// sellers and Name not recorded is not one) and spending in two categories.
const CARDS = { money: `await setPreference("posSetupCompleted", true);
  await recordCashSale({ amountPesewas: 1234500 });
  await recordExpense({ amountPesewas: 1234500, paidAmountPesewas: 1234500, category: "transport", paidWith: "cash" });
  await recordExpense({ amountPesewas: 500, paidAmountPesewas: 500, category: "rent", paidWith: "momo" });
  const now = Date.now();
  await db.transactions.put({ id: "old-sale", type: "sale", amountPesewas: 98765400, total_amount: 98765400, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: 98765400, momoReceivedPesewas: 0, items_json: "[]", createdAt: now, updatedAt: now });
  await db.transactions.put({ id: "second-seller", type: "sale", amountPesewas: 2500, total_amount: 2500, paymentType: "cash", payment_method: "cash", cashReceivedPesewas: 2500, momoReceivedPesewas: 0, items_json: "[]", createdAt: now, updatedAt: now, soldBy: "seller-not-on-this-phone" });` };

const MEASURE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const scope = document.querySelector("[data-other-dates-sheet] [role=dialog]") || document.querySelector("main");
  const controls = [...scope.querySelectorAll("button, input")].filter(visible).map((el) => ({ name: (el.getAttribute("aria-label") || el.textContent || el.type).replace(/\\s+/g, " ").trim(), ...box(el), overflow: el.scrollWidth > el.clientWidth + 0.5 }));
  const show = document.querySelector("[data-show-dates]");
  const chip = document.querySelector("[data-range-chip]");
  return { innerWidth, scrollWidth: document.documentElement.scrollWidth, dialog: box(scope), dialogScroll: scope.scrollWidth, dialogClient: scope.clientWidth,
    controls, show: show ? box(show) : null, fieldsWidth: show?.parentElement.getBoundingClientRect().width,
    dateFields: Boolean(scope.querySelector("[data-range-from]") && scope.querySelector("[data-range-to]")),
    chip: chip ? box(chip) : null, chipX: chip ? box(chip.querySelector("button")) : null,
    hero: (document.querySelector("[data-block=money-left] p") || {}).textContent || "" };
})()`;

const SET_DATES = (from, to) => `(() => {
  const set = (el, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); };
  set(document.querySelector("[data-range-from]"), ${JSON.stringify(from)});
  set(document.querySelector("[data-range-to]"), ${JSON.stringify(to)});
  return true;
})()`;

// The real styles of the selected period button (Today) or of the range chip (14 Dec 2026: the chip is
// shown as selected exactly like a selected period button; the X is white).
const LOOK = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const s = getComputedStyle(el);
  const x = el.querySelector("[data-clear-range]");
  return { background: s.backgroundColor, color: s.color, border: s.borderTopColor, borderWidth: s.borderTopWidth, radius: s.borderTopLeftRadius,
    fontSize: s.fontSize, fontWeight: s.fontWeight, fontFamily: s.fontFamily, letterSpacing: s.letterSpacing, height: el.getBoundingClientRect().height,
    xColor: x ? getComputedStyle(x).color : null };
})()`;

function checkFits(m, at) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
  assert.ok(m.dialog.left >= -0.5 && m.dialog.right <= m.innerWidth + 0.5, `${at}: inside the screen`);
  assert.ok(m.dialogScroll <= m.dialogClient + 0.5, `${at}: nothing overflows inside`);
  for (const control of m.controls) {
    assert.ok(control.height >= 48 - 0.5, `${at}: ${control.name} is ${control.height}px high`);
    assert.ok(control.left >= -0.5 && control.right <= m.innerWidth + 0.5, `${at}: ${control.name} is inside the screen`);
    assert.equal(control.overflow, false, `${at}: ${control.name} content fits`);
  }
}

test("My money Other dates: row, date fields and range chip fit, with full-width action on the phone", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    // A range shows its year only when it is not in the current year, so the page's clock is fixed (20/12/2026).
    await app.send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK });
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("money", width, height);
      await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-other-dates]") && !!document.querySelector("[data-card=money-in]")`), `${at}: My money`);
      await sleep(300);
      const row = await app.evaluate(`(() => { const r = document.querySelector("[data-other-dates]").getBoundingClientRect(); return { height: r.height, right: r.right, border: getComputedStyle(document.querySelector("[data-other-dates]")).borderTopWidth }; })()`);
      assert.ok(row.height >= 48 - 0.5, `${at}: Other dates is ${row.height}px high`);
      assert.equal(row.border, "0px", `${at}: Other dates has no button outline`);
      const today = await app.evaluate(LOOK(`[data-periods] button[aria-pressed="true"]`));
      assert.ok(today, `${at}: Today is the selected period`);

      await app.click("^Other dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-other-dates-sheet]")`), `${at}: the sheet`);
      await app.click("^Pick dates$");
      let m = await waitFor(async () => {
        const layout = await app.evaluate(MEASURE);
        return layout.show && layout.dateFields ? layout : null;
      }, `${at}: From and To fields and the Show these dates action`);
      checkFits(m, `${at} sheet`);
      // sweep_30b point 33 (23 Dec 2026): the full width in the wide dialog too (was 240px at most).
      assert.ok(Math.abs(m.show.width - m.fieldsWidth) <= 1, `${at}: Show these dates fills the sheet or the dialog (${m.show.width} of ${m.fieldsWidth})`);

      // A range longer than 366 days: the line under the fields; still nothing overflows.
      await app.evaluate(SET_DATES("2024-01-01", "2026-11-01"));
      await waitFor(() => app.evaluate(`/Pick 366 days or fewer/.test(document.querySelector("[data-other-dates-sheet]").innerText)`), `${at}: the too-long line`);
      m = await app.evaluate(MEASURE);
      checkFits(m, `${at} sheet with the line`);

      await app.evaluate(SET_DATES("2026-11-01", "2026-11-14"));
      await sleep(150);
      await app.click("^Show these dates$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-other-dates-sheet]") && !!document.querySelector("[data-range-chip]")`), `${at}: the range applied`);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      checkFits(m, `${at} with the chip`);
      assert.ok(m.chipX.height >= 48 - 0.5 && m.chipX.width >= 48 - 0.5, `${at}: the X is 48px`);
      assert.match(m.hero, /^Money left, 1 Nov – 14 Nov$/, `${at}: the hero header follows the range`);
      const chip = await app.evaluate(LOOK("[data-range-chip]"));
      for (const key of ["background", "color", "border", "borderWidth", "radius", "fontSize", "fontWeight", "fontFamily", "letterSpacing"]) {
        assert.equal(chip[key], today[key], `${at}: the chip ${key} is the selected Today button’s`);
      }
      assert.ok(Math.abs(chip.height - today.height) <= 0.5, `${at}: the chip is ${chip.height}px high, Today ${today.height}px`);
      // Point 14 (17 Dec 2026): the chip is mint now, so the X is dark (white on mint would vanish) and the tick shows.
      assert.equal(chip.xColor, "rgb(15, 23, 42)", `${at}: the X is dark #0F172A, readable on the mint`);
      assert.equal(await app.evaluate(`!!document.querySelector("[data-range-chip] [data-range-tick]")`), true, `${at}: the chip has the tick`);
      assert.equal(await app.evaluate(`document.querySelectorAll('[data-periods] button[aria-pressed="true"]').length`), 0, `${at}: the three buttons stay unhighlighted`);
      await app.click("^Clear dates");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-range-chip]") && document.querySelector("[data-block=money-left] p").textContent.trim() === "Money left today"`), `${at}: X returns to Today`);

      // A range of an earlier year shows the year.
      await app.click("^Other dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-other-dates-sheet]")`), `${at}: the sheet again`);
      await app.click("^Pick dates$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-range-from]") && !!document.querySelector("[data-range-to]")`), `${at}: From and To again`);
      await app.evaluate(SET_DATES("2025-11-01", "2025-11-14"));
      await sleep(150);
      await app.click("^Show these dates$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-other-dates-sheet]") && !!document.querySelector("[data-range-chip]")`), `${at}: the earlier range applied`);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      checkFits(m, `${at} with a range of an earlier year`);
      assert.match(m.hero, /^Money left, 1 Nov 2025 – 14 Nov 2025$/, `${at}: an earlier year is shown`);
    }
  });
});

test("My money 2 cards: Where the money went and Sales by seller fit at 340, two equal cards in one row at 1280", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: CARDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      const at = `${width}px`;
      await app.open("money", width, height);
      await (width < 768 ? app.menuRow("My money") : app.steps(["^My money$"]));
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-card=where-money-went] [data-spent-row]") && !!document.querySelector("[data-card=sales-by-seller]")`), `${at}: both cards`);
      await sleep(300);
      const m = await app.evaluate(`(() => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };
        const cards = ["where-money-went", "sales-by-seller"].map((name) => document.querySelector("[data-card=" + name + "]"));
        const rows = [...document.querySelectorAll("[data-spent-row], [data-seller-row], [data-row=spent-total], [data-row=sales-total]")].map((el) => ({ name: el.textContent, ...box(el), overflow: el.scrollWidth > el.clientWidth + 0.5 }));
        return { innerWidth, scrollWidth: document.documentElement.scrollWidth, cards: cards.map(box), rows, text: cards.map((el) => el.innerText) };
      })()`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll`);
      for (const card of m.cards) assert.ok(card.left >= -0.5 && card.right <= m.innerWidth + 0.5, `${at}: card inside the screen`);
      for (const row of m.rows) {
        // rules_global.strips (25 Dec 2026): the rows are read-only strips, 44px or taller.
        assert.ok(row.height >= 44 - 0.5, `${at}: ${row.name} is ${row.height}px high`);
        assert.equal(row.overflow, false, `${at}: ${row.name} fits`);
      }
      assert.match(m.text[0], /Transport[\s\S]*Rent[\s\S]*Total/);
      assert.match(m.text[1], /You[\s\S]*Name not recorded[\s\S]*Total/, `${at}: Name not recorded is last, even when bigger`);
      if (width >= 1024) {
        const [where, sellers] = m.cards;
        assert.ok(Math.abs(where.top - sellers.top) <= 1, `${at}: one row`);
        assert.ok(Math.abs(where.width - sellers.width) <= 1 && Math.abs(where.height - sellers.height) <= 1, `${at}: two equal cards`);
      }
    }
  });
});
