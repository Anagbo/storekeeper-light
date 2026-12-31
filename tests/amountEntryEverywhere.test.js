import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { toPesewas } from "../src/lib/money.js";
import { normalizeProductInput } from "../src/db/products.js";
import { prepareAddDebt } from "../src/utils/addDebt.js";
import { db } from "../src/db/db.js";
import { findButton, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// Typed amounts become pesewas in ONE place: toPesewas (src/lib/money.js), which uses the integer
// parser (src/lib/parsePesewas.js). Exponent and hex text (1e2, 0x10) is refused on every screen,
// and no screen reads an amount through floating point (wiring rule_global "amount_entry").
after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

const REFUSED = ["1e2", "0x10", "0b11", "1_000", "Infinity", "-1", "+5", "1 000", "1.2.3", "abc"];
const inputs = (tree) => [...walk(tree)].filter((node) => node.type === "input");
const buttons = (tree, label) => [...walk(tree)].filter((node) => node.type === "button" && textOf(node).includes(label));
const settle = async () => { for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setImmediate(resolve)); };

// ---- toPesewas itself ---------------------------------------------------------------------------------

test("toPesewas: integer math, and 1e2 / 0x10 and the like are refused", () => {
  for (const typed of REFUSED) assert.equal(toPesewas(typed), null, typed);
  assert.deepEqual(["20", "20.5", "20.05", "0.1", "0.01", "19.99", "20,05", ".5", "5."].map(toPesewas), [2000, 2050, 2005, 10, 1, 1999, 2005, 50, 500]);
  assert.equal(toPesewas("1.005"), 101, "floating point gave 100");
  assert.equal(toPesewas("1.255"), 126, "floating point gave 125");
  assert.equal(toPesewas(" 7 "), 700);
  assert.equal(toPesewas("99999999999999999999"), null);
});

test("toPesewas: numbers (prices stored as cedis) and blank text keep their meaning", () => {
  assert.equal(toPesewas(12.5), 1250);
  assert.equal(toPesewas(4.35), 435, "4.35 * 100 is 434.99999999999994 in floating point");
  assert.equal(toPesewas(0.1 + 0.2), 30);
  assert.equal(toPesewas(-1), null);
  assert.equal(toPesewas(""), 0, "blank text was 0 before and stays 0");
  assert.equal(toPesewas("   "), 0);
  assert.equal(toPesewas(null), null);
  assert.equal(toPesewas(undefined), null);
  assert.equal(toPesewas(Number.NaN), null);
});

// ---- 19: how much each time, amount paid today ---------------------------------------------------------

async function screen19(params) {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  return render({ type: CreditScreens, props: { route: "ALittleAtATime", params, onBack() {}, onNavigate() {}, onUpdateParams() {}, onReturnToSplit() {}, onSaveCredit() {} } });
}
const base19 = { amountPesewas: 6000, customer: { name: "Ama", totalDebtPesewas: 0 }, nextDueDate: "2099-03-07" };

test("19: How much each time refuses 1e2 and 0x10; Save plan stays off; a plain amount turns it on", async () => {
  for (const typed of ["1e2", "0x10"]) {
    const view = await screen19({ ...base19, installmentAmount: typed });
    assert.equal(findButton(view.tree, "Save plan").props.disabled, true, typed);
  }
  const ok = await screen19({ ...base19, installmentAmount: "12.50" });
  assert.equal(findButton(ok.tree, "Save plan").props.disabled, false);
});

test("19: Amount paid today refuses 1e2 and 0x10", async () => {
  for (const typed of ["1e2", "0x10"]) {
    const view = await screen19({ ...base19, installmentAmount: "1", startToday: true, todayPaymentAmount: typed });
    assert.equal(findButton(view.tree, "Save plan").props.disabled, true, typed);
  }
  const ok = await screen19({ ...base19, installmentAmount: "1", startToday: true, todayPaymentAmount: "5.05" });
  assert.equal(findButton(ok.tree, "Save plan").props.disabled, false);
});

// ---- 26 and 27: collecting ------------------------------------------------------------------------------

