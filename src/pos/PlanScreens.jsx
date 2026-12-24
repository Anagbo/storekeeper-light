import { useEffect, useMemo, useRef, useState } from "react";
import { Banknote, Check, Smartphone } from "lucide-react";
import { formatDate } from "../lib/formatDate.js";
import { formatGhs } from "../lib/money.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { getPreference } from "../db/preferences.js";
import { appendPlanPayment, createPlanCashCode, getPlanLastUsedMethod, getPlanPaymentConfiguration, groupPlanPayments, listPlanPayments, PLAN_CONFIG, planMethodLabel, planPaymentRows, planStatusLabel } from "./planPayments.js";
import { PHONE_REQUEST_ENABLED } from "./momoConfig.js";
import { ChoiceChip, PosActionBar, PosCard, PosPage, PosPrimaryButton, PosStatusTag } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading, SheetHeader } from "./ScreenHeader.jsx";
import { useBackBlock } from "./browserBack.js";
import { EventDetail, KeyValueRows } from "./EventRows.jsx";
import { PhoneInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { SettingsPane, useSettingsPane } from "./SettingsPane.jsx";
import { DISABLED_ROW, SECONDARY_TINT, SOFT_TILE, SOFT_TILE_DIVIDERS } from "./softTile.js";
import WideDialog from "./WideDialog.jsx";

const NETWORKS = ["MTN", "Telecel", "AirtelTigo"];

const PLAN_STATUS_TONES = Object.freeze({ confirmed: "green", waiting: "amber", failed: "red", reversed: "red" });

function daysLeft(expiry) {
  const time = Date.parse(expiry);
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - Date.now()) / 86400000)) : 0;
}

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

// 64: one status for the plan card. The paid plan wins over the trial; a missing or past
// expiry is calm (amber), never a red alarm.
function planStatus(expiry, trialActive, trialExpiry) {
  const time = Date.parse(expiry);
  const today = startOfToday();
  if (Number.isFinite(time) && time >= today + 86400000) {
    const days = daysLeft(expiry);
    // Wiring 64 "Key-value rows" (16 Nov 2026): rows Active until (dd/mm/yyyy) and Days left (a number).
    return { kind: "active", label: "Active", tone: "green", rows: [{ name: "active-until", label: t("kv.activeUntil"), value: formatDate(expiry) }, { name: "days-left", label: t("kv.daysLeft"), value: String(days) }] };
  }
  if (Number.isFinite(time) && time >= today) return { kind: "due", label: "Due today", tone: "amber", line: "Due today" };
  if (trialActive && Number.isFinite(Date.parse(trialExpiry))) {
    const days = Math.max(1, daysLeft(trialExpiry));
    // The Trial tag is on the card header; the days left are a row, like the active plan.
    return { kind: "trial", label: "Trial", tone: "neutral", rows: [{ name: "days-left", label: t("kv.daysLeft"), value: String(days) }] };
  }
  return {
    kind: "ended",
    label: "Late",
    tone: "amber",
    line: Number.isFinite(time) ? `Your plan ended on ${formatDate(expiry)}. Your sales and records are safe.` : "Your plan is not active. Your sales and records are safe."
  };
}

