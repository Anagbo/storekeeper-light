import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordExpense } from "../src/db/suppliers.js";
import { debtPersonName } from "../src/lib/debtName.js";
import { getFinancialTransactions, summarizeFinancialTransactionsSafely } from "../src/lib/money.js";
import { getMoneyPeriodRange } from "../src/pos/money.js";
import { splitPartRows } from "../src/pos/splitTender.js";
import { createPosTransactionRows } from "../src/pos/transactionFeed.js";
import { localDateString } from "../src/utils/installments.js";
import { appCss, browser, measureInFrames, toHtml } from "./helpers/browserLayout.js";
import { sleep, withEdgeApp } from "./helpers/edgeApp.js";
import { SEEDS } from "./helpers/lookChecks.js";
import { loadJsx, render, setLiveQuery } from "./helpers/renderJsx.js";
import { product, productIdFor, saleLine } from "./helpers/builders.js";

// Chunk B, item 5, real browser at 340, 360 and 393px: 16 (status rows: an Owe plan row, an Owe due-date row,
// a MoMo row, a long name), 30 (the owe row; buttons stacked, flag on and off, offline line; fits without
// scrolling at 360x740), 39 (empty and with items) and 24 (calmer colours). No sideways scroll; labels never
// wrap; a long value wraps inside the right column only. Plus the scan: no " · " joins two facts on these
// screens. The font is the machine's (Segoe UI on Windows), not a phone font.

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const WIDTHS = [340, 360, 393];
const LONG_NAME = "Nana Akosua Frimpomaa Mensah-Boateng";
const inDays = (days) => { const date = new Date(); date.setDate(date.getDate() + days); return localDateString(date); };
after(async () => { db.close(); await db.delete(); });

async function splitHtml(parts, params) {
  const { default: SplitPayment } = await loadJsx("src/pos/SplitPayment.jsx");
  const total = parts.reduce((sum, part) => sum + part.amountPesewas, 0);
  return toHtml(render({ type: SplitPayment, props: {
    totalPesewas: total, totalLabel: "Sale total", allowOwe: true, doneLabel: "Done", initialParts: parts,
    onBack() {}, onDone() {}, onOwe() {}, onMoMo() {}, partRows: (part) => splitPartRows(part, params)
  } }).tree);
}

async function saleHtml(env, extra = {}) {
  const { default: SaleRecorded } = await loadJsx("src/pos/SaleRecorded.jsx", env);
  const transaction = {
    id: "s1", amountPesewas: 1534500, total_amount: 1534500, payment_method: "split", cashReceivedPesewas: 200000, momoReceivedPesewas: 100000,
    paymentType: "credit", customer_name: LONG_NAME, customerName: LONG_NAME, creditExtendedPesewas: 1234500, momoVerification: "merchant_confirmed",
    items_json: JSON.stringify([saleLine({ name: "Rice 50kg bag", totalPesewas: 1534500 })]), createdAt: Date.now(), ...extra
  };
  return toHtml(render({ type: SaleRecorded, props: { transaction, creditResult: { previousDebtPesewas: 100, totalDebtPesewas: 1234600 }, shopName: "Shop", onDone() {}, onNewSale() {} } }).tree);
}

async function itemsHtml(products) {
  const { default: ItemScreens } = await loadJsx("src/pos/ItemScreens.jsx");
  setLiveQuery(() => ({ products, error: "" }));
  try {
    return toHtml(render({ type: ItemScreens, props: { route: "MyItems", params: {}, onBack() {}, onNavigate() {} } }).tree);
  } finally {
    setLiveQuery(null);
  }
}

async function todayHtml() {
  await recordCashSale({ amountPesewas: 1234500, cashReceivedPesewas: 1234500, momoReceivedPesewas: 0, parts: [{ paymentMethod: "cash", amountPesewas: 1234500 }], saleItems: [] });
  await recordCreditSale({ amountPesewas: 1234500, name: LONG_NAME, note: "Sale" });
  await recordCreditSale({ amountPesewas: 1000, name: "ama", initialPaymentPesewas: 300, initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 300 }], paymentMethod: "cash", note: "Sale" });
  // A debt keeps no name copy (62254f7): read the name the way the app does, through the person record.
  const customers = new Map((await db.customers.toArray()).map((customer) => [customer.id, customer]));
  const ama = (await db.debts.toArray()).find((debt) => debtPersonName(debt, customers.get(debt.customerId)).toLowerCase() === "ama");
  await recordDebtCollection({ debtId: ama.id, parts: [{ paymentMethod: "cash", amountPesewas: 200 }] });
  await recordExpense({ amountPesewas: 1234500, paidAmountPesewas: 1234500, category: "transport", note: "" });
  const transactions = await getFinancialTransactions(getMoneyPeriodRange("day"));
  const rows = createPosTransactionRows(transactions, new Map());
  const totals = summarizeFinancialTransactionsSafely(transactions).totals;
  const { default: TodaysTransactions } = await loadJsx("src/pos/TodaysTransactions.jsx");
  setLiveQuery(() => ({ status: "ready", transactions: rows, totals }));
  try {
    return toHtml(render({ type: TodaysTransactions, props: { onBack() {} } }).tree);
  } finally {
    setLiveQuery(null);
  }
}

