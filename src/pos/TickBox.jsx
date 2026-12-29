import { Check } from "lucide-react";

// The one tick box: 32px, or 28px with small (the rows of 35). It is only the drawing; the row or the button around it
// is pressed and says whether it is ticked (aria-pressed or aria-checked).
export default function TickBox({ checked, small = false, className = "" }) {
  const size = small ? "h-7 w-7 border-2" : "h-8 w-8 border-[3px]";
  return (
    <span data-tick-box="" className={`grid shrink-0 place-items-center rounded-lg ${size} ${checked ? "border-primary bg-primary text-on-primary" : "border-slate-500 bg-white"} ${className}`}>
      {checked && <Check size={small ? 19 : 21} aria-hidden="true" />}
    </span>
  );
}
