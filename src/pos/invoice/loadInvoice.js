// The ONLY file that names the invoice chunk (the PDF writer, the builder and the addresses of the two fonts)
// and the invoice sheet, and only in dynamic imports: they are loaded when an invoice is opened, never at the
// start (tests/invoiceShare.test.js). The service worker keeps the chunks and the fonts on every phone, so the
// first invoice works offline too.
export const loadInvoice = () => import("./invoiceFile.js");
export const loadInvoiceSheet = () => import("./InvoiceSheet.jsx");