test("26: the amount to collect refuses 1e2 and 0x10 (Received stays off)", async () => {
  const { CollectPayPart } = await loadJsx("src/pos/DebtCollection.jsx");
  setLiveQuery(() => ({ id: "d1", amountPesewas: 20000, customerName: "Ama", status: "unpaid" }));
  const received = (typed) => findButton(render({ type: CollectPayPart, props: { params: { debtId: "d1", amount: typed }, onBack() {}, onNavigate() {}, onUpdateParams() {}, onRecordCollection() {} } }).tree, "Received");
  for (const typed of ["1e2", "0x10"]) assert.equal(received(typed).props.disabled, true, typed);
  assert.equal(received("100").props.disabled, false);
  setLiveQuery(null);
});

test("27: the split total from 26's typed amount, and 27 from 19, refuse 1e2 and 0x10", async () => {
  const { CollectSplitPayment } = await loadJsx("src/pos/DebtCollection.jsx");
  const { default: InstallmentSplitPayment } = await loadJsx("src/pos/InstallmentSplitPayment.jsx");
  setLiveQuery(() => ({ id: "d1", amountPesewas: 20000, customerName: "Ama", status: "unpaid" }));
  for (const typed of ["1e2", "0x10"]) {
    const view = render({ type: CollectSplitPayment, props: { params: { debtId: "d1", amount: typed }, onRecordCollection() {}, onBack() {}, onNavigate() {}, onUpdateParams() {} } });
    assert.equal(buttons(view.tree, "Cash").length, 0, `27 with ${typed} shows no split editor`);
    const nineteen = render({ type: InstallmentSplitPayment, props: { params: { todayPaymentAmount: typed }, onBack() {}, onNavigate() {}, onReturnTo() {}, onUpdateParams() {} } });
    assert.equal(textOf(nineteen.tree), "", `27 from 19 with ${typed}`);
  }
  const good = render({ type: CollectSplitPayment, props: { params: { debtId: "d1", amount: "100" }, onRecordCollection() {}, onBack() {}, onNavigate() {}, onUpdateParams() {} } });
  assert.ok(buttons(good.tree, "Cash").length > 0, "27 with a plain amount shows the editor");
  assert.match(textOf(good.tree), /(?<!GH)₵100\.00/);
  setLiveQuery(null);
});

// ---- 34 (new person) and 18 --------------------------------------------------------------------------------

