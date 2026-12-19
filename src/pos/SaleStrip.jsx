import { useMemo } from "react";
import { formatGhs } from "../lib/money.js";
import { posText as t } from "./i18n.js";
import { getSaleReceiptText, isReceiptTemplatesEnabled } from "./receiptTemplates.js";
import { ReceiptFailedLine, SendReceiptButton, useReceiptActions } from "./ReceiptActions.jsx";
import { setLastSaleReceiptFailed } from "./saleDraft.js";
import { useSaleUndo } from "./saleUndo.js";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

// layout_v2 point 9 (V2-4) THE STRIP: after a cash sale, a merchant-confirmed MoMo sale or a Cash + MoMo split with no
// Owe part, Sell shows with the cart empty and this strip in the page column directly above the Sell bar (SellBar
// draws it in its pinned row), white with the hairline: Sale recorded · {amount} (today's words), Send receipt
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

// UNDO (rules_global.undo_cash_sale point 6): a cash sale, the owner only, for ten seconds (useSaleUndo); after that
// the button stays, disabled. The seconds sit under the word, so three buttons fit one row at 340 and nothing moves
// when they end. Once the sale is undone the hook clears lastSale and the strip goes; a refused undo keeps it and
// says so under row 2, in the place of a failed receipt's line.
export default function SaleStrip({ lastSale, shopName, onDetails }) {
  const undo = useSaleUndo(lastSale.transaction, "strip");
  const receiptText = useMemo(() => readReceiptText(lastSale.transaction, shopName), [lastSale.transaction, shopName]);
  const actions = useReceiptActions(receiptText, "", { failed: lastSale.receiptFailed, setFailed: setLastSaleReceiptFailed });
  const receiptsOn = isReceiptTemplatesEnabled() && Boolean(receiptText);
  if (undo.undone) return null;
  const line = (
    <p data-sale-strip-line="" role="status" className="min-w-0 flex-1 whitespace-nowrap text-[17px] font-name leading-[22px] text-[#0F172A]">
      {t("saleRecorded.title")} · <span className="font-amount">{formatGhs(lastSale.amountPesewas)}</span>
    </p>
  );
  const details = (
    <button type="button" data-sale-strip-details="" className={`${STRIP_BUTTON} ${undo.shown ? "px-2.5" : "px-5"}`} onClick={onDetails}>
      {t("saleRecorded.details")}
    </button>
  );
  // SIZE (layout_v2 point 9, changed 18 Dec 2026 after the V2-4 measurement): TWO ROWS, row 1 the sale line full
  // width on one line, row 2 Send receipt and Details side by side: 1 + 6 + 22 + 4 + 48 + 6 = 87px. A failed receipt
  // (today's words, two lines at 340) goes under row 2: 4 + 2 x 17 = 38px more, 125px, so three full tile rows still
  // show at 340x667 (measured, tests/saleStripEdge.test.js). Offline the strip stays 87px. Receipts off:
  // the same two rows with Details only (on one row the sale line was cut at 340 for a five-digit amount).
  return (
    <div data-sale-strip="" className="-mx-4 flex flex-col gap-1 border-t border-[#E2E8F0] bg-white px-4 py-1.5 sm:-mx-6 sm:px-6">
      <div data-sale-strip-row="" className="flex min-w-0">{line}</div>
      <div data-sale-strip-buttons="" className="flex min-w-0 justify-end gap-2">
        {receiptsOn && <SendReceiptButton className={`${STRIP_BUTTON} ${undo.shown ? "gap-1! px-2!" : "px-3"} flex-1`} onClick={() => { undo.clearFailure(); void actions.send(); }} />}
        {undo.shown && (
          <button type="button" data-sale-undo="" aria-label={t("collect.undo")} disabled={undo.disabled} onClick={undo.undo} className={`${STRIP_BUTTON} w-[68px] flex-col gap-0! px-2 leading-5`}>
            <span>{t("collect.undo")}</span>
            {undo.seconds > 0 && <span data-sale-undo-seconds="" className="text-[15px] leading-4 tabular-nums">{`${undo.seconds}s`}</span>}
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
