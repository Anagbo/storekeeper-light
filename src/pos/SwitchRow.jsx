// A switch (role "switch") with its label and one helper line. The input is the real control; the
// track and thumb are drawn beside it. wide: the pane's sizes (label 19px, helper 17px, no side padding).
// describedBy: the id of the reason shown when disabled.
export default function SwitchRow({ id, label, helper, checked, onChange, wide = false, disabled = false, describedBy }) {
  return (
    <label htmlFor={id} className={`flex min-h-16 items-center justify-between gap-3 ${disabled ? "cursor-not-allowed" : "cursor-pointer"} ${wide ? "py-2" : "px-4 py-3"}`}>
      <span className="min-w-0">
        <span id={`${id}-label`} className={`block font-name ${wide ? "text-[19px]" : "text-lg"}`}>{label}</span>
        <span id={`${id}-help`} className={`block text-slate-700 ${wide ? "text-[17px]" : "text-sm"}`}>{helper}</span>
      </span>
      <span className={`relative inline-flex h-8 w-14 shrink-0 items-center${disabled ? " opacity-50" : ""}`}>
        <input data-field-exempt="switch" id={id} type="checkbox" role="switch" aria-checked={checked} aria-labelledby={`${id}-label`} aria-describedby={describedBy ? `${id}-help ${describedBy}` : `${id}-help`} checked={checked} disabled={disabled} onChange={onChange} className="peer sr-only" />
        <span aria-hidden="true" className="h-8 w-14 rounded-full bg-slate-400 transition-colors peer-checked:bg-emerald-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-emerald-800" />
        <span aria-hidden="true" className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white transition-transform ${checked ? "translate-x-6" : ""}`} />
      </span>
    </label>
  );
}
