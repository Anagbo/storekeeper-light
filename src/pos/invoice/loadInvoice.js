// The ONLY file that names the invoice chunk (the PDF writer, the builder and the addresses of the two fonts)
// and the invoice sheet, and only in dynamic imports: they are loaded when an invoice is opened, never at the
// start (tests/invoiceShare.test.js). The service worker keeps the chunks and the fonts on every phone, so the
// first invoice works offline too.
export const loadInvoice = () => import("./invoiceFile.js");
export const loadInvoiceSheet = () => import("./InvoiceSheet.jsx");
// The sheet of the PDF receipt (rules_global.pdf_receipt); its file is made by the same chunk as the invoice's.
export const loadReceiptSheet = () => import("./ReceiptSheet.jsx");
