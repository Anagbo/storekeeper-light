import { displayName } from "../../lib/displayName.js";
import { formatDate, formatTime } from "../../lib/formatDate.js";
import { formatQuantity, isQuantityMilli } from "../../lib/quantity.js";
import { isReceiptNo } from "../../lib/receiptNo.js";
import { posText as t } from "../i18n.js";
import { dueLineParts, receiptDueLines } from "../receiptDueLine.js";
import { creditSaleSummary, formatDateTime, receiptShop } from "../receiptTemplates.js";
import { bold, clean, fitText, GREEN, GREY, regular, RULE, splitRows, STRIPE, TINT, WHITE, wrapText } from "./buildInvoice.js";
import { createPdf } from "./pdfWriter.js";

// rules_global.pdf_receipt: the receipt of a sale (30, 31) or of a payment (28) as an A5 page in the invoice's style.
// Its figures are those of the text receipt: `sale` comes from saleReceiptFields or creditSaleReceiptFields
// (receiptTemplates.js), `payment` from paymentReceiptFields (paymentReceipts.js); one of the two is given.
// PRIVATE: receiptDetails reads the fields it needs BY NAME and nothing else reaches the page (no cost, no phone
// number of the customer, no Ghana Card number).

const PAGE = { width: 420, height: 595 };
const LEFT = 32;
const RIGHT = PAGE.width - LEFT;
const WIDTH = RIGHT - LEFT;
const TOP = 36;
const BOTTOM = 536; // the footer starts below
const COLUMNS = { item: LEFT + 10, quantity: 214, price: 298, amount: RIGHT - 10 };
const ITEM_WIDTH = 126;
const ROW = { height: 21, lineHeight: 12 };
const HEADING_HEIGHT = 28;
const TOTAL_ROW = 18;

const isMoney = (value) => Number.isSafeInteger(value) && value >= 0;

function money(record, field) {
  if (!isMoney(record[field])) throw new TypeError(`The receipt has no valid ${field}.`);
  return record[field];
}

function saleDetails(sale) {
  const totalPesewas = money(sale, "totalPesewas");
  // The fields of a sale that is wholly paid have no owed part.
  const owedPesewas = sale.owedPesewas === undefined ? 0 : money(sale, "owedPesewas");
  const parts = { cashPesewas: money(sale, "cashPesewas"), momoPesewas: money(sale, "momoPesewas") };
  const lines = (sale.items ?? []).map((line) => ({
    name: clean(line.name),
    quantityMilli: line.quantityMilli,
    unit: line.unit,
    unitPricePesewas: line.unitPricePesewas,
    amountPesewas: money(line, "amountPesewas")
  }));
  if (totalPesewas === 0 || parts.cashPesewas + parts.momoPesewas + owedPesewas !== totalPesewas) {
    throw new RangeError("The receipt payment parts do not match the sale total.");
  }
  if (lines.length && lines.reduce((sum, line) => sum + line.amountPesewas, 0) !== totalPesewas) {
    throw new RangeError("Sale items do not match the recorded sale total.");
  }
  return {
    receiptNo: isReceiptNo(sale.receiptNo) ? sale.receiptNo : "",
    lines,
    totalPesewas,
    ...parts,
    owedPesewas,
    payBy: formatDate(sale.dueDate || ""),
    // Under Owed only, as in the text. Saved as credit (31) always says the balance, as its text does.
    nowOwesPesewas: sale.savedAsCredit ? money(sale, "nowOwesPesewas")
      : owedPesewas > 0 && isMoney(sale.nowOwesPesewas) ? sale.nowOwesPesewas : null,
    savedAsCredit: Boolean(sale.savedAsCredit),
    timestamp: sale.timestamp,
    // The due line of the text of Saved as credit; the text of a sale on 30 has none.
    dueLines: sale.savedAsCredit ? receiptDueLines(sale.debt, sale.nowOwesPesewas).map(dueLineParts) : []
  };
}

// A payment has no number (owner, 26 Dec 2026): the date, the name and the amount say which one it is.
function paymentDetails(payment) {
  const parts = { cashPesewas: money(payment, "cashPesewas"), momoPesewas: money(payment, "momoPesewas") };
  const customerName = clean(displayName(payment.customerName));
  if (!customerName || parts.cashPesewas + parts.momoPesewas === 0) throw new TypeError("The payment has no customer or no amount.");
  return {
    customerName,
    receivedPesewas: parts.cashPesewas + parts.momoPesewas,
    ...parts,
    balancePesewas: money(payment, "personOwedPesewas"),
    // The line of the text receipt: Next payment with a plan, Due on for a debt with a date.
    dueLines: receiptDueLines(payment.plan, payment.remainingPesewas).map(dueLineParts)
  };
}

// Everything the receipt says. An invalid time throws.
export function receiptDetails({ sale, payment }) {
  const record = payment ?? sale;
  const shop = receiptShop(record.shopName, record.shopDetails);
  return {
    shop: { name: clean(shop.name), address: clean(shop.address), phone: clean(shop.phone) },
    date: formatDateTime(record.timestamp),
    ...(payment ? { payment: paymentDetails(payment) } : { sale: saleDetails(sale) })
  };
}

