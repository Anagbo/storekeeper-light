import { DISABLED_FILL } from "./softTile.js";

// A switch (role "switch") with its label and one helper line. The input is the real control; the
// track and thumb are drawn beside it. wide: the pane's sizes (label 19px, no side padding).
// describedBy: the id of the reason shown when disabled. Disabled: the one disabled grey, the thumb still says on or off.
export default function SwitchRow({ id, label, helper, checked, onChange, wide = false, disabled = false, describedBy }) {
  return (
    <label htmlFor={id} className={`flex min-h-16 items-center justify-between gap-3 ${disabled ? "cursor-not-allowed" : "cursor-pointer"} ${wide ? "py-2" : "px-4 py-3"}`}>
      <span className="min-w-0">
        <span id={`${id}-label`} className={`block font-name ${wide ? "text-[19px]" : "text-lg"}`}>{label}</span>
        <span id={`${id}-help`} className="block text-helper text-slate-700">{helper}</span>
      </span>
      <span className="relative inline-flex h-8 w-14 shrink-0 items-center">
        <input data-field-exempt="switch" id={id} type="checkbox" role="switch" aria-checked={checked} aria-labelledby={`${id}-label`} aria-describedby={describedBy ? `${id}-help ${describedBy}` : `${id}-help`} checked={checked} disabled={disabled} onChange={onChange} className="peer sr-only" />
        <span aria-hidden="true" className={`h-8 w-14 rounded-full ${disabled ? DISABLED_FILL : "bg-slate-400 peer-checked:bg-primary"} transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary-ring`} />
        <span aria-hidden="true" className={`absolute left-1 top-1 h-6 w-6 rounded-full ${disabled ? "bg-slate-400" : "bg-white"} transition-transform ${checked ? "translate-x-6" : ""}`} />
      </span>
    </label>
  );
}
