import { formatGhs } from "../lib/money.js";
import { CREDIT_ROW_TYPES, correctionReason, paidPartLines, rowReason, rowTime } from "./historyRows.js";
import { posText as t } from "./i18n.js";
import { EventDetail, KeyValueRows } from "./KeyValueRows.jsx";
import SignedTag from "./SignedTag.jsx";
import { SOFT_TILE, SOFT_TILE_DIVIDERS, SOFT_TILE_FILL } from "./softTile.js";

export { EventDetail, KeyValueRows };

// Wiring "What happened cards" (final, 16 Nov 2026) on 29, 43 and 73: one card per event. A title row
// (title left, amount right, never wrapped), then label-value rows like the card on 72: the label grey
// and regular on the left (never wraps), the value bold on the right, wrapping inside its own column;
// a thin line between rows. Balance corrected is a dashed card with the title alone on its first line.
//   Paid: Time, Paid with.
//   Took on credit (73) / Added to debt (29, 43): Time, Reason, Signature.
//   Balance corrected: Was, New balance, Time, Reason.

// 16b b: on the grey page the card has the soft tile's 1px #E2E8F0 hairline; on a white card (the wide
// detail pane, onWhite) and as the dashed corrected card it keeps only the fill.
function Card({ kind, dashed = false, onWhite = false, rowProps, children }) {
  const look = dashed ? `${SOFT_TILE_FILL} border-2 border-dashed border-edge-strong` : onWhite ? SOFT_TILE_FILL : SOFT_TILE;
  return (
    <li
      data-record-row={kind}
      {...rowProps}
      className={`flex min-w-0 flex-col gap-1.5 ${look} px-3.5 py-2.5`}
    >
      {children}
    </li>
  );
}

function TitleRow({ title, amount, amountClass }) {
  return (
    <div data-event-title-row="" className="flex min-w-0 items-baseline justify-between gap-2">
      <strong data-event-title="" className="min-w-0 break-words text-[20px] font-name leading-tight">{title}</strong>
      <strong data-event-amount="" className={`shrink-0 whitespace-nowrap text-[22px] font-amount leading-tight ${amountClass}`}>{amount}</strong>
    </div>
  );
}

function Details({ children }) {
  return <KeyValueRows data-event-details="" className={SOFT_TILE_DIVIDERS}>{children}</KeyValueRows>;
}

// `signatureAction`: 29/43 "Get signature" (wiring "Signature row and Get signature", 17 Nov 2026): on its
// own line below the last row of the card, never beside the tag; the Signature row shows only the
// status tag, which is never tappable. None on 73.
// `invoiceAction`: 29/43 "Invoice" of a credit sale (rules_global.invoice), last on the card. None on 73, which
// the customer looks at.
// The Paid amount has no "+" on any screen (decision (4), 16 Nov 2026: the title says Paid).
export default function EventRows({ event, creditTitle, signatureAction = null, invoiceAction = null, onWhite = false }) {
  if (event.type === "payment") {
    return (
      <Card kind="paid" onWhite={onWhite}>
        <TitleRow title={t("collect.paid")} amount={formatGhs(event.amountPesewas)} amountClass="text-[#0F172A]" />
        <Details>
          <EventDetail label={t("event.time")} name="time" valueProps={{ "data-when": "" }}>{rowTime(event)}</EventDetail>
          {/* rules_global.customer_proof.paid_order: Cash first, then MoMo (paidParts). */}
          <EventDetail amount label={t("event.paidWith")} name="paid-with">{paidPartLines(event).map((line) => <span key={line} data-paid-line="" className="block whitespace-nowrap">{line}</span>)}</EventDetail>
        </Details>
      </Card>
    );
  }
  if (event.type === "adjustment") {
    const reason = correctionReason(event);
    return (
      <Card kind="corrected" dashed rowProps={{ "data-correction-row": "" }}>
        <strong data-correction-title="" className="block whitespace-nowrap text-[20px] font-name leading-tight">{t("record.corrected")}</strong>
        <Details>
          <EventDetail amount label={t("event.was")} name="was" valueProps={{ "data-correction-was": "" }}>{formatGhs(event.previousBalancePesewas ?? 0)}</EventDetail>
          <EventDetail amount label={t("event.newBalance")} name="new-balance" valueProps={{ "data-correction-new": "" }}>{formatGhs(event.newBalancePesewas ?? 0)}</EventDetail>
          <EventDetail label={t("event.time")} name="time" valueProps={{ "data-when": "" }}>{rowTime(event)}</EventDetail>
          <EventDetail label={t("event.reason")} name="reason" valueProps={{ "data-correction-reason": "" }}>{reason || t("creditRow.noReason")}</EventDetail>
        </Details>
      </Card>
    );
  }
  if (CREDIT_ROW_TYPES.has(event.type)) {
    return (
      <Card kind="credit" onWhite={onWhite} rowProps={{ "data-credit-row": "" }}>
        <TitleRow title={creditTitle} amount={formatGhs(event.amountPesewas)} amountClass="text-[#0F172A]" />
        <Details>
          <EventDetail label={t("event.time")} name="time" valueProps={{ "data-when": "" }}>{rowTime(event)}</EventDetail>
          <EventDetail label={t("event.reason")} name="reason" valueProps={{ "data-reason": "" }}>{rowReason(event)}</EventDetail>
          {/* rules_global.customer_proof.threshold_scope (17 Nov 2026): the Signature row only when the event
              is signed or its own amount was at or above the threshold when it was saved (signatureRequired, data
              model 1D); a small unsigned credit has Time and Reason only, and no Get signature. */}
          {(event.signed || event.signatureRequired) && (
            <EventDetail label={t("event.signature")} name="signature">
              <SignedTag signed={event.signed} />
            </EventDetail>
          )}
        </Details>
        {signatureAction && <div data-signature-action="" className="pt-1">{signatureAction}</div>}
        {invoiceAction}
      </Card>
    );
  }
  return null;
}
