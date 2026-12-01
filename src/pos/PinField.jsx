import { useId, useState } from "react";
import { posText as t } from "./i18n.js";

// Wiring 74 to 78 (sign-in mock, 30 Nov 2026): six PIN boxes with a Show toggle (48px). One real
// input sits over the six boxes, so the whole row is the tap target and the phone opens its number
// keyboard. The PIN lives only in the screen's own state: never in route params, drafts, storage,
// logs or messages. Autofill and password saving are off (no password input, autocomplete off, the
// password-manager ignore attributes). Masked, the input text is drawn as discs by the browser and the
// boxes show dots; the boxes are drawing only (aria-hidden).
export const PIN_LENGTH = 6;

export function pinDigits(value) {
  return String(value ?? "").replace(/\D/g, "").slice(0, PIN_LENGTH);
}

export function isFullPin(value) {
  return typeof value === "string" && /^\d{6}$/.test(value);
}

// invalid: the boxes are outlined red (wiring 74: only with the sign-in error line).
// describedBy: the id of a message under the field (the error line).
export default function PinField({ label, value, onChange, invalid = false, describedBy, autoFocus = false, id }) {
  const ownId = useId();
  const inputId = id ?? `pin-${ownId}`;
  const [shown, setShown] = useState(false);
  // UI polish 3: the focus ring follows the boxes. While the field has focus the box the next digit
  // goes into (the last box once all six are typed) gets the 2px #0F172A ring with the boxes' own
  // rounded corners; the input itself draws no outline, so no square ring around the whole row.
  const [focused, setFocused] = useState(false);
  const digits = pinDigits(value);
  const activeIndex = Math.min(digits.length, PIN_LENGTH - 1);
  const boxBorder = invalid ? "border-[#B91C1C]" : "border-[#0F172A]";
  return (
    <div data-pin-field="" className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-[17px] font-semibold text-[#334155]">{label}</label>
      <div className="flex min-w-0 items-stretch gap-2">
        <div className="relative flex h-14 min-w-0 flex-1 gap-1.5">
          {Array.from({ length: PIN_LENGTH }, (_, index) => {
            const digit = digits[index];
            const filled = digit !== undefined;
            const active = focused && index === activeIndex;
            return (
              <span
                key={index}
                aria-hidden="true"
                data-pin-box=""
                data-pin-active={active ? "" : undefined}
                className={`grid min-w-0 flex-1 place-items-center rounded-[12px] border-2 bg-white text-[22px] font-bold text-[#0F172A] ${filled || invalid ? boxBorder : "border-[#CBD5E1]"}${active ? " ring-2 ring-[#0F172A] ring-offset-2" : ""}`}
              >
                {filled ? (shown ? digit : <span className="block h-3.5 w-3.5 rounded-full bg-[#0F172A]" />) : null}
              </span>
            );
          })}
          <input
            data-field-exempt="pin"
            id={inputId}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={PIN_LENGTH}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore=""
            data-form-type="other"
            autoFocus={autoFocus}
            value={digits}
            onChange={(event) => onChange(pinDigits(event.target.value))}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className="absolute inset-0 h-full w-full cursor-text rounded-[12px] border-0 bg-transparent text-transparent caret-transparent"
            style={{ WebkitTextSecurity: shown ? "none" : "disc", letterSpacing: "1em", color: "transparent", outline: "none" }}
          />
        </div>
        <button
          type="button"
          data-pin-show=""
          aria-pressed={shown}
          aria-controls={inputId}
          onClick={() => setShown((open) => !open)}
          className="flex min-h-12 w-16 shrink-0 items-center justify-center rounded-[12px] border-2 border-[#0F172A] bg-white text-[17px] font-bold text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800"
        >
          {t("auth.show")}
        </button>
      </div>
    </div>
  );
}
