import { formatGhs, SHARED_MONEY } from "../../lib/formatGhs.js";
import { buildInvoice } from "./buildInvoice.js";
import { buildReceipt, receiptFileName } from "./buildReceipt.js";
import boldUrl from "./fonts/StoreKeeperInvoice-Bold.ttf?url";
import regularUrl from "./fonts/StoreKeeperInvoice-Regular.ttf?url";

// The invoice as a file, ready to share. Its own chunk: only loadInvoice.js names this file.

async function readFont(name, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The font ${name} could not be read (${response.status}).`);
  return { name, bytes: new Uint8Array(await response.arrayBuffer()) };
}

async function readFonts() {
  const [regular, bold] = await Promise.all([readFont("StoreKeeperInvoice-Regular", regularUrl), readFont("StoreKeeperInvoice-Bold", boldUrl)]);
  return { regular, bold };
}

const formatMoney = (pesewas) => formatGhs(pesewas, SHARED_MONEY);

// zlib format, what a PDF calls FlateDecode. A browser without it writes a bigger file that reads the same.
const deflate = typeof CompressionStream === "function"
  ? async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer())
  : undefined;

// sale: the stored credit sale. shop: the shop record. payBy: the date of the debt's instalment plan.
export async function makeInvoiceFile({ sale, shop, payBy }) {
  const pdf = buildInvoice({ sale, shop, payBy, formatMoney, fonts: await readFonts() });
  return new File([await pdf.save(deflate)], `${sale.invoice_no}.pdf`, { type: "application/pdf" });
}

// The PDF receipt (rules_global.pdf_receipt), in the same chunk: the receipt's fields of a sale or of a payment.
export async function makeReceiptFile({ sale, payment }) {
  const pdf = buildReceipt({ sale, payment, formatMoney, fonts: await readFonts() });
  return new File([await pdf.save(deflate)], receiptFileName({ sale, payment }), { type: "application/pdf" });
}
