import { Check } from "lucide-react";
import { posText as t } from "./i18n.js";

export default function SellModeSwitch({ mode, onChange }) {
  return (
    <div role="radiogroup" aria-label={t("sell.modeQuestion")} className="grid w-full max-w-[480px] grid-cols-2 gap-1">
      {["items", "amount"].map((value) => {
        const selected = mode === value;
        return (
          <button key={value} type="button" role="radio" aria-checked={selected} tabIndex={selected ? 0 : -1}
            aria-label={t(value === "items" ? "sell.withItems" : "sell.byAmount")}
            className={`flex min-h-12 min-w-0 items-center justify-center gap-1 rounded-xl border-2 font-button ${selected ? "border-emerald-900 bg-green-100 text-emerald-950" : "border-slate-400 bg-white"}`}
            onClick={() => { if (!selected) onChange(); }}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
              event.preventDefault();
              if (selected) {
                onChange();
                requestAnimationFrame(() => document.querySelector('[role="radiogroup"] [role="radio"][aria-checked="true"]')?.focus());
              }
            }}>
            {selected && <Check size={18} aria-hidden="true" />}
            {t(value === "items" ? "sell.modeItems" : "sell.modeAmount")}
          </button>
        );
      })}
    </div>
  );
}