export function MyPlan({
  expiry = "",
  onBack,
  onNavigate,
  subscriptionExpiry = "",
  trialActive = false,
  trialExpiry = ""
}) {
  const [payments, setPayments] = useState([]);
  useEffect(() => { listPlanPayments().then((rows) => setPayments(groupPlanPayments(rows))).catch((error) => console.error("Could not load plan payments.", error)); }, []);
  const status = planStatus(expiry || subscriptionExpiry, trialActive, trialExpiry);
  // Wide Settings (D13c): drawn in the Settings pane, without Back. The plan card and the payments are
  // soft tiles (read-only), Pay now is the only green button and opens 65 as a WideDialog over the pane.
  const pane = useSettingsPane();
  const [paying, setPaying] = useState(false);
  if (pane) return <SettingsPane id="plan" title="My plan">
    <section aria-labelledby="plan-card-title" data-plan-card="" className={`${SOFT_TILE} flex flex-col gap-2 p-5`}>
      <div className="flex items-center justify-between gap-3"><CardTitle id="plan-card-title">Shop plan</CardTitle><PosStatusTag tone={status.tone} large>{status.label}</PosStatusTag></div>
      <p className="flex items-baseline gap-2 text-[#0F172A]"><span className="text-[36px] font-amount-big">{formatGhs(PLAN_CONFIG.amountPesewas)}</span><span className="text-[17px] font-body">a month</span></p>
      {status.rows
        ? <KeyValueRows name="plan-status" className={SOFT_TILE_DIVIDERS}>{status.rows.map((row) => <EventDetail key={row.name} label={row.label} name={row.name}>{row.value}</EventDetail>)}</KeyValueRows>
        : <p className="text-[17px] font-body text-slate-800">{status.line}</p>}
    </section>
    {status.kind !== "ended" && <p className="text-helper font-body text-[#475569]">Your sales and records stay safe if a payment is late.</p>}
    <PosActionBar pane><PosPrimaryButton type="button" onClick={() => setPaying(true)}>Pay now</PosPrimaryButton></PosActionBar>
    <SectionHeading>Payments</SectionHeading>
    {payments.length === 0
      ? <p className="text-[17px]">No payments yet.</p>
      : <LimitedList rows={payments} rowSelector="[data-row=payment]">{(shownRows) => <div className="flex flex-col gap-2">{shownRows.map((payment) => <div key={payment.id} data-row="payment" className={`${SOFT_TILE} flex items-center justify-between gap-3 px-4 py-3`}>
          <div className="min-w-0"><p className="text-[17px] font-name">{planMethodLabel(payment.method)}</p><p className="text-helper text-slate-700">{formatDate(payment.createdAt)}</p></div>
          <div className="flex shrink-0 flex-col items-end gap-1"><span className="whitespace-nowrap text-[17px] font-amount text-[#0F172A]">{formatGhs(payment.amountPesewas)}</span>{planStatusLabel(payment.status) && <PosStatusTag compact large tone={PLAN_STATUS_TONES[payment.status] ?? "neutral"}>{planStatusLabel(payment.status)}</PosStatusTag>}</div>
        </div>)}</div>}</LimitedList>}
    {paying && <PlanPayMethod dialog onBack={() => setPaying(false)} onNavigate={onNavigate} />}
  </SettingsPane>;
  const content = <>
    <PosCard readOnly className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3"><CardTitle as="h2">Shop plan</CardTitle><PosStatusTag tone={status.tone}>{status.label}</PosStatusTag></div>
      <p className="flex items-baseline gap-2"><span className="text-4xl font-amount-big">{formatGhs(PLAN_CONFIG.amountPesewas)}</span><span className="text-[17px] font-body">a month</span></p>
      {/* Late or ended, and Due today, keep their existing wording (rule on 64). */}
      {status.rows
        ? <KeyValueRows name="plan-status">{status.rows.map((row) => <EventDetail key={row.name} label={row.label} name={row.name}>{row.value}</EventDetail>)}</KeyValueRows>
        : <p className="text-[17px] font-body text-slate-800">{status.line}</p>}
      {status.kind !== "ended" && <p className="text-helper font-body text-[#475569]">Your sales and records stay safe if a payment is late.</p>}
      <PosPrimaryButton type="button" onClick={() => onNavigate("PlanPayMethod")} className="mt-1 h-14 min-h-0">Pay now</PosPrimaryButton>
    </PosCard>
    <SectionHeading>Payments</SectionHeading>
    <PosCard readOnly className="p-0">
      {payments.length === 0
        ? <p className="p-4">No payments yet.</p>
        : <LimitedList rows={payments} rowSelector="[data-row=payment]">{(shownRows) => <div className="row-stripes divide-y divide-edge-soft [--stripe-reach:0px] last:[&>:last-child]:rounded-b-[15px]">{shownRows.map((payment) => <div key={payment.id} data-row="payment" className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-baseline justify-between gap-3"><p className="min-w-0 font-name">{planMethodLabel(payment.method)}</p><span className="shrink-0 whitespace-nowrap font-amount">{formatGhs(payment.amountPesewas)}</span></div>
            {/* A long status goes to a line of its own, never over the date. */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><p className="text-helper text-slate-700">{formatDate(payment.createdAt)}</p>{planStatusLabel(payment.status) && <span className="ml-auto flex shrink-0"><PosStatusTag compact tone={PLAN_STATUS_TONES[payment.status] ?? "neutral"}>{planStatusLabel(payment.status)}</PosStatusTag></span>}</div>
          </div>)}</div>}</LimitedList>}
    </PosCard>
  </>;
  return <PosPage className="flex flex-col gap-3">
    <ScreenHeader title="My plan" onBack={onBack} />
    {content}
  </PosPage>;
}

// A way to pay for the plan: the tile of 61 (the secondary look, no dark frame), sweep_30b points 6 and 43.
function MethodTile({ icon: Icon, title, detail, disabled = false, onClick, children }) {
  return <button type="button" disabled={disabled} onClick={onClick} className={`flex min-h-[92px] items-center gap-3 rounded-[20px] border-[3px] border-transparent p-3 text-left ${SECONDARY_TINT} ${DISABLED_ROW}`}><Icon size={30} className="shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 flex-1"><b className="block text-xl font-button">{title}</b><span className="text-[17px] font-body">{detail}</span>{children && <span className="mt-1 flex flex-wrap gap-1">{children}</span>}</span></button>;
}

// 65: helper and tag text from the wiring file (K15). Last used shows only on the
// method stored by the last plan payment; the fee comes from configuration.
// dialog (wide Settings, D13c): the same content as a WideDialog over the My plan pane; Close, Escape and the
// scrim close it and focus goes back to Pay now. A method opens its screen (66, 67, 68) as on the phone.
export function PlanPayMethod({ onBack, onNavigate, dialog = false }) {
  const [lastUsed, setLastUsed] = useState("");
  useEffect(() => { getPlanLastUsedMethod().then(setLastUsed).catch((error) => console.error("Could not load the last plan payment method.", error)); }, []);
  const body = <><p className="text-[22px] font-amount">{formatGhs(PLAN_CONFIG.amountPesewas)} for 1 month</p><SectionHeading>How do you want to pay?</SectionHeading>
    <MethodTile icon={Banknote} title="Cash" detail="Give cash to a StoreKeeper agent." onClick={() => onNavigate("PlanPayCash")}>{lastUsed === "cash" && <PosStatusTag compact>Last used</PosStatusTag>}<PosStatusTag compact>Free</PosStatusTag></MethodTile>
    <MethodTile icon={Smartphone} title="Mobile money" detail="Send to our number. Enter the message code." onClick={() => onNavigate("PlanPayMoMo")}>{lastUsed === "momo_direct" && <PosStatusTag compact>Last used</PosStatusTag>}<PosStatusTag compact>Free</PosStatusTag></MethodTile>
    <MethodTile icon={Smartphone} title="Phone request" detail={PHONE_REQUEST_ENABLED ? "Approve on your phone. Confirmed by itself." : "Not available yet"} disabled={!PHONE_REQUEST_ENABLED} onClick={() => onNavigate("PlanPayPhone")}>{PHONE_REQUEST_ENABLED && lastUsed === "momo_paystack" && <PosStatusTag compact>Last used</PosStatusTag>}{/* No Fee tag (20 Nov 2026): as on 68, the plan fee is not shown until the owner decides who bears it. */}</MethodTile>
  </>;
  if (dialog) return <WideDialog labelledBy="plan-pay-title" onClose={onBack}>
    <div className="flex flex-col gap-3">
      <SheetHeader title="Pay for my plan" titleId="plan-pay-title" onClose={onBack} closeLabel={t("collect.close")} />
      {body}
    </div>
  </WideDialog>;
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title="Pay for my plan" onBack={onBack} />{body}</PosPage>;
}

// One save at a time for plan payment buttons (66, 67, 68). The guard is released
// only when the save fails; on success the screen is replaced by the result.
function useSavePlanPayment(onNavigate) {
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  const savingRef = useRef(false);
  async function save(details) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const payment = await appendPlanPayment(details);
      onNavigate("PlanPaymentResult", { state: "waiting", payment });
    } catch (saveError) {
      console.error("Could not save the plan payment.", saveError);
      savingRef.current = false;
      setSaving(false);
      setError("Could not save the payment. Please try again.");
    }
  }
  const errorMessage = error ? <p role="alert" className="text-[17px] font-name text-status-red-900">{error}</p> : null;
  return { saving, save, errorMessage };
}