test("34: no typed amount on the new person form (wiring 34 \"No amount field on 34\", 15 Nov 2026)", async () => {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  for (const params of [{ amountPesewas: 5000 }, { manualDebt: true, flow: "add_debt" }]) {
    const view = render({ type: CreditScreens, props: { route: "NewPerson", params, onBack() {}, onNavigate() {} } });
    assert.equal(inputs(view.tree).length, 3, JSON.stringify(params));
    assert.equal(inputs(view.tree).some((node) => node.props?.type === "number" || node.props?.inputMode === "decimal"), false, JSON.stringify(params));
  }
  const source = readFileSync(new URL("../src/pos/CreditScreens.jsx", import.meta.url), "utf8");
  const newPerson = source.slice(source.indexOf("function NewPerson"), source.indexOf("function WhenWillTheyPay"));
  assert.doesNotMatch(newPerson, /toPesewas|parseFloat|\bNumber\(/);
});

test("18: the screen takes its amounts from the sale in whole pesewas (no typed field to parse)", async () => {
  const source = readFileSync(new URL("../src/pos/CreditScreens.jsx", import.meta.url), "utf8");
  const when = source.slice(source.indexOf("function WhenWillTheyPay"), source.indexOf("function ALittleAtATime"));
  assert.doesNotMatch(when, /toPesewas|parseFloat|\bNumber\(/);
});

// ---- Sell (15): number pad ---------------------------------------------------------------------------------

test("15: the pad builds an exact amount; 1250 on the pad is saved as 125000 pesewas (through 55)", async () => {
  const { default: Sell } = await loadJsx("src/pos/Sell.jsx");
  const went = [];
  const view = render({ type: Sell, props: { params: {}, onNavigate: (...a) => went.push(a) } });
  for (const key of ["1", "2", "5", "0"]) {
    // Exact text: findButton matches by "includes", and the shared keypad has 00 after 0 (15 Nov 2026).
    [...walk(view.tree)].find((node) => node.type === "button" && textOf(node) === key).props.onClick();
    view.rerender();
  }
  assert.match(textOf(view.tree), /1,250\.00/);
  // one_path_select_first (ITEM 27): Next hands the exact pesewas to 55, which saves them.
  const next = [...walk(view.tree)].find((node) => node.type === "button" && /^Next · /.test(textOf(node).trim()));
  assert.equal(next.props.disabled, false);
  next.props.onClick();
  assert.deepEqual(went, [["ReviewAndPay", { amountPesewas: 125000, saleItems: [] }]]);
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  const sales = [];
  const review = render({ type: ReviewAndPay, props: { params: went[0][1], onBack() {}, onNavigate() {}, onUpdateParams() {}, onSaveSale: async (sale) => { sales.push(sale); return { id: "t1" }; } } });
  buttons(review.tree, "Done").at(-1).props.onClick();
  // GH₵1,250.00 is above the GH₵1,000.00 large-amount limit (brief 3.12): Yes, save continues the save.
  review.rerender();
  await buttons(review.tree, "Yes, save").at(-1).props.onClick();
  await settle();
  assert.equal(sales.at(-1)?.amountPesewas, 125000);
  assert.deepEqual(sales.at(-1)?.saleItems, [], "a keypad sale is saved with no lines");
});

// ---- suppliers ---------------------------------------------------------------------------------------------

test("suppliers: Money spent refuses 1e2 and 0x10 (Save stays off)", async () => {
  const { SpentMoney } = await loadJsx("src/pos/SupplierScreens.jsx");
  const saveOff = (typed) => {
    const view = render({ type: SpentMoney, props: { onBack() {}, onNavigate() {}, onSave: async () => {} } });
    inputs(view.tree)[0].props.onChange({ target: { value: typed } });
    view.rerender();
    return buttons(view.tree, "Save").at(-1).props.disabled;
  };
  for (const typed of ["1e2", "0x10"]) assert.equal(saveOff(typed), true, typed);
  assert.equal(saveOff("12.50"), false);
});

// Since 16 Nov 2026 (rules_global.amount_entry) typed amount fields ignore 1e2 and 0x10 outright: the
// field keeps what it had, so they are never read as 100 or 16.
test("suppliers: the amount already paid on stock bought on credit ignores 1e2 and 0x10", async () => {
  const { StockOnCredit } = await loadJsx("src/pos/SupplierScreens.jsx");
  setLiveQuery(() => []);
  const typeIn = (typed) => {
    const view = render({ type: StockOnCredit, props: { params: { amountPesewas: 50000, category: "stock" }, onBack() {}, onSaveExpense: async () => {} } });
    const field = () => inputs(view.tree).find((node) => node.props?.inputMode === "decimal");
    const before = field().props.value;
    field().props.onChange({ target: { value: typed } });
    view.rerender();
    return { before, value: field().props.value, saveOff: buttons(view.tree, "Save").at(-1).props.disabled };
  };
  for (const typed of ["1e2", "0x10"]) {
    const result = typeIn(typed);
    assert.equal(result.value, result.before, `${typed} is ignored: the field keeps what it had`);
  }
  const plain = typeIn("100");
  assert.deepEqual([plain.value, plain.saveOff], ["100", false], "a plain amount");
  setLiveQuery(null);
});

test("suppliers: paying a supplier ignores 1e2 and 0x10", async () => {
  const { YouOweSuppliers } = await loadJsx("src/pos/SupplierScreens.jsx");
  setLiveQuery(() => [{ id: "s1", name: "Kofi", balancePesewas: 50000, dueStatus: "none" }]);
  const typeIn = (typed) => {
    const view = render({ type: YouOweSuppliers, props: { onBack() {}, onPay: async () => {} } });
    buttons(view.tree, "Pay").at(0).props.onClick();
    view.rerender();
    const field = () => inputs(view.tree).filter((node) => node.props?.inputMode === "decimal").at(-1);
    field().props.onChange({ target: { value: typed } });
    view.rerender();
    return { value: field().props.value, payOff: buttons(view.tree, "Record payment").at(-1).props.disabled };
  };
  for (const typed of ["1e2", "0x10"]) assert.equal(typeIn(typed).value, "500.00", `${typed} is ignored: the field keeps the balance`);
  assert.deepEqual(typeIn("100"), { value: "100", payOff: false });
  setLiveQuery(null);
});

// ---- setup (items) ---------------------------------------------------------------------------------------------

test("setup: an item price refuses 1e2 and 0x10; typed cedis are stored as whole pesewas", () => {
  for (const typed of ["1e2", "0x10"]) assert.throws(() => normalizeProductInput({ name: "Rice", price: typed }), /valid item price/, typed);
  assert.equal(normalizeProductInput({ name: "Rice", price: "12.5" }).defaultPricePesewas, 1250);
  assert.equal(normalizeProductInput({ name: "Rice", price: "4.35" }).defaultPricePesewas, 435);
});

// ---- legacy add-debt helper ---------------------------------------------------------------------------------

test("legacy add-debt: the amount and the amount each time refuse 1e2 and 0x10", () => {
  const base = { customerName: "Ama", ghanaCardNumber: "" };
  for (const typed of ["1e2", "0x10"]) {
    assert.throws(() => prepareAddDebt({ ...base, amount: typed }), /debt amount/i, typed);
    assert.throws(() => prepareAddDebt({ ...base, amount: "100", isInstallmentPlan: true, installmentAmount: typed }), undefined, typed);
  }
  assert.equal(prepareAddDebt({ ...base, amount: "12.50" }).amountPesewas, 1250);
});

// ---- nothing in src converts a typed amount any other way ------------------------------------------------------------

function sourceFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(js|jsx)$/.test(name) ? [path] : [];
  });
}

