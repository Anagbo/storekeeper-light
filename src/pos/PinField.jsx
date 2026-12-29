import { useEffect, useId, useRef, useState } from "react";
import { posText as t } from "./startTexts.js";
import { SECONDARY_TINT } from "./softTile.js";

// Wiring 74 to 78 (sign-in mock, 30 Nov 2026): six PIN boxes with a Show / Hide toggle (48px, one
// width for both words; owner, 4 Dec 2026). One real
// input sits over the six boxes, so the whole row is the tap target and the phone opens its number
// keyboard. The PIN lives only in the screen's own state: never in route params, drafts, storage,
// logs or messages. Autofill and password saving are off (no password input, autocomplete off, the
// password-manager ignore attributes). Masked, the input text is drawn as discs by the browser and the
// boxes show dots; the boxes are drawing only (aria-hidden).
export const PIN_LENGTH = 6;
// Screen 88: a seller PIN (shared phone) is four digits, with the same field.
export const SELLER_PIN_LENGTH = 4;

export function pinDigits(value, length = PIN_LENGTH) {
  return String(value ?? "").replace(/\D/g, "").slice(0, length);
}

export function isFullPin(value, length = PIN_LENGTH) {
  return typeof value === "string" && value.length === length && /^\d+$/.test(value);
}

// Two PIN boxes for one new PIN (75, 77, 78): say they differ only once the second one is full.
export function pinsDiffer(pin, again) {
  return isFullPin(again) && again !== pin;
}

// invalid: the boxes are outlined red (wiring 74: only with the sign-in error line).
// describedBy: the id of a message under the field (the error line).
// ariaInvalid: the field is marked wrong for a screen reader; by default only when the boxes are red.
// disabled: no typing (88's 1-minute wait); describedBy then names the line that says why.
// thinRing (88's new-PIN boxes): the box being typed has one thin green ring, not the black double one.
// enterKeyHint: what the phone keyboard's Enter key says ("go" where Enter saves).
export default function PinField({ label, value, onChange, invalid = false, ariaInvalid = invalid, describedBy, autoFocus = false, id, length = PIN_LENGTH, disabled = false, thinRing = false, enterKeyHint }) {
  const ownId = useId();
  const inputId = id ?? `pin-${ownId}`;
  const [shown, setShown] = useState(false);
  // UI polish 3: the focus ring follows the boxes. While the field has focus the box the next digit
  // goes into (the last box once all six are typed) gets the 2px #0F172A ring with the boxes' own
  // rounded corners; the input itself draws no outline, so no square ring around the whole row.
  const [focused, setFocused] = useState(false);
  const digits = pinDigits(value, length);
  const inputRef = useRef(null);
  const typedFull = useRef(false);
  // One real input drives the six boxes, so the caret stays at the end: arrows, Home, End and clicks
  // never put it in the middle (a digit typed there would land in the wrong box).
  const caretToEnd = () => {
    const input = inputRef.current;
    if (input && input.selectionStart !== input.value.length) input.setSelectionRange(input.value.length, input.value.length);
  };
  function handleChange(event) {
    const next = pinDigits(event.target.value, length);
    // Only typing or pasting the last digit moves on; going back never moves the focus again.
    typedFull.current = next.length === length && digits.length < length;
    onChange(next);
  }
  function handlePaste(event) {
    const text = event.clipboardData?.getData?.("text") ?? "";
    event.preventDefault();
    const next = pinDigits(text, length);
    if (next) {
      typedFull.current = next.length === length && digits.length < length;
      onChange(next);
    }
  }
  function handleKeyDown(event) {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      caretToEnd();
    }
  }
  // After the last digit the focus moves to the next empty PIN field of the form, else to the enabled
  // primary button, so Enter submits and the ring leaves the last box. Nothing enabled: it stays.
  useEffect(() => {
    if (!typedFull.current) return;
    typedFull.current = false;
    const input = inputRef.current;
    const form = input?.form;
    if (!form || document.activeElement !== input) return;
    const pins = [...form.querySelectorAll("[data-pin-field] input")];
    const nextPin = pins.slice(pins.indexOf(input) + 1).find((other) => !isFullPin(other.value, length));
    const target = nextPin ?? form.querySelector("button[type=submit]:not(:disabled)");
    target?.focus();
  }, [digits]);
  const activeIndex = Math.min(digits.length, length - 1);
  // sweep_30b point 43: a PIN box has the thin slate line of every field, filled or empty (2px only on focus).
  const boxBorder = invalid ? "border-status-error" : "border-slate-500";
  return (
    <div data-pin-field="" className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-[17px] font-name text-[#334155]">{label}</label>
      <div className={`flex min-w-0 items-stretch gap-2${length < PIN_LENGTH ? " max-w-[340px]" : ""}`}>
        <div className="relative flex h-14 min-w-0 flex-1 gap-1.5">
          {Array.from({ length }, (_, index) => {
            const digit = digits[index];
            const filled = digit !== undefined;
            const active = focused && index === activeIndex;
            return (
              <span
                key={index}
                aria-hidden="true"
                data-pin-box=""
                data-pin-active={active ? "" : undefined}
                className={`grid min-w-0 flex-1 place-items-center rounded-[12px] border text-[22px] font-input text-[#0F172A] ${disabled ? "bg-slate-100" : "bg-white"} ${boxBorder}${active ? (thinRing ? " !border-primary-ink ring-1 ring-primary-ink" : " ring-2 ring-[#0F172A] ring-offset-2") : ""}`}
              >
                {filled ? (shown ? digit : <span className="block h-3.5 w-3.5 rounded-full bg-[#0F172A]" />) : null}
              </span>
            );
          })}
          <input
            data-field-exempt="pin"
            id={inputId}
            ref={inputRef}
            type="text"
            inputMode="numeric"
            enterKeyHint={enterKeyHint}
            pattern="[0-9]*"
            maxLength={length}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore=""
            data-form-type="other"
            autoFocus={autoFocus}
            disabled={disabled || undefined}
            value={digits}
            onChange={handleChange}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            onClick={caretToEnd}
            onFocus={() => { setFocused(true); caretToEnd(); }}
            onBlur={() => setFocused(false)}
            aria-invalid={ariaInvalid || undefined}
            aria-describedby={describedBy}
            className="absolute inset-0 h-full w-full cursor-text rounded-[12px] disabled:cursor-not-allowed border-0 bg-transparent text-transparent caret-transparent"
            style={{ WebkitTextSecurity: shown ? "none" : "disc", letterSpacing: "1em", color: "transparent", outline: "none" }}
          />
        </div>
        <button
          type="button"
          data-pin-show=""
          aria-pressed={shown}
          aria-controls={inputId}
          onClick={() => setShown((open) => !open)}
          className={`flex min-h-12 w-16 shrink-0 items-center justify-center rounded-[12px] ${SECONDARY_TINT} text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}
        >
          {shown ? t("auth.hide") : t("auth.show")}
        </button>
      </div>
    </div>
  );
}