const PLAN = { isInstallmentPlan: true, installmentAmount: 123400, frequency: "bi-weekly", nextDueDate: inDays(14) };
async function pages() {
  return [
    { name: "16 plan", html: await splitHtml(
      [{ paymentMethod: "cash", amountPesewas: 200000 }, { paymentMethod: "momo", amountPesewas: 100000, momoMethod: "direct" }, { paymentMethod: "owe", amountPesewas: 1234500 }],
      { customer: { name: LONG_NAME }, installmentPlan: PLAN, firstPaymentDate: inDays(14) }) },
    { name: "16 due", html: await splitHtml(
      [{ paymentMethod: "momo", amountPesewas: 100000, momoMethod: "direct", verification: "merchant_confirmed", confirmedPesewas: 100000 }, { paymentMethod: "owe", amountPesewas: 1234500 }],
      { customer: { name: LONG_NAME }, dueDate: inDays(7) }) },
    { name: "16 person only", html: await splitHtml([{ paymentMethod: "cash", amountPesewas: 500 }, { paymentMethod: "owe", amountPesewas: 300 }], { customer: { name: LONG_NAME }, dueDate: inDays(0) }) },
    { name: "30 flag on", html: await saleHtml({ VITE_ENABLE_POS_RECEIPTS: "true" }) },
    { name: "30 flag off", html: await saleHtml({}) },
    { name: "39 empty", html: await itemsHtml([]) },
    { name: "39 items", html: await itemsHtml([product({ id: productIdFor(1), name: "Bread", defaultPricePesewas: 500 }), product({ id: productIdFor(2), name: "Cooking oil 5 litre gallon, Frytol", defaultPricePesewas: 1234500 })]) },
    { name: "24", html: await todayHtml() }
  ];
}

const MEASURE = `(frame, win, doc) => {
  const textLines = (el) => { const tops = new Set(); const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (walker.nextNode()) { const node = walker.currentNode; if (!node.textContent.trim()) continue; const range = doc.createRange(); range.selectNodeContents(node); for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top / 4)); } return tops.size; };
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width }; };
  const rows = [...doc.querySelectorAll("[data-kv-rows] [data-event-detail]")].map((row) => {
    const label = row.querySelector("dt");
    const value = row.querySelector("dd");
    return { name: row.dataset.eventDetail, label: label.textContent, value: value.textContent, labelLines: textLines(label), labelBox: box(label), valueBox: box(value), rowBox: box(row), fontSize: win.getComputedStyle(row.parentElement).fontSize, valueOverflow: value.scrollWidth > value.clientWidth + 0.5 };
  });
  const chipLines = [...doc.querySelectorAll("[data-split-row]")].map((row) => { const line = row.querySelector("[data-row-line]"); return { method: row.dataset.splitRow, line: box(line), row: box(row), lineOverflow: line.scrollWidth > line.clientWidth + 0.5 }; });
  const buttons = [...doc.querySelectorAll("button")].map((b) => ({ text: b.textContent.replace(/\\s+/g, " ").trim(), name: b.getAttribute("aria-label"), lines: textLines(b), box: box(b), overflow: b.scrollWidth > b.clientWidth + 0.5 }));
  const find = doc.querySelector("[data-find-row]");
  const owe = doc.querySelector("[data-owe-row]");
  const oweRow = owe && { label: owe.querySelector("[data-owe-label]").textContent, labelLines: textLines(owe.querySelector("[data-owe-label]")), labelBox: box(owe.querySelector("[data-owe-label]")), sub: box(owe.querySelector("[data-owe-sub]")), amount: box(owe.querySelector("[data-owe-amount]")), row: box(owe), subFont: win.getComputedStyle(owe.querySelector("[data-owe-sub]")).fontSize };
  const hint = doc.querySelector("[data-empty-hint]");
  const input = doc.querySelector("input");
  const tiles = ["spent", "given-on-credit"].map((name) => { const el = doc.querySelector('[data-summary="' + name + '"]'); if (!el) return null; const cs = win.getComputedStyle(el); const amount = [...el.querySelectorAll("p")].at(-1); return { name, bg: cs.backgroundColor, left: cs.borderLeftWidth, top: cs.borderTopWidth, amountFont: win.getComputedStyle(amount).fontSize, labelLines: textLines(el.querySelector("p")), amountOverflow: amount.scrollWidth > amount.clientWidth + 0.5 || box(amount).right > box(el).right + 0.5 }; }).filter(Boolean);
  // The person and payment chips inside the transaction cards (the filter buttons are ChoiceChips with
  // data-chip="view" since 1a0e284 and sit outside any card).
  const chips = [...doc.querySelectorAll("article [data-chip]")].map((chip) => ({ box: box(chip), card: box(chip.closest("article")) }));
  return {
    pageOverflow: doc.scrollingElement.scrollWidth > win.innerWidth || doc.body.scrollWidth > win.innerWidth,
    rows, chipLines, buttons, oweRow, tiles, chips, find: find && box(find),
    hint: hint && { box: box(hint), lines: textLines(hint), font: win.getComputedStyle(hint).fontSize, input: Boolean(input) }
  };
}`;