// Every Number( in src that is not the parser, with the reason it is not a typed amount.
const NUMBER_ALLOWED = [
  ["config/plans.js", "Number(raw)", "price from the build environment, checked as digits first"],
  ["db/receiptNumber.js", "Number(match[2])", "the running number of a restored receipt_no, digits checked by the pattern first"],
  ["db/debts.js", "Number(right.id === debtResult.id)", "a boolean in a sort"],
  ["export/saleTables.js", "sales: Number(sales)", "a BigInt line total of saved records back to whole pesewas for a cell of the file; lineSales only gives safe amounts"],
  ["export/saleTables.js", "sales: Number(unexplained)", "a BigInt rest of a saved sale, its total less its lines, back to whole pesewas for a cell of the file"],
  ["export/stockNowTable.js", "Number(left === null) - Number(right === null)", "booleans in a sort"],
  ["export/stockNowTable.js", "[id, Number(pesewas)]", "the BigInt value of an item on the shelf back to whole pesewas for a cell of the file"],
  ["lib/blendedProfit.js", "Number(big)", "a BigInt Estimated profit back to whole pesewas, checked as safe first (rules_global.blended_profit)"],
  ["lib/formatDate.js", "Number(match[", "digits of an ISO date"],
  ["lib/formatGhs.js", "Number(minorUnits)", "shows whole pesewas (minor units, 1G-2), nothing is parsed"],
  ["lib/quantity.js", "Number(total)", "a BigInt line total back to whole pesewas, checked as safe first (data model 1E)"],
  ["lib/quantity.js", "Number(match[", "a typed quantity, not money: digits only, checked by the pattern first (stock)"],
  ["lib/subscriptionTrial.js", "Number(value)", "trial length from the build environment"],
  ["pos/historyRows.js", "Number(timestamp)", "a timestamp (moved from DebtCollection.jsx, 16 Nov 2026)"],
  ["pos/DebtCollection.jsx", "Number(debt.lastReminderAt)", "a timestamp"],
  ["pos/viewerHomeFigures.js", "Number(totalPesewas)", "the BigInt value of a shop's shelf back to whole pesewas, checked as safe right after"],
  ["pos/invoice/pdfWriter.js", "Number(value.toFixed(3))", "a position or size on the PDF page without trailing zeros"],
  ["pos/momoConfig.js", "Number(text)", "fee from the build environment, checked as digits first"],
  ["pos/planPayments.js", "Number(payment.createdAt)", "a timestamp"],
  ["pos/receiptTemplates.js", "Number(year)", "digits of an ISO date"],
  ["pos/reminderLabel.js", "Number(lastReminderAt)", "a timestamp"],
  ["theme/rowStripe.js", "Math.min(MAX_STRIPE, Number(value))", "the stripe percentage from the build environment, checked as digits first (rules_global.row_stripes)"],
  ["upload/numbers.js", "return { value: Number(pesewas) }", "a BigInt amount from the digits of a file, checked against the server's highest amount first; toPesewas would read 1,250 as 1.25"],
  ["upload/numbers.js", "Number(BigInt(whole + fraction.padEnd(digits, \"0\")))", "a BigInt quantity from the digits of a file, not money, nine whole digits at most"],
  ["utils/returnsCounted.js", "Number((2n * BigInt(total) * BigInt(part) + divisor) / (2n * divisor))", "a BigInt part of a saved line's total back to whole pesewas, never more than the safe total (returns)"],
  ["utils/runOut.js", "Number(daysLeft)", "a BigInt count of days, 14 or less, not money (rules_global.stock_leftovers)"],
  ["utils/runOut.js", "Number(rate.daysLeft)", "the same count of days for the exported Stock now, however long, not money"],
  ["utils/stockBatches.js", "Number((BigInt(totalPesewas) * BigInt(quantity)) / BigInt(quantityMilli))", "a BigInt part of a line total back to whole pesewas, never more than the safe total (rules_global.batch_engine)"],
  ["utils/whatSells.js", "Number(milli)", "a BigInt sum of sold quantities back to thousandths, only when it is a safe number (rules_global.what_sells)"]
];
// Every "* 100" in src that is not the parser: percentages.
const TIMES_100_ALLOWED = [
  ["export/buildCsv.js", "Math.round(part * 100)", "Profit counted on as a whole percentage in the exported CSV"],
  ["export/buildWorkbook.js", "(profit / sales) * 100", "Profit per 100 of sales on the By shop sheet"],
  ["export/buildWorkbook.js", "/${at.sales}${row}*100)`", "the same, as the text of the sheet's formula"],
  ["pos/DebtCollection.jsx", "planProgress.progress * 100", "a percentage"],
  ["pos/ManualDebtScreens.jsx", "debt.installmentAmount) * 100", "a percentage"]
];
// Every parseInt and parseFloat in src: none is an amount.
const PARSE_ALLOWED = [
  ["pos/invoice/pdfWriter.js", "parseInt(part, 16)", "two hex digits of a colour of the invoice"],
  ["pos/useSalePanel.js", "parseFloat(paddingTop) + parseFloat(paddingBottom)", "the padding of the box of the sale lines in px, as the browser computed it"],
  ["theme/colourMath.js", "parseInt(value.slice(i, i + 2), 16)", "two hex digits of a palette colour"]
];

