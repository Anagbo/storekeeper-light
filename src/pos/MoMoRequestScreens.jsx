// The screens of a phone request (56 to 59), loaded when the first of them is opened (lazyScreens.jsx). How the customer
// pays (61) and Customer sends (62), which a sale with MoMo passes through, are in MoMoScreens.jsx and come with Sell.
import { useEffect, useState } from "react";
import { Clock3, Smartphone } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { secondsUntil } from "../lib/countdown.js";
import { formatPhoneForDisplay, phoneForField } from "../lib/phoneNumber.js";
import { MOMO_CONFIG, NETWORKS, PHONE_REQUEST_ENABLED } from "./momoConfig.js";
import { getMomoAmountPesewas } from "./paymentAmount.js";
import { ChoiceChip, PosActionBar, PosPage, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";
import { EventDetail, KeyValueRows } from "./KeyValueRows.jsx";
import { PhoneInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";

export function MoMoPayment({ params = {}, onBack, onNavigate, onUpdateParams }) {
  // draft_survives_trip_away: the customer's network and number are also kept in the route params, so
  // 58 and Back, or Back to 60 and forward again, show them.
  const [network, setNetwork] = useState(params.requestNetwork ?? "MTN");
  // A saved number shows in the local form (small_fixes_221); one typed here comes back as typed.
  const [phone, setPhone] = useState(params.requestPhone ?? phoneForField(params.customer?.phone ?? params.phone ?? ""));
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
      <div className="flex flex-wrap gap-2">{NETWORKS.map((item) => <ChoiceChip key={item} aria-label={`Network ${item}`} selected={network === item} onClick={() => { setNetwork(item); onUpdateParams?.({ requestNetwork: item }); }} className="min-h-14 min-w-[6.5rem] flex-1 px-2">{item}</ChoiceChip>)}</div>
    </fieldset>
    <label className="font-name">Customer’s MoMo number<PhoneInput aria-label="Customer’s MoMo number" value={phone} onChange={(event) => { setPhone(event.target.value); onUpdateParams?.({ requestPhone: event.target.value }); }} className="mt-1 h-14 w-full rounded-xl border border-slate-500 px-3 text-xl" /></label>
    <PosActionBar
      secondary={<PosSecondaryButton type="button" className="w-full" onClick={() => onNavigate("MoMoDirect", params)}>Customer already paid me directly</PosSecondaryButton>}
      secondaryNote={<p className="-mt-2 text-center text-helper text-slate-700">Saved as MoMo · you confirmed.</p>}
    >
      <PosPrimaryButton type="button" disabled={!PHONE_REQUEST_ENABLED} onClick={() => onNavigate(network === "Telecel" ? "MoMoCode" : "MoMoWaiting", { ...params, network, phone })}><Smartphone size={24} aria-hidden="true" />Send request</PosPrimaryButton>
    </PosActionBar>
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
      <span className="mt-1 inline-block rounded-xl border border-status-amber-700 bg-status-amber-100 px-3 py-1 text-lg font-button text-status-amber-800">Expires in {minutes}:{seconds}</span>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {/* E11: looks disabled only while disabled. Restarting the wait is all it can do until a
          backend sends the request again; it stays disabled while Phone request is off. */}
      <button type="button" disabled={secondsRemaining > 0 || !PHONE_REQUEST_ENABLED} onClick={() => { setExpiresAt(Date.now() + MOMO_WAIT_SECONDS * 1000); setNow(Date.now()); }} className={`min-h-14 rounded-2xl ${SECONDARY_TINT} px-2 font-button ${SECONDARY_DISABLED}`}>Resend request</button>
      <button type="button" onClick={onCancel} className="min-h-14 rounded-2xl border-2 border-status-red-900 bg-white px-2 font-button text-status-red-900">Cancel request</button>
    </div>
    <p className="text-center text-[17px] font-body text-[#0F172A]">Nothing is recorded until Paystack confirms the payment.</p>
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
    <PosActionBar reason={<p className="text-[17px] font-body text-[#0F172A]">Code not arriving? Go back and send the request again.</p>}>
      <PosPrimaryButton type="button" disabled={!code.trim()} onClick={() => onNavigate("MoMoWaiting", params)}>Submit code</PosPrimaryButton>
    </PosActionBar>
  </PosPage>;
}

export function MoMoNotCompleted({ params = {}, onBack, onNavigate, onPayAnotherWay }) {
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title="Payment not completed" onBack={onBack} /><p className="text-lg font-body">The phone request was not completed. Nothing was saved.</p><PosActionBar secondary={<><PosSecondaryButton type="button" onClick={onPayAnotherWay}>Pay another way</PosSecondaryButton><PosSecondaryButton type="button" onClick={() => onNavigate("Home", { toStart: true })}>Cancel sale</PosSecondaryButton></>}><PosPrimaryButton type="button" onClick={() => onNavigate("MoMoPayment", params)}>Try again</PosPrimaryButton></PosActionBar></PosPage>;
}