const EXPECTED_ROWS = {
  "16 plan": ["status", "person", "payment", "first-payment"],
  "16 due": ["status", "person", "due"],
  "16 person only": ["person"]
};

test("chunk B screens at 340, 360 and 393px: 16 status rows, 30 owe row and buttons, 39, 24", { skip, timeout: 300_000 }, async () => {
  const all = await pages();
  const results = measureInFrames({ pages: all, css: await appCss(), widths: WIDTHS, height: 1800, measure: MEASURE });
  if (process.env.LAYOUT_DUMP) console.log(JSON.stringify(results, null, 1));
  assert.equal(results.length, all.length * WIDTHS.length);
  for (const result of results) {
    const where = `${result.page} at ${result.width}px`;
    assert.equal(result.innerWidth, result.width, `${where}: the frame is that wide`);
    assert.equal(result.pageOverflow, false, `${where}: no sideways scroll`);
    if (EXPECTED_ROWS[result.page]) {
      assert.deepEqual(result.rows.map((row) => row.name), EXPECTED_ROWS[result.page], `${where}: the rows`);
      for (const row of result.rows) {
        const at = `${where} / ${row.label}`;
        assert.equal(row.fontSize, "17px", `${at}: 17px rows`);
        assert.ok(row.label.length <= 14, `${at}: a short label`);
        assert.equal(row.labelLines, 1, `${at}: the label never wraps`);
        assert.ok(row.valueBox.left >= row.labelBox.right - 0.5, `${at}: "${row.value}" stays right of the label`);
        assert.ok(row.valueBox.right <= row.rowBox.right + 0.5, `${at}: the value ends inside the row`);
        assert.equal(row.valueOverflow, false, `${at}: the value is not clipped`);
      }
      for (const chip of result.chipLines) {
        assert.equal(chip.lineOverflow, false, `${where} / ${chip.method}: the chip line is not clipped`);
        assert.ok(chip.line.right <= chip.row.right + 0.5, `${where} / ${chip.method}: the chip and x stay in the row`);
      }
    }
    if (result.page.startsWith("30")) {
      const names = result.buttons.map((button) => button.text);
      assert.deepEqual(names, result.page === "30 flag on" ? ["Send receipt", "Copy receipt", "PDF receipt", "Done", "New sale"] : ["Done", "New sale"], `${where}: the buttons`);
      const widest = Math.max(...result.buttons.map((button) => button.box.width));
      for (const button of result.buttons) {
        assert.equal(button.lines, 1, `${where} / ${button.text}: one line`);
        assert.equal(button.overflow, false, `${where} / ${button.text}: not clipped`);
        // PHONE STACK ON 30 (25 Dec 2026): every button is full width, one above the other.
        assert.ok(Math.abs(button.box.width - widest) < 0.5, `${where} / ${button.text}: full width`);
      }
      for (let index = 1; index < result.buttons.length; index += 1) {
        assert.ok(result.buttons[index].box.top >= result.buttons[index - 1].box.bottom - 0.5, `${where}: ${names[index]} is under ${names[index - 1]}`);
      }
      const owe = result.oweRow;
      // sweep_30b point 42 (24 Dec 2026): the whole name, on more lines when it is long (it was cut at 10 characters).
      assert.equal(owe.label, `${LONG_NAME} owes`, `${where}: the whole name`);
      // 36 letters beside ₵12,345.00: up to four lines at 340px, never cut.
      assert.ok(owe.labelLines >= 2 && owe.labelLines <= 4, `${where}: this long name takes two to four lines (${owe.labelLines})`);
      // Helper lines are 13px (wide_v2, 23 Dec 2026).
      assert.equal(owe.subFont, "13px", `${where}: "from this sale" is 13px`);
      assert.ok(owe.sub.top >= owe.labelBox.bottom - 0.5, `${where}: "from this sale" is under the label`);
      assert.ok(owe.amount.left >= owe.labelBox.right && owe.amount.right <= owe.row.right + 0.5, `${where}: the amount is on the right`);
      const middle = (owe.labelBox.top + owe.sub.bottom) / 2;
      assert.ok(Math.abs((owe.amount.top + owe.amount.bottom) / 2 - middle) < 2, `${where}: the amount is centred against the two lines`);
    }
    if (result.page === "39 empty") {
      assert.ok(result.hint, `${where}: the hint`);
      assert.equal(result.hint.font, "17px");
      // rules_global.items_page point 3 (29 Dec 2026): no Find item; the three buttons of one width under the hint.
      assert.equal(result.hint.input, false, `${where}: no Find item`);
      assert.deepEqual(result.buttons.map((button) => button.text), ["Add from starter list", "Upload items", "+ New item"], `${where}: the three buttons and nothing else`);
      let above = result.hint.box.bottom - 8;
      for (const [index, button] of result.buttons.entries()) {
        assert.ok(button.box.top - above >= 8 && (index === 0 || button.box.top - above < 16), `${where}: one under the other, under the hint`);
        assert.ok(Math.abs(button.box.width - result.buttons[0].box.width) < 0.5, `${where}: one width`);
        assert.equal(button.lines, 1, `${where} / ${button.text}: one line`);
        above = button.box.bottom;
      }
    }
    if (result.page === "39 items") {
      assert.equal(result.hint, null, `${where}: no hint with items`);
      // rules_global.items_page point 4, PHONE (30 Dec 2026): one row above Find item; no second one after the items.
      const adds = result.buttons.filter((button) => /new item|starter|upload/i.test(`${button.name} ${button.text}`));
      assert.deepEqual(adds.map((button) => button.name), ["New item", "Add from starter list", "Upload items"], `${where}: the three add buttons, once each, in this order (items_page point 4)`);
      for (const button of adds) assert.ok(button.box.bottom <= result.find.top + 0.5, `${where} / ${button.name}: above Find item`);
    }
    if (result.page === "24") {
      for (const tile of result.tiles) {
        assert.equal(tile.bg, "rgb(241, 245, 249)", `${where} / ${tile.name}: soft tile`);
        assert.equal(tile.left, tile.top, `${where} / ${tile.name}: no left edge (only the even hairline)`);
        // 16b b (17 Dec 2026): on the grey page the soft tile has the 1px #E2E8F0 hairline all round (was no border).
        assert.equal(tile.top, "1px", `${where} / ${tile.name}: the 1px hairline`);
        assert.equal(tile.amountOverflow, false, `${where} / ${tile.name}: GH₵12,345.00 is not clipped`);
        assert.ok(parseFloat(tile.amountFont) <= 22 && parseFloat(tile.amountFont) >= 17, `${where} / ${tile.name}: the amount is 22px at most (${tile.amountFont})`);
        assert.equal(tile.labelLines, 1, `${where} / ${tile.name}: the label is one line`);
      }
      assert.ok(result.chips.length > 0, `${where}: the transaction cards have their chips`);
      for (const chip of result.chips) assert.ok(chip.box.right <= chip.card.right + 0.5, `${where}: a chip stays inside its card`);
    }
  }
});