test("no file in src converts a typed amount with parseFloat, parseInt, Number or * 100 (only reviewed non-amount uses remain)", () => {
  const root = fileURLToPath(new URL("../src", import.meta.url));
  const problems = [];
  for (const path of sourceFiles(root)) {
    const name = path.slice(root.length + 1).replaceAll("\\", "/");
    if (name === "lib/parsePesewas.js") continue;
    readFileSync(path, "utf8").split(/\r?\n/).forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, "");
      const where = `${name}:${index + 1}: ${code.trim().slice(0, 100)}`;
      if (/\bparseFloat\s*\(|\bparseInt\s*\(|Number\.parse(Float|Int)/.test(code) && !PARSE_ALLOWED.some(([file, text]) => name === file && code.includes(text))) problems.push(where);
      if (/(?<![\w.])Number\s*\(/.test(code) && !NUMBER_ALLOWED.some(([file, text]) => name === file && code.includes(text))) problems.push(where);
      if (/\*\s*100\b|\b100\s*\*/.test(code) && !TIMES_100_ALLOWED.some(([file, text]) => name === file && code.includes(text))) problems.push(where);
    });
  }
  assert.deepEqual(problems, []);
});

test("the parser file is the only place that turns amount text into numbers, and toPesewas calls it", () => {
  const money = readFileSync(new URL("../src/lib/money.js", import.meta.url), "utf8");
  assert.match(money, /parseAmountToPesewas/);
  assert.doesNotMatch(money, /Math\.round|Number\(/);
});
