// The ONLY file that names the invoice chunk (the PDF writer, the builder and the addresses of the two fonts),
// and only in a dynamic import: it is loaded when an invoice is opened, never at the start
// (tests/invoiceShare.test.js). The service worker keeps the chunk and the fonts on every phone, so the first
// invoice works offline too.
export const loadInvoice = () => import("./invoiceFile.js");
