import { useId } from "react";
import { fieldTypeProps } from "./fields.jsx";
import { posText as t } from "./i18n.js";

// Forgot your PIN (77): the recovery code is 12 letters and digits shown as three groups of four
// (EM8S-WXS5-5GEY). The person never types a hyphen: it is put in after each group of four while
// typing; capitals are shown; a paste with or without hyphens or spaces, in any case, gives the same
// code; anything that cannot be in a code is dropped; it stops at 12 characters. Backspace over a
// hyphen removes the character before it, so the cursor never sticks on a hyphen. The code lives only
// in the screen's state: never logged, stored, put in a draft or an i18n string.
export const RECOVERY_CODE_LENGTH = 12;
const GROUP = 4;

function codeCharacters(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, RECOVERY_CODE_LENGTH);
}

// XXXX-XXXX-XXXX (as the server is sent it). trailing: a hyphen after a finished group of four while
// more is to come (the field while typing forward).
export function formatRecoveryCode(value, { trailing = false } = {}) {
  const plain = codeCharacters(value);
  const grouped = plain.match(/.{1,4}/g)?.join("-") ?? "";
  return trailing && plain.length > 0 && plain.length < RECOVERY_CODE_LENGTH && plain.length % GROUP === 0 ? `${grouped}-` : grouped;
}

export function isFullRecoveryCode(value) {
  return codeCharacters(value).length === RECOVERY_CODE_LENGTH;
}

// What the field shows after a change from `previous` (what it showed) to `typed` (the input's value).
export function nextRecoveryCode(previous, typed) {
  const before = String(previous ?? "");
  const after = String(typed ?? "");
  const deleting = after.length < before.length;
  let plain = codeCharacters(after);
  // Only a hyphen went: take the character before it as well.
  if (deleting && plain === codeCharacters(before)) plain = plain.slice(0, -1);
  return formatRecoveryCode(plain, { trailing: !deleting });
}

// invalid: the box is outlined red; describedBy: the id of the line under it that says why.
export default function RecoveryCodeField({ value, onChange, label = t("auth.recoveryCode"), invalid = false, describedBy }) {
  const id = useId();
  return (
    <div data-recovery-code-field="" className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[17px] font-name text-[#334155]">{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(nextRecoveryCode(value, event.target.value))}
        {...fieldTypeProps("recoveryCode")}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="off"
        data-lpignore="true"
        data-1p-ignore=""
        maxLength={RECOVERY_CODE_LENGTH + 2}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`h-14 w-full min-w-0 rounded-[14px] border ${invalid ? "border-status-error" : "border-slate-500"} bg-white px-4 font-mono text-[19px] font-input tracking-[0.08em] text-[#0F172A]`}
      />
    </div>
  );
}