export function PlanPayCash({ onBack, onNavigate }) {
  const [reference] = useState(() => `plan-${createPlanCashCode()}`);
  const { saving, save, errorMessage } = useSavePlanPayment(onNavigate);
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title="Pay cash" onBack={onBack} /><p className="text-xl font-amount">Give {formatGhs(PLAN_CONFIG.amountPesewas)} to a StoreKeeper agent.</p><PosCard readOnly><CardTitle as="h2">Show this code to the agent</CardTitle><p className="text-4xl font-amount-big">{reference.slice(-6).replace(/(.{3})/, "$1 ")}</p></PosCard><p className="font-body">The agent enters the code. Your plan starts when they confirm.</p>{errorMessage}<PosActionBar><PosPrimaryButton type="button" disabled={saving} onClick={() => void save({ method: "cash", reference })}>I gave the cash</PosPrimaryButton></PosActionBar></PosPage>;
}

export function PlanPayMoMo({ onBack, onNavigate }) {
  const [config, setConfig] = useState({ receivingNumber: "" });
  const [code, setCode] = useState("");
  const { saving, save, errorMessage } = useSavePlanPayment(onNavigate);
  useEffect(() => { getPlanPaymentConfiguration().then(setConfig).catch((error) => console.error("Could not load plan payment configuration.", error)); }, []);
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title="Send to StoreKeeper" onBack={onBack} /><p className="text-lg font-amount">Send {formatGhs(PLAN_CONFIG.amountPesewas)} by MoMo to</p><PosCard readOnly><p className="text-3xl font-amount-big">{formatPhoneForDisplay(config.receivingNumber) || "Receiving number not configured"}</p><p className="text-lg font-name">{PLAN_CONFIG.receivingName}</p></PosCard><p className="font-name">Reference: write your shop phone</p><input data-field-exempt="readOnly" value="" readOnly className="h-14 rounded-xl border border-slate-500 px-3 text-xl font-input" /><label className="font-name">Code from the MoMo message<TextInput fieldType="freeText" hint="code" value={code} onChange={(event) => setCode(event.target.value)} className="mt-1 h-14 w-full rounded-xl border border-slate-500 px-3 text-xl" /></label>{errorMessage}<PosActionBar reason={<p className="text-helper font-body text-[#475569]">We check it and confirm your plan.</p>}><PosPrimaryButton type="button" disabled={!code.trim() || saving} onClick={() => void save({ method: "momo_direct", reference: code })}>I sent it</PosPrimaryButton></PosActionBar></PosPage>;
}

