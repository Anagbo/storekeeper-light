import { askSellerFirst } from "../sync/sellingAs.js";
import { posText as t } from "./i18n.js";
import { STRIP_BUTTON } from "./SaleStrip.jsx";
import { useMayUndoSale } from "./saleUndo.js";
import { undoHeldStock, useStockUndoSeconds } from "./stockArrivedUndo.js";

// rules_global.delivery_correction points 4 and 8g: after Save on Stock arrived (80) the item list (39) shows Undo
// with the seconds for ten seconds, the button of the sale strip. The owner's only, and no other words: the strip
// just goes when it ends, after Undo and when Undo is refused.
// askFirst: the wide page's leave question (its pane may hold typed values the Undo would leave out of date).
// onSettled: the Undo ended, done or refused.
export default function StockUndoStrip({ className = "", askFirst = (proceed) => proceed(), onSettled }) {
  const seconds = useStockUndoSeconds();
  const mayUndo = useMayUndoSale();
  if (seconds <= 0 || !mayUndo) return null;
  const undo = () => void undoHeldStock().then(() => onSettled?.());
  return (
    <div data-stock-undo-strip="" className={`flex justify-end bg-white py-1.5 ${className}`}>
      <button
        type="button"
        data-stock-undo=""
        aria-label={t("collect.undo")}
        // Shared phone with nobody chosen: 87 asks first, as every save does.
        onClick={() => askFirst(() => { if (!askSellerFirst(undo)) undo(); })}
        className={`${STRIP_BUTTON} w-[68px] flex-col gap-0! px-2 leading-5`}
      >
        <span>{t("collect.undo")}</span>
        <span data-stock-undo-seconds="" className="tabular-nums">{`${seconds}s`}</span>
      </button>
    </div>
  );
}
