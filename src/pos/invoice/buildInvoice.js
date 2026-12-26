import { formatDate } from "../../lib/formatDate.js";
import { formatPhoneForDisplay } from "../../lib/phoneNumber.js";
import { formatQuantity, isQuantityMilli } from "../../lib/quantity.js";
import { isReceiptNo } from "../../lib/receiptNo.js";
import { posText as t } from "../i18n.js";
import { formatDateTime } from "../receiptTemplates.js";
import { createPdf } from "./pdfWriter.js";

// rules_global.invoice: the invoice of ONE credit sale, made again at any time from the stored sale. The
// figures are those of the sale day, never today's debt.
// PRIVATE: a stored sale and its lines also hold costs, stock, the customer's phone and Ghana Card number.
// invoiceDetails reads the fields it needs BY NAME and nothing else reaches the page.

const PAGE = { width: 595, height: 842 };
const LEFT = 48;
const RIGHT = PAGE.width - LEFT;
const WIDTH = RIGHT - LEFT;
const TOP = 48;
const BOTTOM = 774; // the footer starts below
const COLUMNS = { item: LEFT + 12, quantity: 315, price: 419, amount: RIGHT - 12 };
const ITEM_WIDTH = 190;
const ROW = { height: 24, lineHeight: 13 };
const HEADING_HEIGHT = 32;

// The look and the text helpers are exported for the PDF receipt (buildReceipt.js), which has the same style.
export const GREEN = "#064E3B";
export const TINT = "#D1FAE5";
export const INK = "#0F172A";
export const GREY = "#475569";
export const RULE = "#CBD5E1";
export const STRIPE = "#F8FAFC";
export const WHITE = "#FFFFFF";
export const regular = (size, color = INK) => ({ font: "regular", size, color });
export const bold = (size, color = INK) => ({ font: "bold", size, color });

// One line of plain text: line breaks and every kind of space become one space.
export const clean = (value) => (typeof value === "string" ? value.normalize("NFC").replace(/[\s\p{Cc}]+/gu, " ").trim() : "");
const isMoney = (value) => Number.isSafeInteger(value) && value >= 0;

function money(sale, field) {
  if (!isMoney(sale[field])) throw new TypeError(`The sale has no valid ${field}.`);
  return sale[field];
}

// The lines of the sale. A sale by amount only is saved with one line that has a name and a total and no
// unit price: its quantity and price stay empty.
function invoiceLines(sale) {
  const stored = typeof sale.items_json === "string" ? JSON.parse(sale.items_json) : sale.items_json;
  const lines = (Array.isArray(stored) ? stored : []).map((line) => ({
    name: clean(line.name),
    quantityMilli: line.quantityMilli,
    unit: line.unit,
    unitPricePesewas: line.unitPricePesewas,
    totalPesewas: line.total_amount
  }));
  if (!lines.length) return [{ name: clean(sale.itemDescription), totalPesewas: sale.total_amount }];
  if (lines.reduce((sum, line) => sum + line.totalPesewas, 0) !== sale.total_amount) {
    throw new RangeError("Sale items do not match the recorded sale total.");
  }
  return lines;
}

// Everything the invoice says about the sale and the shop. payBy: the first date of an older sale's
// instalment plan (payBy.js), used only when the sale has no first due date and no due date of its own.
export function invoiceDetails({ sale, shop, payBy = "" }) {
  if (!isReceiptNo(sale?.invoice_no)) throw new TypeError("The sale has no invoice number.");
  const totalPesewas = money(sale, "total_amount");
  const paidPesewas = money(sale, "cashReceivedPesewas") + money(sale, "momoReceivedPesewas");
  const owedPesewas = money(sale, "creditExtendedPesewas");
  if (paidPesewas + owedPesewas !== totalPesewas) throw new RangeError("The payment parts do not match the sale total.");
  return {
    invoiceNo: sale.invoice_no,
    customerName: clean(sale.customer_name),
    // Dates as on the text receipt of a sale: dd/mm/yyyy, no month name and no weekday. An invalid sale time throws.
    date: formatDateTime(new Date(sale.createdAt).getTime()),
    payBy: formatDate(sale.firstDueDate || sale.dueDate || payBy || ""),
    lines: invoiceLines(sale),
    totalPesewas,
    paidPesewas,
    owedPesewas,
    shop: {
      name: clean(shop?.name),
      address: clean(shop?.address),
      phone: clean(shop?.phone),
      momoNumber: clean(shop?.momoReceivingNumber),
      momoNetwork: clean(shop?.momoReceivingNetwork)
    }
  };
}