// The Receipt no., or for a payment and a sale without a number: Receipt dd-mm-yyyy HH-mm.
export function receiptFileName({ sale, payment }) {
  if (!payment && isReceiptNo(sale.receiptNo)) return `${sale.receiptNo}.pdf`;
  const when = new Date((payment ?? sale).timestamp);
  return `${t("receipt.word")} ${formatDate(when).replaceAll("/", "-")} ${formatTime(when).replaceAll(":", "-")}.pdf`;
}

// The finished document of createPdf: await its save(deflate) for the bytes. formatMoney writes an amount in the
// shop's currency; fonts is createPdf's { regular, bold }.
export function buildReceipt({ sale, payment, formatMoney, fonts }) {
  const details = receiptDetails({ sale, payment });
  const pdf = createPdf({ fonts, width: PAGE.width, height: PAGE.height, title: receiptFileName({ sale, payment }).replace(/\.pdf$/, "") });
  const wrap = (text, width, style, most) => wrapText(pdf, text, width, style, most);
  const fit = (text, width, style) => fitText(pdf, text, width, style);

  let page = pdf.addPage();
  let y = drawHead();
  if (details.payment) {
    drawPayment(details.payment);
    drawFooter(1, 1);
    return pdf;
  }

  // The mint bar and the lines under it.
  const { bar, list } = details.sale.savedAsCredit ? creditTotals(details.sale)
    : { bar: [t("split.total"), formatMoney(details.sale.totalPesewas)], list: totalRows(details.sale) };
  const totals = measured(list);
  const rows = details.sale.lines.map((line) => {
    const names = wrap(line.name, ITEM_WIDTH, regular(9), 3);
    return {
      names,
      quantity: isQuantityMilli(line.quantityMilli) ? formatQuantity(line.quantityMilli, line.unit) : "",
      price: isMoney(line.unitPricePesewas) ? formatMoney(line.unitPricePesewas) : "",
      amount: formatMoney(line.amountPesewas),
      height: ROW.height + (names.length - 1) * ROW.lineHeight
    };
  });
  // A sale by amount only has no lines and no table, as in the text. The parts under the table stay together.
  const under = totals.reduce((sum, { parts }) => sum + parts.length * TOTAL_ROW, 0);
  const pages = rows.length ? splitRows(rows, BOTTOM - y - HEADING_HEIGHT, BOTTOM - TOP - HEADING_HEIGHT, 78 + under) : [[]];
  pages.forEach((pageRows, index) => {
    if (index) {
      page = pdf.addPage();
      y = TOP;
    }
    if (pageRows.length) drawTable(pageRows);
    if (index === pages.length - 1) drawTotals(bar, totals);
    drawFooter(index + 1, pages.length);
  });
  return pdf;

  function drawHead() {
    const title = page.text(t("receipt.word"), RIGHT, TOP + 18, { ...bold(21, GREEN), align: "right" });
    if (details.sale?.receiptNo) page.text(`${t("receipt.number")} ${details.sale.receiptNo}`, RIGHT, TOP + 35, { ...bold(9), align: "right" });
    let line = TOP + 16;
    for (const text of wrap(details.shop.name, WIDTH - title - 20, bold(15, GREEN), 2)) {
      page.text(text, LEFT, line, bold(15, GREEN));
      line += 18;
    }
    // The receipt number stands at the right of these lines.
    for (const text of [...wrap(details.shop.address, 190, regular(9), 3), ...wrap(details.shop.phone, 190, regular(9), 1)]) {
      page.text(text, LEFT, line, regular(9, GREY));
      line += 12;
    }

    const top = Math.max(line, TOP + 46) + 4;
    const names = details.payment ? wrap(details.payment.customerName, 200, bold(12), 2) : [];
    const height = 42 + Math.max(0, names.length - 1) * 14;
    page.rect(LEFT, top, WIDTH, height, { fill: TINT, radius: 8 });
    if (details.payment) {
      page.text(t("receipt.receivedFrom"), LEFT + 12, top + 15, regular(8.5, GREY));
      names.forEach((text, index) => page.text(text, LEFT + 12, top + 31 + index * 14, bold(12)));
    }
    const [x, align] = details.payment ? [RIGHT - 12, "right"] : [LEFT + 12, "left"];
    page.text(t("receipt.date"), x, top + 15, { ...regular(8.5, GREY), align });
    page.text(details.date, x, top + 31, { ...bold(10.5), align });
    return top + height + 16;
  }

  function drawTable(pageRows) {
    const white = bold(9, WHITE);
    page.rect(LEFT, y, WIDTH, ROW.height, { fill: GREEN, radius: 5 });
    page.text(t("items.nameFallback"), COLUMNS.item, y + 14, white);
    page.text(t("invoice.quantity"), COLUMNS.quantity, y + 14, { ...white, align: "right" });
    page.text(t("invoice.price"), COLUMNS.price, y + 14, { ...white, align: "right" });
    page.text(t("expense.amount"), COLUMNS.amount, y + 14, { ...white, align: "right" });
    y += HEADING_HEIGHT;
    pageRows.forEach((row, index) => {
      if (index % 2 === 0) page.rect(LEFT, y, WIDTH, row.height, { fill: STRIPE });
      const base = y + 14;
      row.names.forEach((text, line) => page.text(text, COLUMNS.item, base + line * ROW.lineHeight, regular(9)));
      if (row.quantity) page.text(row.quantity, COLUMNS.quantity, base, { ...fit(row.quantity, 42, regular(9)), align: "right" });
      if (row.price) page.text(row.price, COLUMNS.price, base, { ...fit(row.price, 78, regular(9)), align: "right" });
      page.text(row.amount, COLUMNS.amount, base, { ...fit(row.amount, 74, regular(9)), align: "right" });
      y += row.height;
    });
    y += 6;
  }

  // One line for each part that was paid, none for a part of zero, with the words of the text receipt.
  function paidRows({ cashPesewas, momoPesewas }) {
    return [["saleRecorded.method.cash", cashPesewas], ["saleRecorded.method.momo", momoPesewas]]
      .filter(([, pesewas]) => pesewas > 0)
      .map(([method, pesewas]) => ({ label: t("collect.paid"), value: `${t(method)} ${formatMoney(pesewas)}` }));
  }

  function totalRows(saleParts) {
    const { owedPesewas, payBy, nowOwesPesewas } = saleParts;
    const owed = formatMoney(owedPesewas);
    return [
      ...paidRows(saleParts),
      ...(owedPesewas > 0 ? [{ label: t("saleRecorded.owedLabel"), value: payBy ? t("receipt.owedPayBy", { amount: owed, date: payBy }) : owed }] : []),
      ...(nowOwesPesewas === null ? [] : [{ label: t("saleRecorded.totalOwed"), value: formatMoney(nowOwesPesewas), strong: true }])
    ];
  }

  // Saved as credit (31): the words and lines of its text receipt. Its first line stands in the mint bar; the
  // balance, its last, is bold; then the due line.
  function creditTotals(saleParts) {
    const [bar, ...rest] = creditSaleSummary(saleParts, formatMoney);
    const summary = rest.map(([label, value], index) => ({ label, value, strong: index === rest.length - 1 }));
    return { bar, list: [...summary, ...dueRows(saleParts.dueLines)] };
  }

  function dueRows(dueLines) {
    return dueLines.map(([label, value]) => ({ label, value }));
  }

  // Each line with its style and the parts of its figure. Paid parts in brackets that do not fit beside their
  // label go to a line of their own, at the same size.
  function measured(list) {
    return list.map(({ label, value, strong }) => {
      const style = strong ? bold(10.5) : regular(10.5);
      const space = COLUMNS.amount - COLUMNS.item - pdf.measure(label, style) - 8;
      const parts = pdf.measure(value, style) > space ? value.split(/ (?=\()/) : [value];
      return { label, style, space, parts };
    });
  }

  function drawRows(lines) {
    for (const { label, style, space, parts } of lines) {
      page.text(label, COLUMNS.item, y + 12, style);
      parts.forEach((part, index) => {
        page.text(part, COLUMNS.amount, y + 12, { ...fit(part, index ? COLUMNS.amount - COLUMNS.item : space, style), align: "right" });
        y += TOTAL_ROW;
      });
    }
  }

  function drawTotals([label, figure], lines) {
    page.rect(LEFT, y, WIDTH, 32, { fill: TINT, radius: 7 });
    page.text(label, COLUMNS.item, y + 21, bold(12.5, GREEN));
    page.text(figure, COLUMNS.amount, y + 21, { ...fit(figure, 230, bold(14, GREEN)), align: "right" });
    y += 38;
    drawRows(lines);
    drawThanks();
  }

  function drawPayment({ receivedPesewas, balancePesewas, dueLines, ...parts }) {
    const received = formatMoney(receivedPesewas);
    page.text(t("collect.received"), COLUMNS.item, y + 12, regular(10.5, GREY));
    page.text(received, COLUMNS.item, y + 40, fit(received, WIDTH - 20, bold(26, GREEN)));
    y += 56;
    page.line(LEFT, y, RIGHT, y, { color: RULE });
    y += 8;
    drawRows(measured([
      ...paidRows(parts),
      balancePesewas > 0
        ? { label: t("receipt.balanceNow"), value: formatMoney(balancePesewas), strong: true }
        : { label: t("receipt.nothingOwed"), value: "", strong: true },
      ...dueRows(dueLines)
    ]));
    drawThanks();
  }

  function drawThanks() {
    page.text(t("invoice.thanks"), COLUMNS.item, y + 28, bold(11, GREEN));
  }

  function drawFooter(number, count) {
    page.line(LEFT, 548, RIGHT, 548, { color: RULE });
    const [footer] = wrap(t("invoice.footer", { shop: details.shop.name }), WIDTH - 70, regular(8), 1);
    page.text(footer, LEFT, 562, regular(8, GREY));
    if (count > 1) page.text(t("invoice.page", { n: number, m: count }), RIGHT, 562, { ...regular(8, GREY), align: "right" });
  }
}
