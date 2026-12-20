import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { posText as t } from "./i18n.js";
import { SECONDARY_TINT } from "./softTile.js";

// An arrow key on the switch changes the screen (Items is 20 or the combined screen, Amount is 15), so the
// switch the focus belongs to is a new one, and the items side renders it only once its list has loaded.
// The arrow notes the time; the next switch that appears with a selected segment within FOCUS_WAIT_MS
// takes the focus.
const FOCUS_WAIT_MS = 2000;
let focusAskedAt = 0;

// count (15 only): the number of lines in the sale, a small round badge on Items (name "Items, {count} added").
export default function SellModeSwitch({ mode, onChange, count = 0, className = "" }) {
  const selectedRef = useRef(null);
  useEffect(() => {
    if (!focusAskedAt || Date.now() - focusAskedAt > FOCUS_WAIT_MS) return;
    focusAskedAt = 0;
    selectedRef.current?.focus?.();
  }, [mode]);

  return (
    <div role="radiogroup" aria-label={t("sell.modeQuestion")} className={`grid w-full max-w-[480px] grid-cols-2 gap-1 ${className}`}>
      {["items", "amount"].map((value) => {
        const selected = mode === value;
        return (
          <button key={value} ref={selected ? selectedRef : undefined} type="button" role="radio" aria-checked={selected} tabIndex={selected ? 0 : -1}
            aria-label={value === "items" && count > 0 ? t("sell.itemsBadge", { count }) : t(value === "items" ? "sell.withItems" : "sell.byAmount")}
            className={`flex min-h-12 min-w-0 items-center justify-center gap-1 rounded-xl border-2 font-button ${selected ? "border-emerald-900 bg-light-tab text-on-light-deep" : `border-transparent ${SECONDARY_TINT}`}`}
            onClick={() => { if (!selected) onChange(); }}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              if (selected) {
                focusAskedAt = Date.now();
                onChange();
              }
            }}>
            {selected && <Check size={18} aria-hidden="true" />}
            {t(value === "items" ? "sell.modeItems" : "sell.modeAmount")}
            {value === "items" && count > 0 && (
              <span data-items-badge="" aria-hidden="true" className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-[15px] font-button leading-none text-on-primary">{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