// What Send request on 68 saves as the plan payment, and what its You pay row shows: the plan price (the
// same amount appendPlanPayment saves by default, so stored data is unchanged).
const PHONE_PLAN_AMOUNT = PLAN_CONFIG.amountPesewas;

export function PlanPayPhone({ onBack, onNavigate }) {
  const [network, setNetwork] = useState("MTN");
  const [number, setNumber] = useState("");
  const { saving, save, errorMessage } = useSavePlanPayment(onNavigate);
  useEffect(() => { getPreference("momoReceivingNumber", "").then(setNumber).catch((error) => console.error("Could not load MoMo number.", error)); }, []);
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title="Phone request" onBack={onBack} /><p className="text-2xl font-amount">{formatGhs(PLAN_CONFIG.amountPesewas)}</p>{/* Wiring 68 "Fee and You pay" (20 Nov 2026, until the owner decides who bears the fee): one row, You pay,
  equal to the plan price that Send request saves as the plan payment (PHONE_PLAN_AMOUNT below); no Fee row. */}<KeyValueRows name="plan-pay"><EventDetail amount label={t("kv.youPay")} name="you-pay">{formatGhs(PHONE_PLAN_AMOUNT)}</EventDetail></KeyValueRows><fieldset><legend className="font-name">Your network</legend><div className="grid grid-cols-3 gap-2">{NETWORKS.map((item) => <ChoiceChip key={item} aria-label={`Network ${item}`} selected={network === item} onClick={() => setNetwork(item)} className="min-h-14 px-1 text-[17px]">{item}</ChoiceChip>)}</div></fieldset><label className="font-name">Your MoMo number<PhoneInput value={number} onChange={(event) => setNumber(event.target.value)} className="mt-1 h-14 w-full rounded-xl border border-slate-500 px-3 text-xl" /></label>{errorMessage}<PosActionBar reason={<p className="text-helper font-body text-[#475569]">Each month you get a new request. It does not renew by itself.</p>}><PosPrimaryButton type="button" disabled={!PHONE_REQUEST_ENABLED || !number.trim() || saving} onClick={() => void save({ method: "momo_paystack", amountPesewas: PHONE_PLAN_AMOUNT })}>Send request</PosPrimaryButton></PosActionBar></PosPage>;
}

export function PlanPaymentResult({ params = {}, onNavigate }) {
  const waiting = params.state === "waiting";
  return <PosPage className="flex flex-col gap-3"><ScreenHeader title={waiting ? planStatusLabel("waiting") : "Plan paid"} /><PosCard readOnly>{waiting ? <><CardTitle as="h2">We have your payment details</CardTitle><p>Waiting for confirmation. Your plan starts when we confirm. You can keep selling.</p></> : <><p className="text-2xl font-amount text-status-green-900">✓ {formatGhs(params.payment?.amountPesewas ?? PLAN_CONFIG.amountPesewas)} received</p>{planPaymentRows(params.payment).length > 0 && <KeyValueRows name="plan-paid">{planPaymentRows(params.payment).map((row) => <EventDetail key={row.name} label={row.label} name={row.name}>{row.value}</EventDetail>)}</KeyValueRows>}</>}</PosCard><PosActionBar><PosPrimaryButton type="button" onClick={() => onNavigate("MyPlan")}> <Check size={24} aria-hidden="true" />Done</PosPrimaryButton></PosActionBar></PosPage>;
}
