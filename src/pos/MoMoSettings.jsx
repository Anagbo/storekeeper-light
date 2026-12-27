// 63 MoMo payments and 60 Receive MoMo payments, Settings screens: loaded with the other Settings screens when one is
// opened (lazyScreens.jsx). The MoMo screens of a sale or a payment are in MoMoScreens.jsx.
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { setPreference } from "../db/preferences.js";
import { formatGhs } from "../lib/money.js";
import { MOMO_CONFIG, PHONE_REQUEST_ENABLED, RECEIVING_NETWORKS, getMerchantMomoSettings, maskPhoneNumber, normalizeReceivingNumber, saveReceivingNumber } from "./momoConfig.js";
import { NETWORKS } from "./MoMoScreens.jsx";
import { ChoiceChip, PosActionBar, PosCard, PosPage, PosPrimaryButton, PosSecondaryButton, PosStatusTag, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { PhoneInput } from "./fields.jsx";
import { DISABLED_LOOK } from "./softTile.js";
import { SETTINGS_CARD, SettingsPane, useSettingsPane } from "./SettingsPane.jsx";
import { useLayoutContext } from "./layout.js";
import WideDialog, { DialogButtons, useWideDialogs } from "./WideDialog.jsx";
import { useBackHandler } from "./browserBack.js";

export function PaymentSettings({ params = {}, onBack, onNavigate, onUpdateParams, onPaneSaved }) {
  const taskColumn = useTaskColumn();
  // Wide Settings (D13b): drawn in the Settings pane, without Back; the phone content in order.
  const pane = useSettingsPane();
  const wideDialog = useWideDialogs();
  // Phone only (below 768px, layout.js): two bordered boxes, the second under its "When I tap MoMo" title (decided 11 Dec 2026).
  const boxed = useLayoutContext().mode === "phone" && !pane;
  const boxCls = `overflow-hidden ${SETTINGS_CARD}`;
  const [settings, setSettings] = useState({ number: "", network: MOMO_CONFIG.defaultNetwork, defaultMethod: "ask" });
  // Opened from 62 with no MoMo number (wiring 62 "Set up MoMo number"): the Customer sends to my
  // number switch is already on and the number field is focused. Back without Save changes nothing.
  const setUpNumber = Boolean(params.setUpNumber);
  const [enabled, setEnabled] = useState(() => params.momoSettingsDraft?.enabled ?? setUpNumber);
  // The stored choice is only rewritten when the owner taps the radio group. An unavailable "phone"
  // shows as Ask on screen but stays stored when something else (number, network) is saved.
  const [tapChoiceChanged, setTapChoiceChanged] = useState(false);
  const [numberInput, setNumberInput] = useState("");
  const [confirming, setConfirming] = useState(false);
  // The phone's Back answers the number question as Change does.
  useBackHandler(confirming, () => setConfirming(false));
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const savingRef = useRef(false);
  // draft_survives_trip_away: unsaved choices (switch, number, network, When I tap MoMo) are also kept
  // in the route params (momoSettingsDraft), so 60 and Back show them again over the saved values.
  // Save, Home or a tab drop them; nothing is stored before Save.
  const draftRef = useRef(params.momoSettingsDraft ?? null);
  function keepDraft(patch) {
    draftRef.current = { ...(draftRef.current ?? {}), ...patch };
    onUpdateParams?.({ momoSettingsDraft: draftRef.current });
    setSaved(false);
  }
  useEffect(() => { getMerchantMomoSettings().then((value) => {
    const draft = draftRef.current ?? {};
    setSettings({ ...value, ...(draft.network !== undefined && { network: draft.network }), ...(draft.defaultMethod !== undefined && { defaultMethod: draft.defaultMethod }) });
    setEnabled(draft.enabled ?? (Boolean(value.number) || setUpNumber));
    setNumberInput(draft.numberInput ?? value.number);
    if (draft.tapChoiceChanged) setTapChoiceChanged(true);
  }).catch((loadError) => console.error("Could not load payment settings.", loadError)); }, []);
  // The contract never shows a zero fee: the fee text needs Phone request on and a real fee above zero.
  const showPhoneFee = PHONE_REQUEST_ENABLED && MOMO_CONFIG.phoneRequestFeePesewas > 0;
  const normalizedNumber = enabled ? normalizeReceivingNumber(numberInput) : "";
  const numberChanged = enabled && normalizedNumber !== null && normalizedNumber !== settings.number;
  // rules_global.form_errors: shown after Save with a bad number, gone once it is a Ghana number.
  const numberErrors = useFormErrors([["number", enabled && normalizedNumber === null ? "Enter a valid mobile number, like 024 123 4567." : ""]]);
  async function save() {
    if (savingRef.current) return;
    setError("");
    if (!numberErrors.check()) return;
    // A new or changed number is confirmed, masked, before it is saved.
    if (numberChanged && !confirming) {
      setConfirming(true);
      return;
    }
    savingRef.current = true;
    try {
      await saveReceivingNumber({ enabled, number: numberInput, network: settings.network });
      if (tapChoiceChanged) await setPreference("momoDefault", settings.defaultMethod);
      setSaved(true);
      if (pane) {
        // In the Settings pane Save stays on Settings: the draft is dropped, the saved values are shown
        // again and the MoMo payments row says Set up or Not set up.
        draftRef.current = null;
        onUpdateParams?.({ momoSettingsDraft: undefined });
        const value = await getMerchantMomoSettings();
        setSettings(value);
        setNumberInput(value.number);
        setEnabled(Boolean(value.number));
        setTapChoiceChanged(false);
        setConfirming(false);
        savingRef.current = false;
        onPaneSaved?.();
        return;
      }
      onBack();
    } catch (saveError) {
      savingRef.current = false;
      setConfirming(false);
      setError(saveError instanceof TypeError ? saveError.message : "Could not save. Please try again.");
    }
  }
  // The masked confirmation (phone words). On wide (wide_layout.page_types.dialog) it is a small
  // WideDialog over the pane or the task column; Escape and the scrim are Change, focus goes back to Save.
  const confirmBody = <>
    <p id="momo-confirm-question" role="alert" className="text-lg font-name">Customers will send money to {maskPhoneNumber(normalizedNumber)} ({settings.network}). Is this your number?</p>
    <DialogButtons className="mt-2">
      <PosPrimaryButton type="button" onClick={() => void save()}><Check size={24} aria-hidden="true" />Yes, save</PosPrimaryButton>
      <PosSecondaryButton type="button" onClick={() => setConfirming(false)}>Change</PosSecondaryButton>
    </DialogButtons>
  </>;
  const maskedLine = enabled && (normalizedNumber ?? settings.number) ? `Customers will send to ${maskPhoneNumber(normalizedNumber ?? settings.number)} · ${settings.network}` : "";
  const tapOptions = [["ask", "Ask me each time"], ["direct", "Always: customer sends to my number"], ...(PHONE_REQUEST_ENABLED ? [["phone", "Always: phone request"]] : [])];
  // Settings panes (decided 2 Dec 2026): flat rows separated by thin dividers, no bordered cards.
  const feedback = <>
    {confirming && !wideDialog && <PosCard readOnly className="border-status-amber-700 bg-status-amber-50">{confirmBody}</PosCard>}
    {(boxed ? (!numberErrors.message && error) : (numberErrors.message || error)) && <p id={numberErrors.message ? "momo-number-error" : undefined} role="alert" className="text-[17px] font-name text-status-red-900">{numberErrors.message || error}</p>}
  </>;
  const customerSendsRow = <div data-row="customer-sends" className={boxed ? "px-[14px] py-[14px]" : "pb-4"}>
      <div className="flex min-h-12 items-center justify-between gap-3">
        <CardTitle as="h2">Customer sends to my number</CardTitle>
        <button type="button" role="switch" aria-checked={enabled} aria-label="Customer sends to my number" onClick={() => { setEnabled(!enabled); keepDraft({ enabled: !enabled }); setConfirming(false); }} className={`relative h-8 w-14 shrink-0 rounded-full border-2 ${enabled ? "border-primary bg-primary" : "border-slate-500 bg-slate-300"}`}>
          <span aria-hidden="true" className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow ${enabled ? "left-7" : "left-0.5"}`} />
        </button>
      </div>
      {enabled && <>
        <label className="mt-2 block font-name">My MoMo number<PhoneInput aria-label="My MoMo number" autoFocus={setUpNumber} value={numberInput} onChange={(event) => { setNumberInput(event.target.value); keepDraft({ numberInput: event.target.value }); setConfirming(false); }} autoComplete="tel" {...fieldErrorProps(Boolean(numberErrors.message), "momo-number-error")} className="mt-1 h-14 w-full rounded-xl border border-slate-500 px-3 text-xl" /></label>
        {/* Phone boxes: the number error sits right under the field it names. */}
        {boxed && numberErrors.message && <p id="momo-number-error" role="alert" className="mt-2 text-[17px] font-name text-status-red-900">{numberErrors.message}</p>}
        <fieldset className="mt-2">
          <legend className="mb-2 text-lg font-name">Network</legend>
          <div className="grid grid-cols-3 gap-2">{RECEIVING_NETWORKS.map((item) => <ChoiceChip key={item} selected={settings.network === item} onClick={() => { setSettings((current) => ({ ...current, network: item })); keepDraft({ network: item }); setConfirming(false); }} className="min-h-14 px-1 text-[17px]">{item}</ChoiceChip>)}</div>
        </fieldset>
        {maskedLine && <p className="mt-2 text-[17px] font-body text-primary">{maskedLine}</p>}
      </>}
    </div>;
  const phoneRequestRow = <div className={boxed ? "border-t border-edge px-[14px] py-[14px]" : "border-t-2 border-edge py-4"}>
      <div data-row="phone-request" className="flex min-h-12 items-center justify-between gap-3">
        <div className="min-w-0">
          <CardTitle as="h2">Phone request</CardTitle>
          <p className="text-[17px]">Confirmed by itself.{showPhoneFee ? ` Fee ${formatGhs(MOMO_CONFIG.phoneRequestFeePesewas)} per payment.` : ""}</p>
        </div>
        {!PHONE_REQUEST_ENABLED && <PosStatusTag>Coming soon</PosStatusTag>}
      </div>
      {/* rules_global.button_system.open_text_sweep: "Set up" is an other button on its own line under the card text. */}
      {PHONE_REQUEST_ENABLED && <PosActionBar pane={Boolean(pane || taskColumn)}><PosSecondaryButton type="button" aria-label="Phone request: set up" onClick={() => onNavigate("MoMoSetup")} className="mt-2 w-full">Set up</PosSecondaryButton></PosActionBar>}
    </div>;
  const tapTitle = <SectionHeading className={boxed ? "" : "border-t-2 border-edge"}>When I tap MoMo</SectionHeading>;
  const tapGroup = <div>
      <div role="radiogroup" aria-label="When I tap MoMo">
        {tapOptions.map(([value, label]) => {
          const chosen = settings.defaultMethod === value;
          const blocked = value === "phone" && !settings.phoneRequestAvailable;
          return <button key={value} type="button" role="radio" aria-checked={chosen} aria-disabled={blocked ? true : undefined} onClick={blocked ? undefined : () => { setTapChoiceChanged(true); setSettings((current) => ({ ...current, defaultMethod: value })); keepDraft({ defaultMethod: value, tapChoiceChanged: true }); }} className={`flex ${boxed ? "min-h-12 rounded-none" : "min-h-20 rounded-[14px]"} w-full items-center gap-3 px-4 py-3 text-left text-lg font-button ${boxed && value !== tapOptions[0][0] ? "border-t border-edge" : ""} ${blocked ? `cursor-not-allowed ${DISABLED_LOOK}` : chosen ? "bg-light-tab text-slate-950" : "bg-white text-slate-950"}`}>
            <span aria-hidden="true" data-radio-dot="" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${chosen ? "border-primary bg-primary" : "border-slate-500 bg-white"}`}>{chosen && <span className="h-2 w-2 rounded-full bg-on-primary" />}</span>
            <span className="min-w-0"><span className="block">{label}</span>{blocked && <span className="block text-helper font-body text-[#475569]">Set up phone request first</span>}</span>
          </button>;
        })}
      </div>
    </div>;
  const content = boxed ? <>
    <div data-box="momo-numbers" className={boxCls}>{customerSendsRow}{phoneRequestRow}</div>
    {feedback}
    <div className="flex flex-col">{tapTitle}<div data-box="momo-tap" className={boxCls}>{tapGroup}</div></div>
    {saved && <p role="status">Saved.</p>}
  </> : <>
    {customerSendsRow}
    {feedback}
    {phoneRequestRow}
    {tapTitle}
    {tapGroup}
    {saved && <p role="status">Saved.</p>}
  </>;
  const saveButton = <PosPrimaryButton type="button" onClick={() => void save()} className="h-[60px] min-h-0 rounded-[18px]"><Check size={28} aria-hidden="true" />Save</PosPrimaryButton>;
  const confirmDialog = confirming && wideDialog && <WideDialog role="alertdialog" labelledBy="momo-confirm-question" onClose={() => setConfirming(false)}><div className="flex flex-col gap-2">{confirmBody}</div></WideDialog>;
  // Wide Settings (D13b): Save is pinned at the bottom of the pane while the content scrolls.
  if (pane) return <><SettingsPane id="momo" title="MoMo payments" footer={<PosActionBar pane>{saveButton}</PosActionBar>}>{content}</SettingsPane>{confirmDialog}</>;
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="MoMo payments" onBack={onBack} />
    {content}
    {confirmDialog}
    {taskColumn ? <PosActionBar>{saveButton}</PosActionBar> : (
      <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-white px-4 pt-3 lg:left-60">
        <div className="mx-auto max-w-3xl">{saveButton}</div>
      </div>
    )}
  </PosPage>;
}

