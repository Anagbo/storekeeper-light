import { RETURN, RETURN_UNDO } from "../../utils/returnsCounted.js";

// The two records of returns as they are stored and sent (tests/fixtures/contract/README.md "Returns"): events in
// `transactions`, written with addEvent (src/db/returns.js). Neither ever carries a reversal field or a cost.

export const DESTINATIONS = Object.freeze(["shelf", "damaged"]);
export const RETURN_METHODS = Object.freeze(["cash", "momo"]);
const MOST_LINES = 200;

const isAmount = (value) => Number.isSafeInteger(value) && value >= 0;

// lines: [{ lineIndex, productId, quantityMilli, refundPesewas, destination }]. A line without an item goes nowhere:
// it has no destination.
function wireLine({ lineIndex, productId, quantityMilli, refundPesewas, destination }) {
  if (!isAmount(lineIndex) || !isAmount(refundPesewas) || !isAmount(quantityMilli) || quantityMilli === 0) {
    throw new TypeError("A returned line needs its place in the sale, a quantity and a refund.");
  }
  if (!productId) return { lineIndex, productId: null, quantityMilli, refundPesewas };
  if (!DESTINATIONS.includes(destination)) throw new TypeError("A returned item goes to the shelf or is damaged.");
  return { lineIndex, productId, quantityMilli, refundPesewas, destination };
}

// amountPesewas: what the return gave back in all, as every other record has its amount.
export function returnRecord({ sale, lines, offDebtPesewas = 0, paidBackPesewas = 0, paidBackMethod = null, now = Date.now() }) {
  if (!sale?.id || !lines?.length || lines.length > MOST_LINES) throw new TypeError("A return needs its sale and its lines.");
  const wireLines = lines.map(wireLine);
  const amountPesewas = wireLines.reduce((sum, { refundPesewas }) => sum + refundPesewas, 0);
  if (!isAmount(offDebtPesewas) || !isAmount(paidBackPesewas) || offDebtPesewas + paidBackPesewas !== amountPesewas) {
    throw new TypeError("What comes off the debt and what is paid back must add up to the refund.");
  }
  if (paidBackPesewas > 0 && !RETURN_METHODS.includes(paidBackMethod)) throw new TypeError("Money is paid back by cash or MoMo.");
  if (offDebtPesewas > 0 && !(sale.customerId && sale.debtId)) throw new TypeError("Only a sale on a debt can take a return off it.");
  return {
    type: RETURN,
    saleId: sale.id,
    lines_json: JSON.stringify(wireLines),
    amountPesewas,
    offDebtPesewas,
    paidBackPesewas,
    ...(paidBackPesewas > 0 && { paidBackMethod }),
    // The person of the sale always, also when all of it is paid back: their balance needs every return of the sale
    // to know how much of a later one still counts. The debt only when something comes off it.
    ...(sale.customerId && { customerId: sale.customerId }),
    ...(offDebtPesewas > 0 && { debtId: sale.debtId }),
    signedAmountPesewas: offDebtPesewas ? -offDebtPesewas : 0,
    createdAt: now
  };
}

// Exactly these two in the payload: anything else, a note too, and the server refuses it.
export function returnUndoRecord({ returned, now = Date.now() }) {
  if (returned?.type !== RETURN || !returned.id || !returned.saleId) throw new TypeError("Only a return can be undone.");
  return { type: RETURN_UNDO, returnId: returned.id, saleId: returned.saleId, createdAt: now };
}