// 30 in the real app (header, no bottom bar on 30): a cash sale with the receipts flag on (online and offline,
// where the offline line shows) and off. Every button on one line, no sideways scroll. "Fits without scrolling"
// at 360x740: the last control ends inside the screen before any scroll. (The page area always keeps
// the shell's 112px bottom padding, so the area itself can scroll into that empty space; that is not counted.)
// V2-4: on the phone a cash sale ends on Sell with the strip; its 30 is opened by the strip's Details, in view mode
// (no New sale), so the last control is Done (it was New sale).
async function visit30(env, offline, width, height) {
  let result = null;
  await withEdgeApp({ seeds: SEEDS, env }, async (app) => {
    await app.open("base", width, height);
    await app.send("Network.enable");
    await app.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await app.steps(["sell:amount", "^5$", "^Done", "^Details$"]);
    await app.shows(" Done$");
    await sleep(300);
    const m = await app.measure();
    const extra = await app.evaluate(`(() => ({ offline: !!document.querySelector("[data-receipt-offline]"), scrollTop: document.querySelector("[data-page-area]").scrollTop }))()`);
    await app.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    result = { m, ...extra };
  });
  return result;
}

const CASES_30 = [["on online", { VITE_ENABLE_POS_RECEIPTS: "true" }, false], ["on offline", { VITE_ENABLE_POS_RECEIPTS: "true" }, true], ["off", {}, false]];

