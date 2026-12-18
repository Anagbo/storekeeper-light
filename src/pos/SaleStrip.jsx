import { useMemo } from "react";
import { formatGhs } from "../lib/money.js";
import { posText as t } from "./i18n.js";
import { getSaleReceiptText, isReceiptTemplatesEnabled } from "./receiptTemplates.js";
import { ReceiptFailedLine, ReceiptOfflineLine, SendReceiptButton, useReceiptActions } from "./ReceiptActions.jsx";
import { setLastSaleReceiptFailed } from "./saleDraft.js";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

// layout_v2 point 9 (V2-4) THE STRIP: after a cash sale, a merchant-confirmed MoMo sale or a Cash + MoMo split with no
// Owe part, Sell shows with the cart empty and this strip in the page column directly above the Sell bar (SellBar
// draws it in its pinned row). ONE row of 64px or less, white with the hairline: Sale recorded · {amount} (today's
// words, up to two lines), Send receipt (today's button, handler and receipt text, as on 30) and Details (30 in view
// mode). With receipts off (VITE_ENABLE_POS_RECEIPTS) only the sale line and Details. A failed receipt keeps its
// existing line (kept in the store while the strip shows); the offline line shows as on 30.
export const SALE_STRIP_MAX_PX = 64;

function readReceiptText(transaction, shopName) {
  try {
    return getSaleReceiptText(transaction, shopName);
  } catch (error) {
    console.warn(`Sale ${transaction?.id ?? "(no id)"} was saved, but its receipt could not be built.`, error);
    return "";
  }
}

const STRIP_BUTTON = `flex h-12 min-w-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl ${SECONDARY_TINT} px-3 text-[17px] font-button ${SECONDARY_DISABLED}`;

export default function SaleStrip({ lastSale, shopName, onDetails }) {
  const receiptText = useMemo(() => readReceiptText(lastSale.transaction, shopName), [lastSale.transaction, shopName]);
  const actions = useReceiptActions(receiptText, "", { failed: lastSale.receiptFailed, setFailed: setLastSaleReceiptFailed });
  const receiptsOn = isReceiptTemplatesEnabled() && Boolean(receiptText);
  return (
    <div data-sale-strip="" className="-mx-4 flex flex-col border-t border-[#E2E8F0] bg-white px-4 sm:-mx-6 sm:px-6">
      {/* 63px row + the 1px hairline = 64px: the 48px buttons with 7px above and below. */}
      <div data-sale-strip-row="" className="box-border flex items-center gap-2 py-[7px]" style={{ maxHeight: SALE_STRIP_MAX_PX - 1 }}>
        <p data-sale-strip-line="" role="status" className="line-clamp-2 min-w-0 flex-1 text-[17px] font-name leading-tight text-[#0F172A]">
          {t("saleRecorded.title")} · <span className="whitespace-nowrap font-amount">{formatGhs(lastSale.amountPesewas)}</span>
        </p>
        {receiptsOn && <SendReceiptButton className={STRIP_BUTTON} onClick={() => void actions.send()} />}
        <button type="button" data-sale-strip-details="" className={STRIP_BUTTON} onClick={onDetails}>
          {t("saleRecorded.details")}
        </button>
      </div>
      {receiptsOn && <ReceiptOfflineLine online={actions.online} className="pb-2" />}
      {receiptsOn && actions.failed && <div className="pb-2"><ReceiptFailedLine failed={actions.failed} /></div>}
    </div>
  );
}