export function MoMoSetup({ params = {}, onBack, onNavigate, onUpdateParams, shopName = "My shop" }) {
  // draft_survives_trip_away: the payout network and number are also kept in the route params, so 56
  // and Back, or Back and Set up again, show them. They are stored only on Save and verify.
  const [network, setNetwork] = useState(params.payoutNetwork ?? MOMO_CONFIG.defaultNetwork);
  const [number, setNumber] = useState(params.payoutNumber ?? "");
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="Receive MoMo payments" onBack={onBack} />
    <p className="text-lg text-slate-800">Customers pay by MoMo. The money goes to the account below.</p>
    <div className="flex items-center gap-2 text-lg"><span className="font-name">Status</span><PosStatusTag>Not set up</PosStatusTag></div>
    <label className="font-name">Business name<input data-field-exempt="readOnly" value={shopName} readOnly className="mt-1 h-14 w-full rounded-2xl border border-slate-500 bg-white px-3 text-xl" /></label>
    <fieldset>
      <legend className="mb-2 text-lg font-name">Payout network</legend>
      <div className="flex flex-wrap gap-2">{NETWORKS.map((item) => <ChoiceChip key={item} aria-label={`Payout ${item}`} selected={network === item} onClick={() => { setNetwork(item); onUpdateParams?.({ payoutNetwork: item }); }} className="min-h-14 min-w-[6.5rem] flex-1 px-2">{item}</ChoiceChip>)}</div>
    </fieldset>
    <label className="font-name">Payout MoMo number<PhoneInput value={number} onChange={(event) => { setNumber(event.target.value); onUpdateParams?.({ payoutNumber: event.target.value }); }} className="mt-1 h-14 w-full rounded-2xl border border-slate-500 px-3 text-xl" /></label>
    <p className="text-[17px] text-slate-800">Payouts come on Paystack’s schedule, not the moment a customer pays.</p>
    <div className="flex-1" />
    <PosActionBar><PosPrimaryButton type="button" onClick={async () => {
      // The payout account is separate from the number customers send to directly (62).
      await setPreference("paystackPayoutNumber", number);
      await setPreference("paystackPayoutNetwork", network);
      if (params.returnToMomo) onNavigate("MoMoPayment", { ...params, paystackSetUp: true });
      else onBack();
    }}><Check size={28} aria-hidden="true" />Save and verify</PosPrimaryButton></PosActionBar>
  </PosPage>;
}