test("30 in the real app at 340, 360 and 393px wide: stacked buttons on one line, no sideways scroll", { skip, timeout: 600_000 }, async () => {
  for (const [name, env, offline] of CASES_30) {
    for (const width of WIDTHS) {
      const label = `30 flag ${name} ${width}x740`;
      const { m, offline: lineShown } = await visit30(env, offline, width, 740);
      assert.ok(m.scrollWidth <= m.innerWidth, `${label}: no sideways scroll`);
      const main = m.controls.filter((c) => ["Send receipt", "Copy receipt", "PDF receipt", "Done", "New sale"].includes(c.text));
      assert.deepEqual(main.map((c) => c.text), name === "off" ? ["Done"] : ["Send receipt", "Copy receipt", "PDF receipt", "Done"], `${label}: the buttons in order (view mode: no New sale)`);
      for (const c of main) assert.equal(c.lines, 1, `${label}: ${c.text} on one line`);
      assert.equal(lineShown, offline, `${label}: the offline line only offline`);
    }
  }
});

test("30 fits without scrolling at 360x740 (receipts on online, receipts off)", { skip, timeout: 300_000 }, async () => {
  for (const [name, env, offline] of CASES_30.filter(([name]) => name !== "on offline")) {
    const { m, scrollTop } = await visit30(env, offline, 360, 740);
    const last = m.controls.find((c) => c.text === "Done");
    assert.equal(scrollTop, 0);
    assert.ok(last.bottom <= m.innerHeight + 0.5, `30 flag ${name} 360x740: Done ends at ${last.bottom} of ${m.innerHeight}`);
  }
});

// Owner's decision (20 Nov 2026): with the receipts flag on AND offline, New sale ended 9px below the screen at
// 360x740 (749 of 740), so the check circle at the top of 30 is 16px smaller (80px, every state); nothing else
// changed. PDF RECEIPT BUTTON (26 Dec 2026): one more 56px button above Done, so offline Done starts below the fold;
// it is reached by scrolling, whole.
test("30 at 360x740, receipts on and offline: 80px check circle, Done fully visible at the end of the scroll", { skip, timeout: 300_000 }, async () => {
  let circle = null;
  let result = null;
  await withEdgeApp({ seeds: SEEDS, env: CASES_30[1][1] }, async (app) => {
    await app.open("base", 360, 740);
    await app.send("Network.enable");
    await app.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await app.steps(["sell:amount", "^5$", "^Done", "^Details$"]); // V2-4: 30 in view mode, opened by the strip
    await app.shows(" Done$");
    await sleep(300);
    circle = await app.evaluate(`(() => { const r = document.querySelector("[data-check-circle]").getBoundingClientRect(); return { width: r.width, height: r.height, offline: !!document.querySelector("[data-receipt-offline]"), scrollTop: document.querySelector("[data-page-area]").scrollTop }; })()`);
    await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = area.scrollHeight; return true; })()`);
    await sleep(200);
    result = await app.measure();
    await app.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  });
  assert.deepEqual([circle.width, circle.height], [80, 80], "the check circle is 80px");
  assert.equal(circle.offline, true, "the offline line shows");
  assert.equal(circle.scrollTop, 0);
  const last = result.controls.find((c) => c.text === "Done");
  assert.ok(last.bottom <= result.innerHeight + 0.5, `Done ends at ${last.bottom} of ${result.innerHeight}`);
});

// Item 5: no " · " joins two facts in these screens' text. Named exceptions: 30's "Today · {time}" under the
// amount and the "MoMo · you confirmed" method label (one label, as on 56); 24's "Today · dd/mm/yyyy" under the
// title (its own wiring rule). None of them is a line these items replace.
test("scan: no ' · ' joins two facts on 16, 30, 39 and 24", async () => {
  for (const page of await pages()) {
    let text = page.html.replace(/<[^>]+>/g, "\n");
    text = text.replace(/Today · \d{2}:\d{2}/, "").replace("MoMo · you confirmed", "").replace(/Today · \d{2}\/\d{2}\/\d{4}/, "");
    assert.doesNotMatch(text, / · /, `${page.name}: no facts joined with " · "`);
  }
});