// The finished document of createPdf: await its save(deflate) for the bytes. formatMoney writes an amount
// in the shop's currency; fonts is createPdf's { regular, bold }.
export function buildInvoice({ sale, shop, payBy, formatMoney, fonts }) {
  const details = invoiceDetails({ sale, shop, payBy });
  const pdf = createPdf({ fonts, width: PAGE.width, height: PAGE.height, title: details.invoiceNo });
  const wrap = (text, width, style, most) => wrapText(pdf, text, width, style, most);
  const fit = (text, width, style) => fitText(pdf, text, width, style);

  const rows = details.lines.map((line) => {
    const names = wrap(line.name, ITEM_WIDTH, regular(10), 3);
    const priced = isMoney(line.unitPricePesewas) && isQuantityMilli(line.quantityMilli);
    return {
      names,
      quantity: priced ? formatQuantity(line.quantityMilli, line.unit) : "",
      price: priced ? formatMoney(line.unitPricePesewas) : "",
      amount: formatMoney(line.totalPesewas),
      height: ROW.height + (names.length - 1) * ROW.lineHeight
    };
  });

  // The parts under the table, measured before they are drawn: they stay together on the last page.
  const momo = details.shop.momoNumber && details.shop.momoNetwork
    ? wrap(t("invoice.momo", { network: details.shop.momoNetwork, number: formatPhoneForDisplay(details.shop.momoNumber), shop: details.shop.name }), 330, bold(10.5), 3)
    : [];
  const closing = wrap(t("invoice.staysOpen", { zero: formatMoney(0) }), WIDTH, regular(9), 3);
  const payBoxHeight = 48 + Math.max(1, momo.length) * 15;
  const afterTable = 118 + payBoxHeight + 40 + closing.length * 12;

  let page = pdf.addPage();
  let y = drawHead();
  const pages = splitRows(rows, BOTTOM - y - HEADING_HEIGHT, BOTTOM - TOP - HEADING_HEIGHT, afterTable);
  pages.forEach((pageRows, index) => {
    if (index) {
      page = pdf.addPage();
      y = TOP;
    }
    drawTable(pageRows);
    if (index === pages.length - 1) drawEnd();
    drawFooter(index + 1, pages.length);
  });
  return pdf;

  function drawHead() {
    const title = page.text(t("invoice.word"), RIGHT, TOP + 22, { ...bold(26, GREEN), align: "right" });
    page.text(`${t("invoice.number")} ${details.invoiceNo}`, RIGHT, TOP + 42, { ...bold(10.5), align: "right" });
    const shopWidth = Math.min(WIDTH - title, 330) - 24;
    let line = TOP + 20;
    for (const text of wrap(details.shop.name, shopWidth, bold(18, GREEN), 2)) {
      page.text(text, LEFT, line, bold(18, GREEN));
      line += 21;
    }
    // The invoice number stands at the right of these lines.
    for (const text of [...wrap(details.shop.address, 270, regular(10), 3), ...wrap(details.shop.phone, 270, regular(10), 1)]) {
      page.text(text, LEFT, line, regular(10, GREY));
      line += 14;
    }

    const top = Math.max(line, TOP + 56) + 6;
    const names = wrap(details.customerName, 230, bold(12.5), 2);
    const height = 45 + names.length * 15;
    page.rect(LEFT, top, WIDTH, height, { fill: TINT, radius: 9 });
    page.text(t("debtSaved.for"), LEFT + 14, top + 16, regular(9, GREY));
    names.forEach((text, index) => page.text(text, LEFT + 14, top + 32 + index * 15, bold(12.5)));
    page.text(t("invoice.arose"), LEFT + 14, top + 34 + names.length * 15, regular(9.5, GREY));
    if (details.payBy) {
      page.text(t("signature.payBy"), 397, top + 16, { ...regular(9, GREY), align: "right" });
      page.text(details.payBy, 397, top + 32, { ...bold(11, GREEN), align: "right" });
    }
    page.text(t("invoice.issuedOn"), RIGHT - 14, top + 16, { ...regular(9, GREY), align: "right" });
    page.text(details.date, RIGHT - 14, top + 32, { ...bold(11), align: "right" });
    return top + height + 20;
  }

  function drawTable(pageRows) {
    const white = bold(10, WHITE);
    page.rect(LEFT, y, WIDTH, ROW.height, { fill: GREEN, radius: 5 });
    page.text(t("items.nameFallback"), COLUMNS.item, y + 15.5, white);
    page.text(t("invoice.quantity"), COLUMNS.quantity, y + 15.5, { ...white, align: "right" });
    page.text(t("invoice.price"), COLUMNS.price, y + 15.5, { ...white, align: "right" });
    page.text(t("expense.amount"), COLUMNS.amount, y + 15.5, { ...white, align: "right" });
    y += HEADING_HEIGHT;
    pageRows.forEach((row, index) => {
      if (index % 2 === 0) page.rect(LEFT, y, WIDTH, row.height, { fill: STRIPE });
      const base = y + 15.5;
      row.names.forEach((text, line) => page.text(text, COLUMNS.item, base + line * ROW.lineHeight, regular(10)));
      if (row.quantity) page.text(row.quantity, COLUMNS.quantity, base, { ...fit(row.quantity, 60, regular(10)), align: "right" });
      if (row.price) page.text(row.price, COLUMNS.price, base, { ...fit(row.price, 98, regular(10)), align: "right" });
      page.text(row.amount, COLUMNS.amount, base, { ...fit(row.amount, 110, regular(10)), align: "right" });
      y += row.height;
    });
  }

  function drawEnd() {
    y += 7;
    page.line(LEFT, y, RIGHT, y, { color: RULE });
    const total = (label, pesewas, base, style) => {
      page.text(label, 397, base, { ...style, align: "right" });
      page.text(formatMoney(pesewas), COLUMNS.amount, base, { ...fit(formatMoney(pesewas), 130, style), align: "right" });
    };
    total(t("credit.thisSaleRow"), details.totalPesewas, y + 22, bold(11));
    total(t("credit.paidToday"), details.paidPesewas, y + 42, regular(11));
    page.rect(297, y + 58, COLUMNS.amount - 297, 34, { fill: TINT, radius: 7 });
    const owed = formatMoney(details.owedPesewas);
    page.text(t("invoice.balance"), 309, y + 79.5, bold(12.5, GREEN));
    page.text(owed, COLUMNS.amount - 12, y + 80, { ...fit(owed, 122, bold(15, GREEN)), align: "right" });

    y += 111;
    page.rect(LEFT, y, WIDTH, payBoxHeight, { stroke: RULE, radius: 9 });
    page.text(t("invoice.howToPay"), LEFT + 14, y + 17, bold(11, GREEN));
    page.text(t(momo.length ? "invoice.cashOrMomo" : "invoice.cash"), LEFT + 14, y + 33.5, regular(10.5));
    momo.forEach((text, index) => page.text(text, LEFT + 14, y + 49.5 + index * 15, bold(10.5)));
    page.text(t("invoice.reference"), RIGHT - 14, y + 33.5, { ...regular(9, GREY), align: "right" });
    page.text(details.invoiceNo, RIGHT - 14, y + 49.5, { ...bold(10.5), align: "right" });

    y += payBoxHeight + 28;
    page.text(t("invoice.thanks"), LEFT, y, bold(11.5, GREEN));
    closing.forEach((text, index) => page.text(text, LEFT, y + 16 + index * 12, regular(9, GREY)));
  }

  function drawFooter(number, count) {
    page.line(LEFT, 786, RIGHT, 786, { color: RULE });
    const [footer] = wrap(t("invoice.footer", { shop: details.shop.name }), WIDTH - 90, regular(8), 1);
    page.text(footer, LEFT, 800, regular(8, GREY));
    if (count > 1) page.text(t("invoice.page", { n: number, m: count }), RIGHT, 800, { ...regular(8, GREY), align: "right" });
  }
}

