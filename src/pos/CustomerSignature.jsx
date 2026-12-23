import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { signCreditEvent } from "../db/signatures.js";
import { getCreditEventAmountPesewas, getCreditReason } from "../lib/creditReason.js";
import { displayName } from "../lib/displayName.js";
import { formatDate } from "../lib/formatDate.js";
import { formatGhs } from "../lib/money.js";
import { isValidDateString } from "../utils/installments.js";
import { useBackBlock } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { LeaveButton, PosActionBar, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import SignatureBox from "./SignatureBox.jsx";
import { SOFT_TILE } from "./softTile.js";

// Wiring 72 "Customer signs" (rules_global.customer_proof, 16 Nov 2026). The credit is ALREADY saved
// when this opens; nothing here can block or undo it. Done saves the signature on that credit event,
// Skip for now leaves it Not signed; both (and Back, and the phone back) continue through SIGNED
// (PosApp finishSignature). The phone is in the customer's hand: text 18px or more, buttons 52px or more.
function takenDate(event) {
  if (event?.type === "manual_debt" && isValidDateString(event.takenOn ?? "")) return formatDate(event.takenOn);
  return formatDate(event?.createdAt);
}

function payByDate(event, debt) {
  const due = event?.dueDate || (debt && !debt.isInstallmentPlan ? debt.dueDate : "");
  return due ? formatDate(due) : "";
}

function SignDetail({ label, value }) {
  return (
    <div data-sign-detail="" className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3">
      <dt className="whitespace-nowrap font-body text-slate-700">{label}</dt>
      <dd className="min-w-0 text-right font-name [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

export default function CustomerSignature({ params = {}, onFinish, shopName }) {
  const data = useLiveQuery(async () => {
    const event = params.transactionId ? await db.transactions.get(params.transactionId) : null;
    const debt = event?.debtId ? await db.debts.get(event.debtId) : null;
    return { event: event ?? null, debt: debt ?? null };
  }, [params.transactionId], undefined);
  const [strokes, setStrokes] = useState([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  useBackBlock(saving);
  const hasInk = strokes.some((stroke) => stroke.length > 0);
  const event = data?.event;
  const reason = event ? getCreditReason(event) : "";
  const payBy = payByDate(event, data?.debt);

  async function done() {
    if (!hasInk || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      await signCreditEvent({ transactionId: params.transactionId, strokes });
      onFinish();
    } catch (signError) {
      console.error("Could not save the signature.", signError);
      setError(/already signed/.test(signError?.message ?? "") ? t("signature.alreadySigned") : t("signature.saveFailed"));
      savingRef.current = false;
      setSaving(false);
    }
  }

  function skip() {
    if (savingRef.current) return;
    onFinish();
  }

  return (
    <PosPage className="flex flex-col gap-3 text-lg">
      <ScreenHeader title={t("signature.title")} onBack={skip} backProps={{ disabled: saving }} />
      {data === undefined ? (
        <p role="status" className="text-lg">{t("app.loadingScreen")}</p>
      ) : event ? (
        // rules_global.soft_tiles (23 Nov 2026): read-only, so the soft tile (no pink): grey label,
        // neutral dark amount, #E2E8F0 line above the rows.
        <section data-sign-card="" className={`min-w-0 ${SOFT_TILE} px-4 py-3`}>
          <p className="break-words text-[19px] font-name text-slate-600">{t("signature.owes", { name: displayName(event.customer_name ?? event.customerName ?? ""), shop: shopName })}</p>
          <p data-sign-amount="" className="text-[40px] font-amount-big leading-tight tabular-nums text-[#0F172A]">{formatGhs(getCreditEventAmountPesewas(event))}</p>
          {/* Wiring 72 rules.1 (16 Nov 2026): three label-value rows under a thin line. The label is grey,
              regular weight, on the left; the value is bold and right-aligned, and wraps inside its own
              column (even one long word), so it never pushes the label. */}
          <dl data-sign-details="" className="mt-2 flex flex-col gap-1.5 border-t border-edge pt-2 text-lg">
            <SignDetail label={t("signature.for")} value={reason || t("creditRow.noReason")} />
            <SignDetail label={t("signature.taken")} value={takenDate(event)} />
            {payBy && <SignDetail label={t("signature.payBy")} value={payBy} />}
          </dl>
        </section>
      ) : (
        <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-lg font-name text-status-red-950">{t("signature.notFound")}</p>
      )}
      <SignatureBox strokes={strokes} onChange={setStrokes} disabled={saving || !event} />
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-lg font-name text-status-red-950">{error}</p>}
      {/* Wiring 72 rules.8 (owner's choice, 16 Nov 2026): Done, then Clear, both full width, 60px.
          Done: disabled until there is ink. Wide: all three in the action bar, Done at the right. */}
      <PosActionBar secondary={(
        <>
          <PosSecondaryButton type="button" onClick={() => { setStrokes([]); setError(""); }} disabled={saving} data-clear-72="" className="h-[60px] w-full">
            {t("signature.clear")}
          </PosSecondaryButton>
          {/* Skip for now: grey outline (rules_global.button_system.leave), full width, 52px, below Clear. */}
          <LeaveButton onClick={skip} disabled={saving}>
            {t("signature.skip")}
          </LeaveButton>
        </>
      )}>
        <button type="button" data-look="main" onClick={() => void done()} disabled={!hasInk || saving || !event} className="h-[60px] w-full rounded-2xl border-[3px] border-transparent bg-primary px-2 text-xl font-button text-on-primary disabled:cursor-not-allowed disabled:bg-[#E2E8F0] disabled:text-[#64748B]">
          {saving ? t("signature.saving") : t("signature.done")}
        </button>
      </PosActionBar>
    </PosPage>
  );
}
