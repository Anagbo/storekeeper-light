import { useId, useState } from "react";
import { AlertCircle } from "lucide-react";
import { COUNTRIES, DEFAULT_COUNTRY } from "../lib/countries.js";
import { currentShopCountry } from "../db/shopState.js";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { supportWhatsAppNumber } from "../lib/supportContact.js";
import { posText as t } from "./i18n.js";
import { PhoneInput, TextInput } from "./fields.jsx";
import { PhoneFieldMessage, nationalPhoneDigits, phoneInputProps, usePhoneCheck } from "./PhoneField.jsx";
import { BOTTOM_ROW_PAGE, PosPage, PosSecondaryButton, useTaskColumn } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { fieldErrorProps } from "./formErrors.js";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT, SOFT_TILE } from "./softTile.js";

// The shared layout of the sign-in screens (74 to 79, sign-in mock 30 Nov 2026): a title row (Back
// only where the wiring has one), then one column. No bottom bar. On wide screens the column is the task
// column's white 640px panel (rules_global.wide_v2 D), its buttons in the panel's action bar.
const AUTH_COLUMN_MAX_PX = 480;

// The optional header action stays compact beside the title when there is no Back button.
// pinned: the form ends in a PosBottomRow, so on the phone its main button stays in view at the bottom of the screen.
export function AuthPage({ title, onBack, action = null, pinned = false, children }) {
  const taskColumn = useTaskColumn();
  return (
    <PosPage className={`flex flex-col ${pinned ? BOTTOM_ROW_PAGE : ""}`}>
      <div data-auth-column="" className={`mx-auto flex w-full min-w-0 flex-col gap-4 ${pinned && !taskColumn ? "flex-1" : ""}`} style={taskColumn ? undefined : { maxWidth: AUTH_COLUMN_MAX_PX }}>
        <ScreenHeader title={title} onBack={onBack} right={action} className="min-h-[52px]" />
        {children}
      </div>
    </PosPage>
  );
}

// The soft intro tile: text with one bold part (as in the mock), before and after it.
export function IntroTile({ before = "", strong = "", after = "" }) {
  return (
    <p data-auth-intro="" className={`${SOFT_TILE} px-5 py-4 text-[17px] leading-snug text-[#0F172A]`}>
      {before}{before && strong && " "}{strong && <strong className="font-name">{strong}</strong>}{(before || strong) && after && " "}{after}
    </p>
  );
}

export function FieldLabel({ htmlFor, children }) {
  return <label htmlFor={htmlFor} className="text-[17px] font-name text-[#334155]">{children}</label>;
}

// A plain 56px text field with its label (the owner's name: fieldType personName).
export function AuthTextField({ label, value, onChange, fieldType, inputProps = {} }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <TextInput fieldType={fieldType} id={id} value={value} onChange={(event) => onChange(event.target.value)} {...inputProps} className="h-14 w-full min-w-0 rounded-[14px] border border-slate-500 bg-white px-4 text-[19px] font-input text-[#0F172A]" />
    </div>
  );
}

// The red sign-in error line: a refusal the server answered with (AuthFailureLine).
// notes: helper lines under the error (wiring 74 COLOUR, 12 Dec 2026): in the same alert region, so
// every line is announced, but in the dark body colour with no icon, 4px apart, lined up with the
// error's text. Only the first line is red.
export function AuthErrorLine({ id, children, notes = [] }) {
  if (!notes.length) {
    return (
      <p id={id} role="alert" data-auth-error="" className="flex items-start gap-2 text-[17px] font-name text-status-error">
        <AlertCircle size={22} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>{children}</span>
      </p>
    );
  }
  return (
    <div id={id} role="alert" data-auth-error="" className="flex flex-col gap-1">
      <p data-auth-error-first="" className="flex items-start gap-2 text-[17px] font-name text-status-error">
        <AlertCircle size={22} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>{children}</span>
      </p>
      {notes.map((note, index) => (
        <p key={note} {...(index === 0 && { "data-auth-wrong-note": "" })} data-auth-helper-note="" className="pl-[30px] text-[17px] font-body text-[#0F172A]">{note}</p>
      ))}
    </div>
  );
}

// The request never got an answer (offline, refused, timeout): the soft amber notice the sync notices
// use, the form is kept. Never red.
export function AuthNotice({ children }) {
  return <p role="status" data-auth-notice="" data-amber-notice="" className={`${AMBER_NOTICE} px-4 py-3 text-[17px] font-body ${AMBER_NOTICE_TEXT}`}>{children}</p>;
}

// A Forgot your PIN? style text link: 48px target, green, no fill.
export function TextLink({ children, ...props }) {
  return <button type="button" {...props} className="flex min-h-12 w-full items-center justify-center rounded-lg px-3 text-[18px] font-button text-primary-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">{children}</button>;
}

// Contact support: WhatsApp to the support number (the caller shows it only when one is set). Under a
// refusal (AuthFailureLine) and always on 77, under Set new PIN.
export function SupportLink({ supportNumber, share = openWhatsApp }) {
  return <TextLink data-support-link="" onClick={() => void share({ text: t("auth.supportText"), phone: supportNumber, anyCountry: true, title: t("auth.contactSupport") })}>{t("auth.contactSupport")}</TextLink>;
}

