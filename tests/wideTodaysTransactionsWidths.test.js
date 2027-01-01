import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { screenMoney } from "./helpers/money.js";

// Today's transactions wide (24, D4) in real Edge at 768x1024, 1024x768, 1280x800 and 1440x900:
// GH₵12,345.00 in every amount and a 40-character name. No sideways scroll, no clipped or wrapped
// amount, no wrapped filter label, the table stays inside its card.
const LONG = "Abena Konadu Asantewaa Mensah-Bonsu Ofor";
const SEEDS = {
  day: `await setPreference("posSetupCompleted", true);
    await recordCashSale({ amountPesewas: 1234500, cashReceivedPesewas: 700000, momoReceivedPesewas: 534500, parts: [{ paymentMethod: "cash", amountPesewas: 700000 }, { paymentMethod: "momo", amountPesewas: 534500 }], saleItems: [] });
    await recordExpense({ amountPesewas: 2469000, paidAmountPesewas: 1234500, category: "stock", newSupplier: { name: ${JSON.stringify(LONG)} } });
    await recordCreditSale({ name: ${JSON.stringify(LONG)}, amountPesewas: 2469000, initialPaymentPesewas: 1234500 });
    await recordCreditSale({ name: "Yaw", amountPesewas: 1234500 });
    await recordExpense({ amountPesewas: 1234500, paidAmountPesewas: 1234500, category: "transport", paymentMethod: "cash" });`
};

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const box = (el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, r: r.right }; };
  const lines = (el) => { const tops = new Set(); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0) tops.add(Math.round(b.top / 4)); } return tops.size; };
  const table = document.querySelector("[data-wide-table]");
  const card = table && table.parentElement;
  const amounts = [...document.querySelectorAll("main [data-wide-amount], main [data-cell=money-in], main [data-cell=spent], main [data-cell=owed], main [data-cell^=total-]")].map((el) => ({ text: el.textContent, lines: lines(el), clipped: el.scrollWidth > el.clientWidth + 0.5, size: getComputedStyle(el).fontSize, ...box(el) }));
  const filters = [...document.querySelectorAll("main [aria-pressed]")].map((el) => ({ text: el.textContent, lines: lines(el), h: el.getBoundingClientRect().height, t: Math.round(el.getBoundingClientRect().top), w: Math.round(el.getBoundingClientRect().width) }));
  const summary = [...document.querySelectorAll("main [data-summary]")].map((el) => ({ key: el.dataset.summary, ...box(el) }));
  return { innerWidth, scrollWidth: document.documentElement.scrollWidth, table: table && box(table), tableScroll: table && table.scrollWidth, card: card && box(card), padding: [...document.querySelectorAll("main [data-wide-table] td, main [data-wide-table] th")].map((c) => getComputedStyle(c).paddingLeft + "/" + getComputedStyle(c).paddingTop), timeStyle: (() => { const c = document.querySelector("[data-wide-row] td"); const cs = getComputedStyle(c); return cs.fontWeight + " " + cs.color; })(), pagePad: getComputedStyle(document.querySelector("main")).paddingLeft, cols: table && Number(table.dataset.columns), amounts, filters, summary, brokenWords: (() => { const out = []; for (const el of document.querySelectorAll("[data-cell=person]")) { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const re = /\S+/g; let m; while ((m = re.exec(n.textContent))) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const tops = new Set([...r.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top / 4))); if (tops.size > 1) out.push(m[0]); } } } return out; })(), personLines: [...document.querySelectorAll("td[data-cell=person]")].map((c) => Math.round(c.querySelector("span") ? c.querySelector("span").getBoundingClientRect().height / parseFloat(getComputedStyle(c).lineHeight) : 0)), rowBoxes: [...document.querySelectorAll("[data-wide-row]")].map((r) => Math.round(r.getBoundingClientRect().height)), broken: [...document.querySelectorAll("[data-cell=person], [data-cell=chips] > span, [data-cell=what] [data-what-amount]")].filter((el) => lines(el) > 1 && !/\s/.test(el.textContent.trim()) ).map((el) => el.textContent), chipsOver: [...document.querySelectorAll("[data-cell=chips] > span")].filter((el) => el.getBoundingClientRect().right > el.closest("td").getBoundingClientRect().right + 0.5).map((el) => el.textContent), rows: document.querySelectorAll("[data-wide-row]").length, targets: [...document.querySelectorAll("[data-wide-row]")].map((row) => { const inside = [...row.querySelectorAll("button, a[href], input, select, textarea, [tabindex]"), ...(row.matches("[tabindex]") ? [row] : [])]; const r = row.getBoundingClientRect(), b = inside[0]?.getBoundingClientRect(); return { split: row.textContent.includes("MoMo"), focusable: inside.length, height: b?.height ?? 0, off: b ? Math.max(Math.abs(b.left - r.left), Math.abs(b.right - r.right), Math.abs(b.top - r.top), Math.abs(b.bottom - r.bottom)) : 0 }; }) };
})()`;

// The ring of the first row's control, reached by keyboard (one Tab first, so the page shows focus).
const RING = `(() => { const el = document.querySelector("[data-wide-row] [data-row-open]"); el.focus(); const cs = getComputedStyle(el); return { visible: el.matches(":focus-visible"), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }; })()`;

const SIZES = [[768, 1024], [1280, 800], [1440, 900]];

test("Today’s transactions wide: table inside its card, amounts whole, filters on one line", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = `${width}x${height}`;
      await app.open("day", width, height);
      await app.click("^Today.s transactions$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-wide-table]")`), `${at}: the table`);
      await sleep(300);
      const m = await app.evaluate(MEASURE);
      assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
      assert.ok(m.tableScroll <= m.table.w + 0.5 && m.table.r <= m.card.r - 2 + 0.5 && m.table.l >= m.card.l + 2 - 0.5, `${at}: the table stays inside its card (table ${m.table.w}, scroll ${m.tableScroll}, card ${m.card.w})`);
      assert.ok(m.timeStyle.startsWith("400 "), `${at}: Time is regular weight (${m.timeStyle})`);
      assert.equal(m.cols, width >= 1280 ? 6 : 5, `${at}: columns`);
      assert.ok(m.padding.every((p) => p === "8px/8px"), `${at}: cell padding 8px (${[...new Set(m.padding)]})`);
      if (width < 1024) assert.equal(m.pagePad, "20px", `${at}: rail page padding 20px`);
      assert.equal(m.rows, 5, `${at}: four rows`);
      // 24 wide (2.5.0): a row that opens its sale is ONE focusable control over the whole row, 48px or taller; here
      // that is the Cash + MoMo sale. A row with no sale to open (credit, stock bought, money spent) has none.
      assert.equal(m.targets.filter((row) => row.split).length, 1, `${at}: one row of a sale that opens`);
      for (const row of m.targets) {
        assert.equal(row.focusable, row.split ? 1 : 0, `${at}: exactly one focusable element on the sale's row, none on the others`);
        if (row.split) assert.ok(row.height >= 47.5 && row.off <= 1.5, `${at}: it is 48px or taller and covers the row (${JSON.stringify(row)})`);
      }
      for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      const ring = await app.evaluate(RING);
      assert.ok(ring.visible && ring.style !== "none" && ring.width >= 2, `${at}: a visible focus ring (${JSON.stringify(ring)})`);
      assert.ok(m.amounts.some((a) => a.text === `${screenMoney(1234500)}`), `${at}: the long amount is shown`);
      assert.deepEqual(m.brokenWords, [], `${at}: no word broken inside a name`);
      assert.ok(m.personLines.every((l) => l <= 2), `${at}: person cell at most two lines (${m.personLines})`);
      console.log(at, "row heights", m.rowBoxes.join(","), "chip overflow", JSON.stringify(m.chipsOver), "broken", JSON.stringify(m.broken));
      assert.deepEqual(m.chipsOver, [], `${at}: no chip sticks out of the What cell`);
      assert.ok(width === 768 || Math.max(...m.rowBoxes) <= 110, `${at}: rows about 100px or less (${m.rowBoxes})`);
      for (const a of m.amounts) assert.ok(a.lines === 1 && !a.clipped && a.l >= 0 && a.r <= m.innerWidth, `${at}: amount ${a.text} whole on one line (${a.lines} lines, clipped ${a.clipped})`);
      for (const f of m.filters) assert.ok(f.lines === 1 && f.h >= 52 - 0.5, `${at}: filter ${f.text} on one line, 52px`);
      if (m.innerWidth < 1280) assert.ok(new Set(m.filters.map((f) => f.t)).size === 1 && new Set(m.filters.map((f) => f.w)).size === 1, `${at}: the four filters share one row at equal widths`);
      console.log(at, "card amounts:", m.amounts.filter((a) => a.size && /^(5|4|3)\d/.test(a.size)).map((a) => `${a.size} ${a.text}`).join(" | "), "| summary", JSON.stringify(m.summary.map((s) => [s.key, Math.round(s.w), Math.round(s.h)])));
    }
  });
});
