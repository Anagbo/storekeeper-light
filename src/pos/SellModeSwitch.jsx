import { useEffect, useRef } from "react";
import { posText as t } from "./startTexts.js";
import { CHIP_FRAME, CHIP_TICK, TickBadge, VIEW_SELECTED_LOOK } from "./PosComponents.jsx";
import { SECONDARY_TINT } from "./softTile.js";

// An arrow key on the switch changes the screen (Items is 20 or the combined screen, Amount is 15), so the
// switch the focus belongs to is a new one, and the items side renders it only once its list has loaded.
// The arrow notes the time; the next switch that appears with a selected segment within FOCUS_WAIT_MS
// takes the focus.
const FOCUS_WAIT_MS = 2000;
let focusAskedAt = 0;

// The looks are the shared chip's (sweep_30b points 3 and 43): the chosen side has its tick in the corner.
// count (15 only): the number of lines in the sale, a small round badge on Items (name "Items, {count} added").
// Wide Sell's two columns, the same in Items mode and in Amount mode, so the switch stays where it is when the mode
// changes (rules_global.items_page point 12).
export const sellColumns = (mode) => ({ gridTemplateColumns: `minmax(0, 1fr) clamp(${mode === "rail" ? "380px, 45%, 450px" : "440px, 40%, 520px"})` });

// wide: as wide as what is below it, with the gap of the item tiles (rules_global.items_page point 10).
export default function SellModeSwitch({ mode, onChange, count = 0, wide = false, className = "" }) {
  const selectedRef = useRef(null);
  useEffect(() => {
    if (!focusAskedAt || Date.now() - focusAskedAt > FOCUS_WAIT_MS) return;
    focusAskedAt = 0;
    selectedRef.current?.focus?.();
  }, [mode]);

  return (
    <div role="radiogroup" aria-label={t("sell.modeQuestion")} className={`grid w-full grid-cols-2 ${wide ? "gap-3" : "max-w-[480px] gap-1"} ${className}`}>
      {["items", "amount"].map((value) => {
        const selected = mode === value;
        return (
          <button key={value} ref={selected ? selectedRef : undefined} type="button" role="radio" aria-checked={selected} tabIndex={selected ? 0 : -1}
            aria-label={value === "items" && count > 0 ? t("sell.itemsBadge", { count }) : t(value === "items" ? "sell.withItems" : "sell.byAmount")}
            className={`relative flex min-h-12 min-w-0 items-center justify-center gap-1 ${CHIP_FRAME} ${selected ? VIEW_SELECTED_LOOK : `border-transparent ${SECONDARY_TINT}`}`}
            onClick={() => { if (!selected) onChange(); }}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              if (selected) {
                focusAskedAt = Date.now();
                onChange();
              }
            }}>
            {selected && <TickBadge data-chip-tick="" className={CHIP_TICK} />}
            {t(value === "items" ? "sell.modeItems" : "sell.modeAmount")}
            {value === "items" && count > 0 && (
              <span data-items-badge="" aria-hidden="true" className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-[17px] font-button leading-none text-on-primary">{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
