import { formatGhs, SHARED_MONEY } from "../../lib/formatGhs.js";
import { buildInvoice } from "./buildInvoice.js";
import boldUrl from "./fonts/StoreKeeperInvoice-Bold.ttf?url";
import regularUrl from "./fonts/StoreKeeperInvoice-Regular.ttf?url";

// The invoice as a file, ready to share. Its own chunk: only loadInvoice.js names this file.

async function readFont(name, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The font ${name} could not be read (${response.status}).`);
  return { name, bytes: new Uint8Array(await response.arrayBuffer()) };
}

// zlib format, what a PDF calls FlateDecode. A browser without it writes a bigger file that reads the same.
const deflate = typeof CompressionStream === "function"
  ? async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer())
  : undefined;

// sale: the stored credit sale. shop: the shop record. payBy: the date of the debt's instalment plan.
export async function makeInvoiceFile({ sale, shop, payBy }) {
  const [regular, bold] = await Promise.all([readFont("StoreKeeperInvoice-Regular", regularUrl), readFont("StoreKeeperInvoice-Bold", boldUrl)]);
  const pdf = buildInvoice({ sale, shop, payBy, formatMoney: (pesewas) => formatGhs(pesewas, SHARED_MONEY), fonts: { regular, bold } });
  return new File([await pdf.save(deflate)], `${sale.invoice_no}.pdf`, { type: "application/pdf" });
}
