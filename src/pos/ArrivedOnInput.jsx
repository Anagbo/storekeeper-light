import { clampDay, dateLimits } from "../lib/arrivedOn.js";
import { SECONDARY_DISABLED } from "./softTile.js";

// The delivery date of Stock arrived (80) and Upload stock (96): the browser's own date input, with the limits of
// src/lib/arrivedOn.js (the save checks them again). value: yyyy-mm-dd.
export default function ArrivedOnInput({ value, onDay, className = "", ...props }) {
  return (
    <input
      data-field-exempt="arrivedOn"
      type="date"
      value={value}
      {...dateLimits()}
      onChange={(event) => onDay(clampDay(event.target.value))}
      {...props}
      className={`h-12 min-w-0 max-w-full rounded-2xl border border-slate-500 bg-white px-3 text-[17px] font-input ${SECONDARY_DISABLED} ${className}`}
    />
  );
}