// UI polish 3, item 7: the one failure line of 74, 75, 77, 78 and the new recovery code PIN step
// (failure from authFailure.js). No answer: the amber notice. A refusal: the red line with an honest
// sentence; "refused" is the i18n key of the screen's own generic sentence, which offers support (the
// screen 79 support number, hidden when VITE_SUPPORT_WHATSAPP is empty). onSignIn: the Sign in link
// under "already has an account" (75). fieldKeys: a screen's own sentence (i18n key) for a refused field.
// wrongNote: a second line under the wrong phone or PIN sentence only (i18n key; Sign in 74, B1).
// wrong: a screen's own sentence (i18n key) for refused credentials (77, where a code is typed, not a PIN).
export function AuthFailureLine({ failure, id, refused, fieldKeys, wrong = "auth.wrongPhoneOrPin", wrongNote, wrongExtraNote, onSignIn, supportNumber = supportWhatsAppNumber(), share = openWhatsApp }) {
  if (!failure) return null;
  if (failure.kind === "offline") return <AuthNotice>{t("auth.offline")}</AuthNotice>;
  if (failure.kind === "busy") return <AuthNotice>{t("auth.busy")}</AuthNotice>;
  const text = {
    wrong: () => t(wrong),
    tooManyAttempts: () => t("auth.tooManyAttempts"),
    alreadyRegistered: () => t("auth.alreadyRegistered"),
    shopHasAccount: () => t("auth.shopHasAccount"),
    phoneNotReady: () => t("auth.phoneNotReady"),
    phoneUsedByOther: () => t("auth.phoneUsedByOther"),
    // A6: from 78, shown on 74 (the PIN is saved on the server, the person is not signed in here).
    pinSavedPhoneUsedByOther: () => t("auth.pinSavedPhoneUsedByOther"),
    weakPin: () => t("auth.weakPin"),
    field: () => t(fieldKeys?.[failure.field] ?? `auth.invalidField.${failure.field}`)
  }[failure.kind]?.() ?? t(refused);
  return (
    <div data-auth-failure={failure.kind} className="flex flex-col gap-1">
      <AuthErrorLine id={id} notes={failure.kind === "wrong" ? [wrongNote, wrongExtraNote].filter(Boolean).map((key) => t(key)) : []}>
        {text}
      </AuthErrorLine>
      {["alreadyRegistered", "shopHasAccount"].includes(failure.kind) && onSignIn && <PosSecondaryButton type="button" data-sign-in-link="" onClick={onSignIn}>{t("auth.signIn")}</PosSecondaryButton>}
      {["refused", "phoneNotReady", "alreadyRegistered", "shopHasAccount"].includes(failure.kind) && supportNumber && <SupportLink supportNumber={supportNumber} share={share} />}
    </div>
  );
}

// Why a form's button cannot be pressed yet: a grey helper line (never red) above the button.
export function FieldHint({ children, id }) {
  return <p id={id} role="status" data-field-reason="" className="text-helper font-body text-[#475569]">{children}</p>;
}

// The helper line under a button (text-helper, #475569, normal weight, centred).
export function AuthHelper({ children }) {
  return <p data-auth-helper="" className="text-center text-helper font-body text-[#475569]">{children}</p>;
}

// The phone number for sign-in: the shared phone rule and message (PhoneField.jsx) with the shop's
// country shown before it ("GH +233"). The number is required here. The field shows only the national
// digits (nationalPhoneDigits, UI polish 3); the auth client sends the international form.
export function useAuthPhone(phone) {
  const check = usePhoneCheck(phone);
  return { ...check, ready: Boolean(String(phone ?? "").trim()) && check.valid };
}

// The server refused this field ("Check your phone number." and its like, failure from authFailure.js).
// A weak chosen PIN (rules_global.weak_pin) is a refusal of the PIN field, whatever the screen calls it.
export function refusedField(failure, ...fields) {
  if (failure?.kind === "weakPin") return fields.includes("pin") || fields.includes("newPin");
  return failure?.kind === "field" && fields.includes(failure.field);
}

// errorId: the id of a server's line about this number, while it shows (the format error links itself).
export function AuthPhoneField({ label, value, onChange, check, errorId }) {
  const id = useId();
  const messageId = `${id}-message`;
  const country = COUNTRIES[currentShopCountry()] ?? COUNTRIES[DEFAULT_COUNTRY];
  // A number typed with its trunk 0 stays as typed while the field has focus, so no key press is lost;
  // the value handed up is always the national digits, and the display settles on them at blur.
  const [typed, setTyped] = useState(null);
  const national = nationalPhoneDigits(value, country.code);
  const shown = typed !== null && nationalPhoneDigits(typed, country.code) === national ? typed : national;
  const inputProps = phoneInputProps(check, messageId);
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className={`flex h-14 min-w-0 items-center rounded-[14px] border bg-white px-4 ${check.showError ? "border-status-red-900" : "border-slate-500"}`}>
        <span data-auth-country="" aria-hidden="true" className="shrink-0 whitespace-nowrap border-r-2 border-edge pr-3 text-[19px] font-input text-[#0F172A]">{country.code} +{country.callingCode}</span>
        <PhoneInput
          prefixed
          country={country.code}
          id={id}
          value={shown}
          onChange={(event) => { setTyped(/^\s*0(?!0)/.test(event.target.value) ? event.target.value : null); onChange(nationalPhoneDigits(event.target.value, country.code)); }}
          {...inputProps}
          {...(errorId && !check.showError ? fieldErrorProps(true, errorId) : null)}
          onBlur={(event) => { setTyped(null); inputProps.onBlur(event); }}
          className="h-full min-w-0 flex-1 border-0 bg-transparent pl-3 text-[19px] font-input text-[#0F172A] outline-none"
        />
      </div>
      <PhoneFieldMessage id={messageId} check={check} />
    </div>
  );
}