// The rows of each page. The parts under the table need `after` points on the last page; when they do not
// fit under its rows, the last row goes with them to a new page, so no page has a heading and no row.
export function splitRows(rows, firstSpace, nextSpace, after) {
  const pages = [[]];
  let space = firstSpace;
  for (const row of rows) {
    if (row.height > space && pages.at(-1).length) {
      pages.push([]);
      space = nextSpace;
    }
    pages.at(-1).push(row);
    space -= row.height;
  }
  if (after > space && pages.at(-1).length > 1) pages.push([pages.at(-1).pop()]);
  return pages;
}

// At most `most` lines no wider than `width`; a word too long for a line is broken, and text that does not
// fit ends with an ellipsis. Empty text has no line.
export function wrapText(pdf, text, width, style, most) {
  const fits = (value) => pdf.measure(value, style) <= width;
  const lines = [];
  let rest = text;
  while (rest) {
    if (fits(rest)) return [...lines, rest];
    const last = lines.length === most - 1;
    const characters = [...rest];
    let count = 1;
    while (count < characters.length && fits(characters.slice(0, count + 1).join("") + (last ? "…" : ""))) count += 1;
    const head = characters.slice(0, count).join("");
    if (last) return [...lines, `${head.trimEnd()}…`];
    const space = characters[count] === " " ? head.length : head.lastIndexOf(" ");
    const cut = space > 0 ? space : head.length;
    lines.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return lines;
}

// The style, smaller when the text is wider than its place (a very large amount).
export function fitText(pdf, text, width, style) {
  const wide = pdf.measure(text, style);
  return wide > width ? { ...style, size: (style.size * width) / wide } : style;
}
