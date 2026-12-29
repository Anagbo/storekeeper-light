import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { saleStripPlacement } from "../config/saleStrip.js";
import { formatGhs } from "../lib/money.js";
import { posText as t } from "./startTexts.js";
import { getSaleReceiptText, isReceiptTemplatesEnabled } from "./receiptTemplates.js";
import { CopyReceiptButton, ReceiptFailedLine, SendReceiptButton, useReceiptActions } from "./ReceiptActions.jsx";
import { setLastSaleReceiptFailed } from "./saleDraft.js";
import { useSaleUndo } from "./saleUndo.js";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

// layout_v2 point 9 (V2-4) THE STRIP: after a cash sale, a merchant-confirmed MoMo sale or a Cash + MoMo split with no
// Owe part, Sell shows with the cart empty and this strip (rules_global.sale_strip_placement: at the bottom in place
// of the Sell bar, or at the top under the header): Sale recorded · {amount} (today's words), Send receipt
// (today's button, handler and receipt text, as on 30) and Details (30 in view mode). With receipts off
// (VITE_ENABLE_POS_RECEIPTS) only the sale line and Details. A failed receipt keeps its existing line (kept in the
// store while the strip shows); the offline line is not on the strip (30 keeps it).

function readReceiptText(transaction, shopName) {
  try {
    return getSaleReceiptText(transaction, shopName);
  } catch (error) {
    console.warn(`Sale ${transaction?.id ?? "(no id)"} was saved, but its receipt could not be built.`, error);
    return "";
  }
}

export const STRIP_BUTTON =`flex h-12 min-w-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl ${SECONDARY_TINT} text-[17px] font-button ${SECONDARY_DISABLED}`;

// The strip's looks, in the FIXED status done colours (never palette roles: done is green in every palette).
// bottom: a solid block, white text and tick circle; Send receipt white, Undo and Details outlined in white.
const BUTTON = `flex h-12 min-w-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border-2 text-[17px] font-button ${SECONDARY_DISABLED} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2`;
const LOOKS = {
  bottom: {
    block: "bg-status-green-900 py-2 text-white [&_p]:text-white",
    tick: "bg-white text-status-green-900",
    send: `${BUTTON} border-white bg-white text-status-green-900 focus-visible:outline-white`,
    other: `${BUTTON} border-white text-white focus-visible:outline-white`
  },
  // top: a band in the light done tint with the done colour edge and text; all three buttons outlined.
  top: {
    block: "border-y-2 border-status-green-900 bg-status-green-100 py-2 text-status-green-900 [&_p]:text-status-green-950",
    tick: "bg-status-green-900 text-white",
    send: `${BUTTON} border-status-green-900 text-status-green-900 focus-visible:outline-status-green-900`,
    other: `${BUTTON} border-status-green-900 text-status-green-900 focus-visible:outline-status-green-900`
  }
};

// UNDO (rules_global.undo_cash_sale point 6): a cash sale, the owner only, for ten seconds (useSaleUndo); after that
// the button stays, disabled. The seconds sit under the word, so three buttons fit one row at 340 and nothing moves
// when they end. Once the sale is undone the hook clears lastSale and the strip goes; a refused undo keeps it and
// says so under row 2, in the place of a failed receipt's line.
export default function SaleStrip({ lastSale, shopName, onDetails }) {
  const undo = useSaleUndo(lastSale.transaction, "strip");
  const receiptText = useMemo(() => readReceiptText(lastSale.transaction, shopName), [lastSale.transaction, shopName]);
  const actions = useReceiptActions(receiptText, "", { failed: lastSale.receiptFailed, setFailed: setLastSaleReceiptFailed });
  const receiptsOn = isReceiptTemplatesEnabled() && Boolean(receiptText);
  // sweep_30b point 13: once Send receipt has failed, Copy receipt (what the failed line asks for) takes its place, also
  // while it copies and says Copied. After that Send receipt is back.
  const [copying, setCopying] = useState(false);
  const offerCopy = Boolean(actions.failed) || copying || actions.copied;
  async function copyReceipt() {
    undo.clearFailure();
    setCopying(true);
    await actions.copy();
    setCopying(false);
  }
  if (undo.undone) return null;
  const placement = saleStripPlacement();
  const look = LOOKS[placement] ?? LOOKS.bottom;
  const line = (
    <p data-sale-strip-line="" role="status" className="min-w-0 flex-1 whitespace-nowrap text-[17px] font-name leading-[22px]">
      {t("saleRecorded.title")} · <span className="font-amount">{formatGhs(lastSale.amountPesewas)}</span>
    </p>
  );
  // sweep_30b point 15: with receipts off, Undo and Details (or Details alone) share the full width.
  const fill = receiptsOn ? "" : "flex-1";
  const sendClass = `${look.send} ${undo.shown ? "gap-1! px-2!" : ""} flex-1`;
  const details = (
    <button type="button" data-sale-strip-details="" className={`${look.other} ${fill ? "px-2" : undo.shown ? "px-2.5" : "px-5"} ${fill}`} onClick={onDetails}>
      {t("saleRecorded.details")}
    </button>
  );
  // SIZE (layout_v2 point 9, changed 18 Dec 2026 after the V2-4 measurement): TWO ROWS, row 1 the tick and the sale
  // line full width on one line, row 2 Send receipt and Details side by side. A failed receipt (today's words, two
  // lines at 340) goes under row 2, so three full tile rows still show at 340x667 (measured,
  // tests/saleStripEdge.test.js). Receipts off: the same two rows with Details only (on one row the sale line was cut
  // at 340 for a five-digit amount).
  return (
    <div data-sale-strip={placement} className={`-mx-4 flex flex-col gap-1.5 px-4 sm:-mx-6 sm:px-6 ${look.block}`}>
      <div data-sale-strip-row="" className="flex min-w-0 items-center gap-2">
        <span data-sale-strip-tick="" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${look.tick}`}><Check size={16} strokeWidth={3} aria-hidden="true" /></span>
        {line}
      </div>
      <div data-sale-strip-buttons="" className="flex min-w-0 justify-end gap-2">
        {receiptsOn && (offerCopy
          ? <CopyReceiptButton look="bare" className={sendClass} copied={actions.copied} onClick={() => void copyReceipt()} />
          : <SendReceiptButton look="bare" className={sendClass} onClick={() => { undo.clearFailure(); void actions.send(); }} />)}
        {undo.shown && (
          <button type="button" data-sale-undo="" aria-label={t("collect.undo")} disabled={undo.disabled} onClick={undo.undo} className={`${look.other} ${fill || "w-[68px]"} flex-col gap-0! px-2 leading-5`}>
            <span>{t("collect.undo")}</span>
            {undo.seconds > 0 && <span data-sale-undo-seconds="" className="text-[17px] leading-5 tabular-nums">{`${undo.seconds}s`}</span>}
          </button>
        )}
        {details}
      </div>
      {/* Offline (decided 18 Dec 2026, layout_v2 point 9): the offline line is NOT shown on the strip; the header
          already says Offline in words, and 30 (Details) keeps it. A failed receipt keeps its line here. */}
      {(receiptsOn || undo.message) && (
        <div data-sale-strip-message="" className="contents [&_p]:leading-[17px]">
          <ReceiptFailedLine failed={undo.message || actions.failed} />
        </div>
      )}
    </div>
  );
}
