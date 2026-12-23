import { useEffect, useRef, useState } from "react";
import { Banknote, Check, Clock3, Copy, Send, Smartphone, UserRound } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { secondsUntil } from "../lib/countdown.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { MOMO_CONFIG, PHONE_REQUEST_ENABLED, getMerchantMomoSettings, recordMomoLastUsed } from "./momoConfig.js";
import { getMomoAmountPesewas } from "./paymentAmount.js";
import { PosPage, PosPrimaryButton, PosSecondaryButton, PosStatusTag, PosBottomRow, BOTTOM_ROW_PAGE, VIEW_SELECTED_LOOK, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { SECONDARY_DISABLED, SECONDARY_TINT, SOFT_HERO, SOFT_HERO_LABEL } from "./softTile.js";

// rules_global.visual_system points 2 and 4 (run 3): a network button is the tint when not chosen; chosen it is
// the selected fill with the 2px dark-green border. No tick: these buttons never had one, and at 340px three of
// them share a row (AirtelTigo would not fit beside a tick). Same 3px-to-2px frame in both states.
export const networkLook = (chosen) => `border-2 ${chosen ? VIEW_SELECTED_LOOK : `border-transparent ${SECONDARY_TINT}`}`;
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import { useSaveAttempt } from "./useSaveAttempt.js";
import { useBackBlock } from "./browserBack.js";
import { EventDetail, KeyValueRows } from "./KeyValueRows.jsx";
import { PhoneInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { useCan } from "../sync/role.js";
import { askSellerFirst } from "../sync/sellingAs.js";

export const NETWORKS = ["MTN", "Telecel", "AirtelTigo"];

// 62's "MoMo part of a GH₵{total} …" line: what the full amount is on the screen that asked.
const SPLIT_PART_OF = Object.freeze({ sale16: "sale", collect27: "payment", plan19: "payment" });

// 62 after a failed Received (wiring 62, 12 Nov 2026; the button is “Received” since 14 Dec 2026): the
// same words whether the save certainly failed or its result is unknown. Received again reuses the
// attempt key while the result is unknown, so it cannot record twice.
const SAVE_FAILED_62 = "We could not confirm that this was saved. Check Today’s transactions first. Tap Received again only if the payment is not there.";

// The tiles on 61 open the next screen; they are links, not toggles (E10: no aria-pressed).
function ChoiceTile({ icon: Icon, title, detail, disabled = false, highlighted = false, onClick, children }) {
  // Soft look (run 3): a tile is a secondary button, the tint with no outline; the last used one keeps its
  // "Last used" tag (highlighted no longer changes the frame: a dark-green frame means selected). Disabled is the grey.
  void highlighted;
  return <button type="button" disabled={disabled} onClick={onClick} className={`flex min-h-[92px] items-center gap-3 rounded-[20px] border-[3px] border-transparent p-3 text-left ${SECONDARY_TINT} ${SECONDARY_DISABLED}`}>
    <Icon size={30} className="shrink-0 text-primary" aria-hidden="true" />
    <span className="min-w-0 flex-1"><b className="block text-xl font-name">{title}</b><span className="text-[17px] text-slate-800">{detail}</span>{children}</span>
  </button>;
}

// MoMo is set up with change_shop_settings (the owner): without it Phone request is off until it is set
// up, never a way to set it up.
export function MoMoChoice({ params = {}, onBack, onNavigate, onReplace, onPick }) {
  const setsUp = useCan("change_shop_settings");
  const [settings, setSettings] = useState({ defaultMethod: "ask", lastUsed: "", phoneRequestAvailable: false });
  useEffect(() => { getMerchantMomoSettings().then(setSettings).catch((error) => console.error("Could not load MoMo settings.", error)); }, []);
  // MOMOPICK on 16: Direct records the method and returns to 16 "not confirmed yet"; 62 comes after
  // Done (MOMO16). Nothing is requested or confirmed here.
  const directReturnsNow = Boolean(params.pickOnly && params.confirmAtDone && onPick);
  function chooseDirect(replace = false) {
    if (directReturnsNow) onPick({ ...params, momoMethod: "direct" });
    else if (replace) onReplace("MoMoDirect", { ...params, momoMethod: "direct" });
    else onNavigate("MoMoDirect", { ...params, momoMethod: "direct" });
  }
  // "When I tap MoMo" on 63 can skip this screen (K12). Always: phone request falls back to Ask
  // (this screen) unless Phone request is available: flag on and a payout saved (getMerchantMomoSettings).
  useEffect(() => {
    if (settings.defaultMethod === "direct") chooseDirect(true);
    else if (settings.defaultMethod === "phone") onReplace("MoMoPayment", { ...params, momoMethod: "paystack", returnToMomo: true });
  }, [settings.defaultMethod]);
  // Only a method that was actually used before is tagged Last used (A5).
  const lastUsed = settings.lastUsed;
  const paymentAmountPesewas = getMomoAmountPesewas(params);
  const phoneRequestOn = PHONE_REQUEST_ENABLED && (setsUp || settings.phoneRequestAvailable);
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="MoMo payment" onBack={onBack} />
    <p className="text-[22px] font-amount">Customer pays {formatGhs(paymentAmountPesewas)}</p>
    <SectionHeading>How will they pay?</SectionHeading>
    <ChoiceTile icon={Send} title="Customer sends to my number" detail="Free. You check the MoMo message." highlighted={lastUsed === "direct"} onClick={() => { void recordMomoLastUsed("direct"); chooseDirect(); }}>
      {lastUsed === "direct" && <PosStatusTag compact>Last used</PosStatusTag>}
    </ChoiceTile>
    <ChoiceTile icon={Smartphone} title="Phone request" detail={phoneRequestOn ?`Customer approves on their phone. Confirmed by itself.${MOMO_CONFIG.phoneRequestFeePesewas > 0 ? ` Fee ${formatGhs(MOMO_CONFIG.phoneRequestFeePesewas)}.` : ""}` : "Not available yet"} disabled={!phoneRequestOn} highlighted={lastUsed === "phone"} onClick={() => { void recordMomoLastUsed("phone"); onNavigate(settings.phoneRequestAvailable ? "MoMoPayment" : "MoMoSetup", { ...params, momoMethod: "paystack", returnToMomo: true }); }}>
      {lastUsed === "phone" && <PosStatusTag compact>Last used</PosStatusTag>}
    </ChoiceTile>
    {setsUp && <p className="text-[17px] font-body text-[#475569]">Change the usual choice in Settings.</p>}
  </PosPage>;
}

export function MoMoDirect({ params = {}, onBack, onConfirm, onPick, onSetUpNumber }) {
  const setsUp = useCan("change_shop_settings");
  const taskColumn = useTaskColumn();
  const { wide } = useLayoutContext();
  const [settings, setSettings] = useState({ number: "", network: "" });
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [saveError, setSaveError] = useState("");
  const savingRef = useRef(false);
  const saveAttempt = useSaveAttempt();
  const paymentAmountPesewas = getMomoAmountPesewas(params);
  async function confirmReceived() {
    if (savingRef.current || !settings.number) return;
    // Shared phone: only a real save asks here; a pick or a confirm step records on the screen it
    // returns to, which asks.
    if (!params.pickOnly && !params.confirmFor && askSellerFirst(() => void confirmReceived())) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError("");
    const details = { ...params, momoMethod: "direct", verification: "merchant_confirmed" };
    try {
      // D11: only a real save (not a pick) gets an attempt key. A confirm step (confirmFor: Done on
      // 16, Received on 27, Save plan on 19) returns to that screen, which commits with its own key.
      await (params.pickOnly || params.confirmFor
        ? onPick(details)
        : saveAttempt.run(details, (attemptId) => onConfirm({ ...details, attemptId })));
    } catch (saveFailure) {
      // Release the guard only on failure; on success this screen is replaced.
      savingRef.current = false;
      setSaving(false);
      // Certainly not saved, or result unknown: the same words (wiring 62). An unknown result keeps
      // the attempt key, so Received again returns the first save instead of a second one.
      setSaveError(SAVE_FAILED_62);
    }
  }
  useEffect(() => {
    getMerchantMomoSettings()
      .then((value) => { setSettings(value); setSettingsLoaded(true); })
      .catch((error) => console.error("Could not load receiving settings.", error));
  }, []);
  // Wiring 62 "No MoMo number saved" (14 Nov 2026): there is no number the customer could have sent
  // to, so the number card becomes "Your MoMo number is not set up yet" with Set up MoMo number (63),
  // the steps are hidden and Received stays off. 63's Save goes Back here with the draft intact.
  const noNumber = settingsLoaded && !settings.number;
  // Copy shows "Copied" on the button itself for two seconds (wiring 62).
  const copiedTimer = useRef(null);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  async function copyNumber() {
    if (!settings.number) return;
    try {
      await navigator.clipboard.writeText(settings.number);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch (error) { console.error("Could not copy MoMo number.", error); }
  }
  // A split: the amount is only the MoMo part (wiring 62). The line names the full payment on the
  // screen that asked: a sale on 16, a payment on 27 from 25/26 (collection) or from 19 (plan).
  const partOf = SPLIT_PART_OF[params.confirmFor];
  const splitTotalPesewas = !partOf ? null
    : Number.isSafeInteger(params.splitTotalPesewas) ? params.splitTotalPesewas
      : params.confirmFor === "sale16" ? params.amountPesewas : null;
  const isSplitPart = Number.isSafeInteger(splitTotalPesewas) && splitTotalPesewas > paymentAmountPesewas;
  // The name customers see when they send: no MoMo account name is stored yet, so the name and its
  // line show only once one is known (owner question, 12 Nov 2026).
  const accountName = settings.accountName ?? "";
  const steps = ["Wait for the MoMo message.", "Check that the amount and the name are right.", "Check your MoMo balance went up, not only the SMS."];
  // Layout and wording only (redesign 12 Nov 2026). The screen's own words never say "Saved": nothing is
  // recorded until Received is tapped. The body scrolls; Received stays in view.
  // rules_global.back_button.bottom_rule and wiring 62 (14 Dec 2026, owner): the main button reads
  // “Received” with the money icon; on the phone the pinned footer is PosBottomRow (Back left, Received
  // right, both 56px), the notices above it and the quiet line under it. Wide is unchanged.
  const notices = <>
    {saveError && <p role="alert" className={`w-full text-[17px] font-name text-status-red-900 ${wide ? "" : "order-first col-span-2"}`}>{saveError}</p>}
    {/* Only "Still saving…" here: after a failure the text above says to tap Received again. */}
    {saveAttempt.checking && <div className={wide ? "contents" : "order-first col-span-2"}><SaveAttemptNotice saveAttempt={saveAttempt} busy={saving} onTryAgain={() => void confirmReceived()} /></div>}
  </>;
  const receivedButton = <PosPrimaryButton type="button" disabled={saving || !settings.number} aria-describedby={noNumber ? "momo-no-number-why" : undefined} onClick={() => void confirmReceived()} className={`${wide ? "h-[60px]" : "h-14"} min-h-0 rounded-[18px] text-[21px]`}><Banknote size={26} aria-hidden="true" />Received</PosPrimaryButton>;
  const recordedAs = <p className={`text-[17px] font-body text-slate-600 ${wide ? "" : "col-span-2 text-center"}`}>Will be recorded as MoMo · you confirmed.</p>;
  return <PosPage className={`flex flex-col gap-3 ${wide ? "!pb-40" : BOTTOM_ROW_PAGE}`}>
    <ScreenHeader title="Customer sends" onBack={wide ? onBack : undefined} />
    {/* A soft tile, so Received is the one saturated block on the screen. */}
    <section className={`amount-fit-container ${SOFT_HERO} px-[18px] py-3.5`}>
      <p className={`text-[17px] font-name ${SOFT_HERO_LABEL}`}>Ask the customer to send</p>
      {/* 42px; only an amount too long for a narrow phone shrinks to fit the card. */}
      <p className="mt-0.5 overflow-hidden whitespace-nowrap text-[42px] font-amount-big leading-[1.1]" style={{ fontSize: heroAmountSize(formatGhs(paymentAmountPesewas)) }}>{formatGhs(paymentAmountPesewas)}</p>
    </section>
    {isSplitPart && <p className="-mt-1 text-[17px] font-body text-slate-600">MoMo part of a {formatGhs(splitTotalPesewas)} {partOf}</p>}
    {noNumber ? <section data-card="no-momo-number" className="flex flex-col gap-3 rounded-[18px] border-2 border-status-amber-500 bg-status-amber-50 px-3.5 py-3">
      <CardTitle as="h2" id="momo-no-number-why">Your MoMo number is not set up yet</CardTitle>
      {setsUp && <PosPrimaryButton type="button" onClick={() => onSetUpNumber?.()} className="h-[60px] min-h-0 rounded-[18px] text-[21px]"><Smartphone size={26} aria-hidden="true" />Set up MoMo number</PosPrimaryButton>}
    </section> : <>
    <section className="flex flex-col gap-1.5 rounded-[18px] border border-edge bg-white px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 text-[17px] font-name text-slate-600">Send to my number</span>
        <button type="button" aria-label="Copy number" disabled={!settings.number} onClick={() => void copyNumber()} className={`flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl ${SECONDARY_TINT} px-3.5 text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}`}>
          {copied ? <Check size={20} aria-hidden="true" /> : <Copy size={20} aria-hidden="true" />}{copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="whitespace-nowrap text-[34px] font-amount-big leading-tight tracking-[0.5px] text-slate-900">{formatPhoneForDisplay(settings.number) || "—"}</p>
      <div className="flex flex-wrap items-center gap-2">
        {settings.network && <span className="rounded-[10px] bg-status-amber-200 px-2.5 py-0.5 text-[17px] font-button text-slate-900">{settings.network}</span>}
        {accountName && <span className="min-w-0 text-[19px] font-name">{accountName}</span>}
      </div>
      {accountName && <p className="text-[17px] text-slate-600">The customer will see this name when they send.</p>}
    </section>
    <section className="flex flex-col gap-3 rounded-[18px] border-2 border-status-amber-500 bg-status-amber-50 p-3.5">
      <CardTitle as="h2">Before you tap Received</CardTitle>
      <ol className="flex flex-col gap-3">
        {steps.map((step, index) => <li key={step} className="flex items-start gap-3">
          <span aria-hidden="true" className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-primary text-[17px] font-button text-on-primary">{index + 1}</span>
          <span className="min-w-0 pt-0.5 text-lg font-body leading-snug">{step}</span>
        </li>)}
      </ol>
    </section>
    </>}
    {wide ? (
      /* Wide task column: the footer is the bottom of the panel, not pinned to the window. */
      <div className={taskColumn ? "mt-auto pt-2.5" : "safe-bottom fixed inset-x-0 bottom-0 z-30 border-t-2 border-edge-mid bg-white px-4 pt-2.5 lg:left-60"}>
        <div className="mx-auto flex max-w-3xl flex-col items-center gap-1.5">
          {notices}
          {receivedButton}
          {recordedAs}
        </div>
      </div>
    ) : <PosBottomRow onBack={onBack} className="gap-y-1.5 border-t-2 border-edge-mid">{receivedButton}{notices}{recordedAs}</PosBottomRow>}
  </PosPage>;
}

// The hero amount at 42px, or smaller when its text would not fit the card width (cqi).
function heroAmountSize(text) {
  return `min(42px, ${(100 / (text.length * 0.66)).toFixed(1)}cqi)`;
}

export function MoMoPayment({ params = {}, onBack, onNavigate, onUpdateParams }) {
  // draft_survives_trip_away: the customer's network and number are also kept in the route params, so
  // 58 and Back, or Back to 60 and forward again, show them.
  const [network, setNetwork] = useState(params.requestNetwork ?? "MTN");
  const [phone, setPhone] = useState(params.requestPhone ?? params.customer?.phone ?? params.phone ?? "");
  const paymentAmountPesewas = getMomoAmountPesewas(params);
  // The contract never shows a zero fee: the fee shows only with Phone request on and a fee above zero.
  const showFee = PHONE_REQUEST_ENABLED && MOMO_CONFIG.phoneRequestFeePesewas > 0;
  const feePesewas = showFee ? MOMO_CONFIG.phoneRequestFeePesewas : 0;
  const merchantReceivesPesewas = Math.max(0, paymentAmountPesewas - feePesewas);
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="MoMo payment" onBack={onBack} />
    <section className="rounded-[20px] bg-primary p-3 text-on-primary">
      <p className="text-lg font-name text-on-primary">Customer pays</p>
      <p className="text-4xl font-amount-big text-on-primary">{formatGhs(paymentAmountPesewas)}</p>
      {/* Wiring 56 "Key-value rows" (16 Nov 2026): rows Fee and You receive under the amount, white on the green
          card, the line in white at about 35% opacity. A zero fee is never shown. */}
      <KeyValueRows name="momo-fee" className="mt-1">
        {showFee && <EventDetail amount tone="onDark" label={t("kv.fee")} name="fee">{formatGhs(feePesewas)}</EventDetail>}
        <EventDetail amount tone="onDark" label={t("kv.youReceive")} name="you-receive">{formatGhs(merchantReceivesPesewas)}</EventDetail>
      </KeyValueRows>
    </section>
    <fieldset>
      <legend className="mb-2 text-lg font-name">Customer’s network</legend>
      <div className="flex flex-wrap gap-2">{NETWORKS.map((item) => <button key={item} type="button" aria-label={`Network ${item}`} aria-pressed={network === item} onClick={() => { setNetwork(item); onUpdateParams?.({ requestNetwork: item }); }} className={`min-h-14 min-w-[6.5rem] flex-1 rounded-xl px-2 font-button ${networkLook(network === item)}`}>{item}</button>)}</div>
    </fieldset>
    <label className="font-name">Customer’s MoMo number<PhoneInput aria-label="Customer’s MoMo number" value={phone} onChange={(event) => { setPhone(event.target.value); onUpdateParams?.({ requestPhone: event.target.value }); }} className="mt-1 h-14 w-full rounded-xl border border-slate-500 px-3 text-xl" /></label>
    <PosPrimaryButton type="button" disabled={!PHONE_REQUEST_ENABLED} onClick={() => onNavigate(network === "Telecel" ? "MoMoCode" : "MoMoWaiting", { ...params, network, phone })}><Smartphone size={24} aria-hidden="true" />Send request</PosPrimaryButton>
    <PosSecondaryButton type="button" className="w-full" onClick={() => onNavigate("MoMoDirect", params)}>Customer already paid me directly</PosSecondaryButton>
    <p className="-mt-2 text-center text-[17px] text-slate-700">Saved as MoMo · you confirmed.</p>
  </PosPage>;
}

// Wait before Resend request is allowed. The length is an open owner decision.
const MOMO_WAIT_SECONDS = 120;

export function MoMoWaiting({ params = {}, onCancel }) {
  const paymentAmountPesewas = getMomoAmountPesewas(params);
  // E5: the wait is an end time, recomputed from the clock on each tick, so it stays right
  // when the browser slows a background tab.
  const [expiresAt, setExpiresAt] = useState(() => Date.now() + MOMO_WAIT_SECONDS * 1000);
  const [now, setNow] = useState(() => Date.now());
  const secondsRemaining = secondsUntil(expiresAt, now);
  const expired = secondsRemaining <= 0;
  useEffect(() => {
    if (expired) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt, expired]);
  const minutes = Math.floor(secondsRemaining / 60);
  const seconds = String(secondsRemaining % 60).padStart(2, "0");
  const phone = params.phone ?? params.customer?.phone ?? "";
  const network = params.network ?? MOMO_CONFIG.defaultNetwork;
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="Waiting for customer" />
    <div className="pt-1 text-center">
      <div className="mx-auto mb-2 grid h-24 w-24 place-items-center rounded-full border-[3px] border-status-amber-700 bg-status-amber-100 text-status-amber-800"><Clock3 size={56} aria-hidden="true" /></div>
      <p className="mt-1 text-lg text-slate-700">We sent a request to {formatPhoneForDisplay(phone) || "the customer’s number"} ({network}). Ask the customer to approve it on their phone.</p>
      <p className="mt-2 text-4xl font-amount-big">{formatGhs(paymentAmountPesewas)}</p>
      <span className="mt-1 inline-block rounded-xl border-2 border-status-amber-700 bg-status-amber-100 px-3 py-1 text-lg font-button text-status-amber-800">Expires in {minutes}:{seconds}</span>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {/* E11: looks disabled only while disabled. Restarting the wait is all it can do until a
          backend sends the request again; it stays disabled while Phone request is off. */}
      <button type="button" disabled={secondsRemaining > 0 || !PHONE_REQUEST_ENABLED} onClick={() => { setExpiresAt(Date.now() + MOMO_WAIT_SECONDS * 1000); setNow(Date.now()); }} className={`min-h-14 rounded-2xl ${SECONDARY_TINT} px-2 font-button ${SECONDARY_DISABLED}`}>Resend request</button>
      <button type="button" onClick={onCancel} className="min-h-14 rounded-2xl border-2 border-status-red-900 bg-white px-2 font-button text-status-red-900">Cancel request</button>
    </div>
    <p className="text-center text-[17px] text-slate-700">Nothing is recorded until Paystack confirms the payment.</p>
  </PosPage>;
}

export function MoMoCode({ params = {}, onBack, onNavigate }) {
  const [code, setCode] = useState("");
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="Enter the code" onBack={onBack} />
    {/* 58 is reached only from a customer sale (56), so the customer wording applies (K15). */}
    <p className="text-lg font-body">The customer got a code by SMS. Ask them for it.</p>
    <label className="font-name">Code<TextInput fieldType="freeText" hint="code" value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" className="mt-1 h-14 w-full rounded-xl border border-slate-500 px-3 text-xl" /></label>
    {/* L3: the code stays in this screen's own state. It is not copied into the route params,
        where it would sit in the history. The backend call will send it from here. */}
    <PosPrimaryButton type="button" disabled={!code.trim()} onClick={() => onNavigate("MoMoWaiting", params)}>Submit code</PosPrimaryButton>
    <p className="text-[17px] text-slate-700">Code not arriving? Go back and send the request again.</p>
  </PosPage>;
}

export function MoMoNotCompleted({ params = {}, onBack, onNavigate, onPayAnotherWay }) {
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title="Payment not completed" onBack={onBack} /><p className="text-lg font-body">The phone request was not completed. Nothing was saved.</p><PosPrimaryButton type="button" onClick={() => onNavigate("MoMoPayment", params)}>Try again</PosPrimaryButton><PosSecondaryButton type="button" onClick={onPayAnotherWay}>Pay another way</PosSecondaryButton><PosSecondaryButton type="button" onClick={() => onNavigate("Home", { toStart: true })}>Cancel sale</PosSecondaryButton></PosPage>;
}
