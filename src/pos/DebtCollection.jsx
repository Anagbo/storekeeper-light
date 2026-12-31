import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Banknote, Check, Phone, Plus, ReceiptText, Smartphone, Undo2, UserRoundPen } from "lucide-react";
import { db } from "../db/db.js";
import { COLLECTION_UNDO_WINDOW_MS, undoDebtCollection } from "../db/debts.js";
import { correctDebtBalance } from "../db/debtLedger.js";
import { lastReminderValue } from "./reminderLabel.js";
import { useReminderCheck } from "./ReminderCheck.jsx";
import { latestReminderAt, loadReminderEvents } from "../db/reminders.js";
import { formatDate } from "../lib/formatDate.js";
import { debtPersonName } from "../lib/debtName.js";
import { formatGhs, toPesewas } from "../lib/money.js";
import { maskGhanaCard } from "../utils/formatters.js";
import { loadCustomerHistory } from "../utils/loadCustomerDebtHistory.js";
import { getOutstandingDebtPesewas } from "../lib/money.js";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { buildWhatsAppReminderText } from "../utils/whatsapp.js";
import { CopyReceiptButton, ReceiptFailedLine, ReceiptOfflineLine, ReceiptPair, SendReceiptButton, useReceiptActions } from "./ReceiptActions.jsx";
import { buildLatestPaymentReceipt, getCollectionReceiptText, paymentReceiptFields } from "./paymentReceipts.js";
import { isReceiptTemplatesEnabled } from "./receiptTemplates.js";
import AmountKeypad from "./AmountKeypad.jsx";
import { pressAmountKey } from "./amountKeypad.js";
import { getDebtDueLabel, getDebtDueLine } from "./money.js";
import { getInstallmentsLeft, getPlanPeriodFigures, getPlanProgress } from "../utils/installments.js";
import { getCustomerLedgerRecords, getPlanPaidPesewas } from "../utils/debtLedgerMath.js";
import { NoteInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { useLayoutContext } from "./layout.js";
import { getDebtEntryReason, getOpenDebtEntryReason } from "../lib/creditReason.js";
import { AddButton, ChoiceChip, OptionCard, PaymentTile, PosActionBar, PosBackButton, PosBottomRow, BOTTOM_ROW_PAGE, PosPage, PosPrimaryButton, PosResultBar, RESULT_BAR_PAGE, PosSecondaryButton, PosStatusTag, SplitIcons, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading, SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import CustomerContactEditor from "./CustomerContactEditor.jsx";
import WideDialog, { DialogButtons, useWideDialogs } from "./WideDialog.jsx";
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import { useSaveAttempt } from "./useSaveAttempt.js";
import { isSaveOutcomeUnknown } from "../lib/saveAttempt.js";
import SplitPayment from "./SplitPayment.jsx";
import { getInitialPaymentParts, isZeroAmount, splitSeedMethod, splitSeedPart } from "./paymentAmount.js";
import { confirmDirectMomoParts, splitPartRows, isUnconfirmedDirectMomo } from "./splitTender.js";
import { getMomoDisplayLabel } from "./momoMapping.js";
import { secondsUntil } from "../lib/countdown.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { displayName } from "../lib/displayName.js";
import { DueTag } from "./PartyCard.jsx";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { useCan } from "../sync/role.js";
import MoneyField from "./MoneyField.jsx";
import { formatHistoryRowTimestamp, groupCollectionHistory, SALE_ROW_TYPES } from "./historyRows.js";
import { fittedAmountSize, SECONDARY_DISABLED, SECONDARY_TINT, SHEET_EDGE, SOFT_TILE, SOFT_TILE_DIVIDERS, SOFT_TILE_FILL } from "./softTile.js";

// rules_global.visual_system (run 3): the action buttons keep their 2px frame, transparent, so every button keeps
// its size. Collect is the one filled dark-green button (no outline); Reminder and Call are the tint; a disabled
// action is the disabled grey. HAIRLINE is the 1px #E2E8F0 card edge.
const ACTION_PRIMARY = `border-transparent bg-primary text-on-primary ${SECONDARY_DISABLED}`;
const ACTION_SECONDARY = `border-transparent ${SECONDARY_TINT} ${SECONDARY_DISABLED}`;
const HAIRLINE = "border border-edge";
import EventRows, { EventDetail, KeyValueRows } from "./EventRows.jsx";
import InvoiceButton from "./invoice/InvoiceButton.jsx";
import PdfReceiptButton from "./invoice/PdfReceiptButton.jsx";
import { askSellerFirst } from "../sync/sellingAs.js";

const PAYMENT_METHODS = [
  { value: "cash", label: "collect.cash", icon: Banknote },
  { value: "momo", label: "collect.momo", icon: Smartphone }
];

// One cell of the 29/43 action row: icon above the label, 64px tall, equal columns, never wrapped.
// D3 detail pane: the same flex column as the phone page, without the page padding (the Owed page has it).
// Its focus ring is the shared wide rule in styles.css.
function EmbeddedPane({ children }) {
  return <div data-debtor-pane="" className={`flex min-w-0 flex-col gap-3`}>{children}</div>;
}

// Collect, Reminder and Call as cells of the WIDE PERSON GRID (icon beside the label, one column wide). Elsewhere (the
// phone, and the pane too narrow for two columns) they are the phone's row, icon above the label.
const GRID_ACTION_BUTTON = "flex min-h-16 min-w-0 flex-row items-center justify-center gap-2 rounded-2xl border-2 px-1.5 py-2 text-[17px] font-button leading-tight [&>svg]:shrink-0";
const ACTION_BUTTON ="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl border-2 px-1 py-2 text-[17px] font-button leading-tight whitespace-nowrap sm:h-[72px] sm:text-[17px]";
const ACTION_COLUMNS = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" };

function WhatsAppIcon({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z" className="fill-whatsapp" />
      <path d="M8.5 7.2c.3-.5.8-.5 1.1-.3l1 2c.1.3 0 .6-.2.8l-.6.7c.7 1.3 1.7 2.3 3 3l.8-.6c.2-.2.5-.2.8-.1l1.9 1c.3.2.4.6.2 1-.4 1-1.4 1.6-2.4 1.4-3.2-.7-6-3.4-6.8-6.5-.1-.6.1-1.1.3-1.6z" fill="#fff" />
    </svg>
  );
}

// A payment row that cannot make a receipt (a broken amount or time) never stops the screen: no receipt.
function latestPaymentReceiptOrNull(details) {
  try {
    return buildLatestPaymentReceipt(details);
  } catch (error) {
    console.error("Could not build the receipt for the latest payment.", error);
    return null;
  }
}

// The debt being collected is found by its id; its person by the debt's customerId (data model 1C:
// never by name). The name shown is the person's current one; an older debt's copy, then the
// customerName passed in, only when the person is missing.
function useCollectionDebt(debtId, customerName) {
  return useLiveQuery(async () => {
    const debt = debtId ? await db.debts.get(debtId) : null;
    if (!debt) return null;

    const customer = debt.customerId ? await db.customers.get(debt.customerId) : null;
    const name = debtPersonName(debt, customer) || (customerName ?? "");
    return {
      ...debt,
      customerName: name,
      phone: customer?.phone || debt.phone || debt.customer_phone || "",
      amountPesewas: debt.amountPesewas
    };
  }, [debtId, customerName], undefined);
}

// disabled (wiring 26 "Amount above the balance", 21 Nov 2026): while the amount is higher than the
// balance, Cash, MoMo and Split payment are all disabled (faded, not tappable) and the taps are ignored.
// Wiring 25 "Zero amount" (22 Nov 2026): while the typed amount is 0.00, MoMo and Split payment are disabled
// too (Cash may stay selected). One shared check for the sheet and the Pay part editor; 27 never reaches
// the picker with 0, and the sale on 26 has its own rules. The check is isZeroAmount in paymentAmount.js.

// rules_global.one_path_select_first_collect 1 (ITEM 33, 14 Dec 2026): Cash, MoMo and Split payment only SELECT
// (the shared PaymentTile as on 55; Split keeps the dashed add look and adds the mint fill and the tick when
// selected); nothing navigates and nothing is saved on the tap. The main button continues (collectButtonLabel).
// cards (rules_global.owed_redesign, the Collect sheet 25 only): the question is a 20px heading and each choice
// is a full-width option card (OptionCard); the same choices, order, disabled rules, reasons and handlers.
function PaymentMethodPicker({ value, onChange, splitDisabled = false, disabled = false, zeroAmount = false, reasonId, cards = false }) {
  const splitOff = disabled || zeroAmount || splitDisabled;
  const splitSelected = value === "split";
  if (cards) {
    return (
      <fieldset data-collect-choices="">
        <legend className="mb-2 w-full"><CardTitle as="h3" className="text-[20px]!">{t("collect.howPaying")}</CardTitle></legend>
        <div className="flex flex-col gap-2">
          {PAYMENT_METHODS.map(({ value: method, label, icon: Icon }) => {
            const off = disabled || (zeroAmount && method === "momo");
            return (
              <OptionCard
                key={method}
                data-payment-tile=""
                media={<Icon size={24} className="shrink-0" aria-hidden="true" />}
                label={t(label)}
                selected={value === method}
                disabled={off}
                aria-describedby={off && reasonId ? reasonId : undefined}
                onClick={() => { if (!off) onChange(method); }}
              />
            );
          })}
          {/* split_icons: the joined Cash + MoMo icons before the label, never a separate "+". */}
          <OptionCard
            data-split-tile=""
            media={<SplitIcons size={20} />}
            label={t("collect.splitPayment")}
            aria-label={t("collect.splitPayment")}
            selected={splitSelected}
            disabled={splitOff}
            aria-describedby={splitOff && reasonId ? reasonId : undefined}
            onClick={() => { if (!splitOff) onChange("split"); }}
          />
        </div>
      </fieldset>
    );
  }
  return (
    <fieldset>
      <legend className="mb-2 text-lg font-name">{t("collect.howPaying")}</legend>
      <div className="grid grid-cols-3 gap-2">
        {PAYMENT_METHODS.map(({ value: method, label, icon }) => {
          const off = disabled || (zeroAmount && method === "momo");
          return (
          <PaymentTile
            key={method}
            icon={icon}
            iconSize={20}
            label={t(label)}
            selected={value === method}
            disabled={off}
            aria-describedby={off && reasonId ? reasonId : undefined}
            onClick={() => { if (!off) onChange(method); }}
            className="min-h-14 px-1 text-[17px]! sm:min-h-16 sm:px-2"
          />
          );
        })}
        {/* open_text_sweep (17 Nov 2026): "+ Split payment" adds a second way to pay, so it is the add look. */}
        {/* split_icons (20 Nov 2026): the tile keeps the joined Cash + MoMo icons (the plus signs between them),
            with no separate "+" before the label; Owe cannot be part of a collection split. */}
        <AddButton plus={false} pressed={splitSelected} disabled={splitOff} aria-describedby={splitOff && reasonId ? reasonId : undefined} onClick={() => { if (!splitOff) onChange("split"); }} aria-label={t("collect.splitPayment")} data-split-tile="" className={`relative min-h-14 flex-col gap-0.5! overflow-hidden px-1! text-[17px]! sm:min-h-16 sm:gap-1! sm:px-2! ${splitSelected ? "bg-light!" : ""}`}>
          <SplitIcons size={16} />
          <span className="w-full min-w-0 text-center leading-tight [overflow-wrap:anywhere]">{t("collect.splitPayment")}</span>
        </AddButton>
      </div>
    </fieldset>
  );
}

const COLLECT_CHOICES = ["cash", "momo", "split"];

// one_path_select_first_collect 3: the choice is kept in the route params (paymentChoice), so Back from the
// MoMo screens or from 27 shows it again; Cash by default. methodBeforeSplit is the single method selected
// before Split (null when the screen opens already on Split, after Back from 27), as on 55.
function useCollectChoice(params = {}, onUpdateParams) {
  const [choice, setChoice] = useState(() => (COLLECT_CHOICES.includes(params.paymentChoice) ? params.paymentChoice : "cash"));
  const methodBeforeSplit = useRef(choice === "split" ? null : choice);
  function choose(value) {
    if (!COLLECT_CHOICES.includes(value)) return;
    if (value !== "split") methodBeforeSplit.current = value;
    setChoice(value);
    onUpdateParams?.({ paymentChoice: value });
  }
  return { choice, choose, methodBeforeSplit };
}

// one_path_select_first_collect 4: the parts 27 opens with. Parts the person built (kept after Back from 27)
// come back while the amount is unchanged; otherwise the single method selected before Split holds the whole
// amount (MoMo as Customer sends, not confirmed yet), as 55 and 19 do. That prefill is marked splitSeeded:
// a suggestion, never kept across a change of the selected method (ITEM 32). split_never_empty (ITEM 39): with
// no method selected (Back from 27) the method of the previous open is used, else Cash; 27 never opens empty.
function collectSplitStart(kept, totalPesewas, methodBefore) {
  if (kept && !kept.seeded && kept.totalPesewas === totalPesewas && kept.splitParts?.length) return { splitParts: kept.splitParts };
  if (totalPesewas <= 0) return { splitParts: [] };
  const method = splitSeedMethod(methodBefore, kept?.seedMethod);
  return { splitParts: [splitSeedPart(method, totalPesewas)], splitSeeded: true, splitSeedMethod: method };
}

// one_path_select_first_collect 2: “Received” (check icon) with Cash, “Next” with MoMo or Split payment.
function CollectButtonLabel({ choice, busy }) {
  if (choice !== "cash") return t("credit.next");
  return <><Check size={28} aria-hidden="true" /> {busy ? t("collect.saving") : t("collect.received")}</>;
}

function CollectionError({ children, id }) {
  return children ? <p id={id} role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{children}</p> : null;
}

function SheetAmount({ amountPesewas }) {
  return (
    <div className={`amount-fit-container amount-fit-row flex min-h-16 items-center justify-end gap-2 rounded-2xl ${HAIRLINE} bg-white px-4`}>
      <span data-sheet-amount="" className="amount-fit text-right font-amount-big">{formatGhs(amountPesewas)}</span>
    </div>
  );
}

function CollectionSheet({ debt, params = {}, onClose, onNavigate, onUpdateParams, onRecordCollection }) {
  // draft_survives_trip_away: Due now / Pay all is also kept in the route params, so 26, 61 or 43 and
  // Back show the same choice. Close (Home) drops it.
  const [mode, setMode] = useState(params.collectMode === "all" ? "all" : "due");
  const wideDialog = useWideDialogs();
  const { choice, choose, methodBeforeSplit } = useCollectChoice(params, onUpdateParams);
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  const saveAttempt = useSaveAttempt();
  // Due now (owner's decision, 21 Nov 2026): what is still needed on the payment now due, the same figure as
  // "Still needed" on the plan card (getPlanPeriodFigures): GH₵20.00 weekly with GH₵10.00 paid is GH₵10.00.
  // Missed payments are never added together: it is always the one payment at nextDueDate, as before.
  const planPeriod = getPlanPeriodFigures(debt);
  const dueAmount = planPeriod
    ? Math.min(debt.amountPesewas, planPeriod.stillNeededPesewas)
    : debt.amountPesewas;
  const amountPesewas = mode === "all" ? debt.amountPesewas : dueAmount;
  // Wiring 25: same rule as on 26. Due now and Pay all are never above the balance today; the guard keeps
  // it that way if they ever are.
  const aboveBalance = amountPesewas > debt.amountPesewas;
  // Wiring 25: only for Due now, from money (never "Payment x of y"): the payments left once Due now is paid,
  // from the balance after it (the shared getInstallmentsLeft). With a full payment due this is
  // {left now - 1}; a partly paid payment cannot make it wrong.
  const paymentsLeftAfter = planPeriod && mode === "due"
    ? getInstallmentsLeft({ ...debt, amountPesewas: debt.amountPesewas - dueAmount })
    : 0;
  const dueNowLine = mode !== "due" || !planPeriod || planPeriod.paymentsLeft <= 0
    ? ""
    : paymentsLeftAfter <= 0
      ? t("collect.lastPayment")
      : paymentsLeftAfter === 1
        ? t("collect.leftAfterThisOne")
        : t("collect.leftAfterThis", { left: paymentsLeftAfter });

  // Received records Cash only: MoMo is recorded by the MoMo flow, a split by 27.
  async function receivePayment() {
    if (busy || amountPesewas <= 0 || aboveBalance || choice !== "cash") return;
    if (askSellerFirst(() => void receivePayment())) return;
    setBusy(true);
    setError("");
    try {
      const parts = [{ paymentMethod: "cash", amountPesewas }];
      await saveAttempt.run({ debtId: debt.id, parts }, (attemptId) => onRecordCollection(debt.id, parts, attemptId));
    } catch (recordError) {
      console.error("Could not record the debt collection.", recordError);
      setError(isSaveOutcomeUnknown(recordError) ? "" : t("collect.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  function openSplit() {
    // Wiring 27 (12 Nov 2026, as from 26): the parts kept after Back from 27 come back while the
    // amount (Due now / Pay all) is unchanged; a changed amount clears them.
    const kept = params.collectSplitDraft;
    const start = collectSplitStart(kept, amountPesewas, methodBeforeSplit.current);
    if (kept) onUpdateParams?.({ collectSplitDraft: undefined });
    onNavigate("SplitPayment", {
      debtId: debt.id,
      customerName: debt.customerName,
      amount: (amountPesewas / 100).toFixed(2),
      ...start
    });
  }

  // one_path_select_first_collect 2: the main button continues with the selected method.
  function continueCollect() {
    if (busy || amountPesewas <= 0 || aboveBalance) return;
    if (choice === "cash") void receivePayment();
    else if (choice === "momo") onNavigate("MoMoChoice", { debtId: debt.id, amountPesewas });
    else if (choice === "split") openSplit();
  }

  // wide_layout.page_types.dialog: on wide the same content in the shared WideDialog (no sheet handle);
  // Escape and a scrim click are Close, not while the payment is saving.
  const body = (
    <>
        <SheetHeader title={t("collect.from", { name: displayName(debt.customerName) })} titleId="collect-title" onClose={onClose} closeLabel={t("collect.close")} closeProps={{ disabled: busy }} />
        {/* owed_redesign, COLLECT SHEET: the owes line and the tag on ONE ROW; the tag drops under only when it does not fit. */}
        <div data-collect-owes-row="" className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <p data-collect-owes="" className="whitespace-nowrap text-[17px] font-body">{t("collect.owes")} <strong className="font-amount text-[#0F172A]">{formatGhs(debt.amountPesewas)}</strong></p>
          {/* No due date: no tag at all (21 Dec 2026), and the owes line stands alone. */}
          {(debt.isInstallmentPlan ? debt.nextDueDate : debt.dueDate) && <span data-collect-due="" className="flex max-w-full whitespace-nowrap"><PosStatusTag tone={getDebtDueLabel(debt.isInstallmentPlan ? debt.nextDueDate : debt.dueDate).startsWith("Late ") ? "red" : "amber"}>
            {getDebtDueLabel(debt.isInstallmentPlan ? debt.nextDueDate : debt.dueDate)}
          </PosStatusTag></span>}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            ["due", "collect.dueNow"],
            ["all", "collect.payAll"]
          ].map(([value, label]) => (
            <ChoiceChip key={value} selected={mode === value} onClick={() => { setMode(value); onUpdateParams?.({ collectMode: value }); }} className="px-2 text-[17px]">
              {t(label)}
            </ChoiceChip>
          ))}
          <button type="button" disabled={busy} onClick={() => onNavigate("CollectPayPart", { debtId: debt.id })} className={`min-h-12 rounded-xl border-2 border-transparent ${SECONDARY_TINT} px-2 text-[17px] font-button ${SECONDARY_DISABLED}`}>
            {t("collect.payPart")}
          </button>
        </div>

        <div className="mt-3"><SheetAmount amountPesewas={amountPesewas} /></div>
        {dueNowLine && <p className="mt-2 text-helper font-body text-slate-700">{dueNowLine}</p>}
        {aboveBalance && <div className="mt-2"><CollectionError id="collect-why">{t("collect.amountTooHigh")}</CollectionError></div>}
        <div className="mt-4">
          <PaymentMethodPicker
            cards
            reasonId={!busy && (aboveBalance || amountPesewas <= 0) ? "collect-why" : undefined}
            value={choice}
            disabled={aboveBalance}
            zeroAmount={isZeroAmount(amountPesewas)}
            onChange={(method) => {
              if (aboveBalance || busy) return;
              if (method !== "cash" && isZeroAmount(amountPesewas)) return;
              choose(method);
            }}
            splitDisabled={busy || amountPesewas <= 0}
          />
        </div>
        <CollectionError>{error}</CollectionError>
        <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void receivePayment()} />
        <PosPrimaryButton type="button" onClick={continueCollect} disabled={busy || amountPesewas <= 0 || aboveBalance} aria-describedby={!busy && (aboveBalance || amountPesewas <= 0) ? "collect-why" : undefined} data-collect-main="" className={`mt-4 h-14 min-h-0 w-full rounded-[20px] text-2xl`}>
          <CollectButtonLabel choice={choice} busy={busy} />
        </PosPrimaryButton>
        {!busy && !aboveBalance && amountPesewas <= 0 && <p id="collect-why" data-field-reason="" className="mt-2 text-center text-helper font-body text-[#475569]">{t("collect.enterAmount")}</p>}
        <PosSecondaryButton type="button" onClick={() => onNavigate("DebtorDetail", { debtId: debt.id, customerName: debt.customerName })} className="mt-2 w-full">
          {t("collect.seeDetails", { name: displayName(debt.customerName) })}
        </PosSecondaryButton>
    </>
  );
  if (wideDialog) return <WideDialog labelledBy="collect-title" onClose={() => { if (!busy) onClose(); }}>{body}</WideDialog>;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section role="dialog" aria-modal="true" aria-labelledby="collect-title" className={`safe-bottom relative max-h-[94dvh] w-full max-w-xl overflow-y-auto ${SHEET_EDGE} bg-white p-4 pt-5 shadow-2xl sm:rounded-[28px] sm:border`}>
        <SheetHandle phoneOnly />
        {body}
      </section>
    </div>
  );
}

export function CollectPayment({ params, onClose, onNavigate, onUpdateParams, onRecordCollection }) {
  const debt = useCollectionDebt(params?.debtId, params?.customerName);
  if (debt === undefined) return <CollectionSheetError loading={true} onClose={onClose} />;
  if (!debt) return <CollectionSheetError loading={false} onClose={onClose} />;
  return <CollectionSheet debt={debt} params={params ?? {}} onClose={onClose} onNavigate={onNavigate} onUpdateParams={onUpdateParams} onRecordCollection={onRecordCollection} />;
}

// Loading debt details (25 and the other debt screens): a soft grey tile only (rules_global.soft_tiles), never a pink or mint fill.
// 16b b: the hairline on the grey page; inside the white sheet (onWhite) the fill alone.
function CollectionLoading({ onWhite = false }) {
  return <p role="status" data-loading-tile="" className={`${onWhite ? SOFT_TILE_FILL : SOFT_TILE} px-4 py-4 text-[17px] font-body text-slate-600`}>{t("collect.loading")}</p>;
}

function CollectionSheetError({ loading, onClose }) {
  const wideDialog = useWideDialogs();
  const body = (
    <>
        {loading ? <CollectionLoading onWhite /> : <p role="alert" className="font-name">{t("collect.notFound")}</p>}
        <PosSecondaryButton type="button" onClick={onClose} className="mt-4">{t("collect.close")}</PosSecondaryButton>
    </>
  );
  if (wideDialog) return <WideDialog onClose={onClose}>{body}</WideDialog>;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
      <section role="dialog" aria-modal="true" className={`safe-bottom relative w-full max-w-xl ${SHEET_EDGE} bg-white p-6 sm:rounded-[28px] sm:border`}>
        <SheetHandle phoneOnly />
        {body}
      </section>
    </div>
  );
}

export function CollectPayPart(props) {
  return <CollectPayPartScreen {...props} />;
}

export function CollectSplitPayment({ params, onBack, onNavigate, onUpdateParams, onRecordCollection }) {
  const debt = useCollectionDebt(params?.debtId, params?.customerName);
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  // E8: a ref, not the state, so a second tap in the same frame sees the first one.
  const busyRef = useRef(false);
  const saveAttempt = useSaveAttempt();
  const lastPartsRef = useRef(null);
  const totalPesewas = toPesewas(params?.amount ?? "");

  // Received on 62 after Received on 27 (MOMO16 on 27): record the collection once, straight away,
  // as soon as the debt is loaded. A failed save leaves the draft here with the MoMo part locked.
  const commitStarted = useRef(false);
  useEffect(() => {
    if (!params?.commitNow || !debt || commitStarted.current) return;
    commitStarted.current = true;
    onUpdateParams?.({ commitNow: undefined });
    void receive(getInitialPaymentParts({ ...params, splitTotalPesewas: totalPesewas }, totalPesewas));
  }, [debt]);

  if (debt === undefined) return <PosPage><CollectionLoading /></PosPage>;
  // Wiring 26/27 "Amount above the balance" (21 Nov 2026): 27 never offers Cash, MoMo or Done for a total
  // above the balance; it names the reason (the debt was found) instead of "could not be found".
  if (debt && Number.isSafeInteger(totalPesewas) && totalPesewas > debt.amountPesewas) {
    return <PosPage><CollectionError>{t("collect.amountTooHigh")}</CollectionError></PosPage>;
  }
  if (!debt || !Number.isSafeInteger(totalPesewas) || totalPesewas <= 0) {
    return <PosPage><CollectionError>{t("collect.notFound")}</CollectionError></PosPage>;
  }

  async function receive(parts) {
    if (busyRef.current) return;
    if (askSellerFirst(() => void receive(parts))) return;
    // MOMO16 on 27: a Direct MoMo part not confirmed yet is confirmed on 62 first; Received
    // there brings the draft back with the part received and the collection is recorded once
    // (commitNow above). Back on 62 returns here with nothing confirmed or saved.
    const unconfirmed = parts.find(isUnconfirmedDirectMomo);
    if (unconfirmed) {
      onNavigate("MoMoDirect", {
        ...params,
        splitTotalPesewas: totalPesewas,
        splitParts: parts.filter((part) => part !== unconfirmed),
        pendingMomoAmountPesewas: unconfirmed.amountPesewas,
        momoMethod: "direct",
        confirmFor: "collect27",
        confirmedParams: { splitParts: confirmDirectMomoParts(parts) }
      });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    lastPartsRef.current = parts;
    try {
      await saveAttempt.run({ debtId: debt.id, parts }, (attemptId) => onRecordCollection(debt.id, parts, attemptId));
    } catch (recordError) {
      console.error("Could not record the split debt collection.", recordError);
      setError(isSaveOutcomeUnknown(recordError) ? "" : t("collect.saveFailed"));
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <SplitPayment
      totalPesewas={totalPesewas}
      totalLabel={t("split.collectPays", { name: displayName(debt.customerName) })}
      // Audit item 4: 27 shows what Kofi pays but not the balance; this line shows it (= 26 Left to pay, 28).
      stillOwed={{ amountPesewas: Math.max(0, debt.amountPesewas - totalPesewas), customerName: debt.customerName }}
      doneLabel={t("split.done")}
      busy={busy}
      error={error}
      // ITEM 33 (as 16 and 19, ITEM 32): a part the person edits, adds or removes is no longer a prefill.
      onPartsChange={(parts) => onUpdateParams?.({ splitParts: parts, splitSeeded: undefined })}
      notice={<SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => lastPartsRef.current && void receive(lastPartsRef.current)} />}
      onBack={onBack}
      onDone={(parts) => void receive(parts)}
      onMoMo={(parts, pendingMomoAmountPesewas, extra = {}) => onNavigate("MoMoChoice", {
        ...params,
        splitTotalPesewas: totalPesewas,
        splitParts: parts,
        splitSeeded: undefined,
        pendingMomoAmountPesewas,
        ...extra,
        returnRoute: "SplitPayment",
        pickOnly: true,
        confirmAtDone: true
      })}
      initialParts={getInitialPaymentParts({ ...params, splitTotalPesewas: totalPesewas }, totalPesewas)}
      partRows={(part) => splitPartRows(part, params)}
    />
  );
}

function CollectPayPartScreen({ params, onBack, onNavigate, onUpdateParams, onRecordCollection }) {
  const debt = useCollectionDebt(params?.debtId, params?.customerName);
  const [amount, setAmount] = useState(() => params?.amount ?? "");
  const { choice, choose, methodBeforeSplit } = useCollectChoice(params ?? {}, onUpdateParams);
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  const saveAttempt = useSaveAttempt();
  const amountPesewas = toPesewas(amount);
  const canReceive = debt && Number.isSafeInteger(amountPesewas) && amountPesewas > 0 && amountPesewas <= debt.amountPesewas;
  // Wiring 26 "Amount above the balance" (21 Nov 2026): Cash, MoMo, Split payment and Received are all
  // disabled and ignore taps; the keypad stays active so the amount can be corrected.
  const aboveBalance = Boolean(debt) && amountPesewas > debt.amountPesewas;
  const { wide } = useLayoutContext();
  // one_path_select_first_collect 2: Received with Cash, Next with MoMo or Split payment.
  // rules_global.disabled_control_reason: above the balance the error box is the reason; otherwise the amount line.
  const enterReason = Boolean(debt) && !busy && !aboveBalance && !canReceive;
  const receivedReasonId = !busy && Boolean(debt) && (aboveBalance || !canReceive) ? "collect-why" : undefined;
  const enterReasonLine = enterReason ? <p id="collect-why" data-field-reason="" className="text-center text-helper font-body text-[#475569]">{t("collect.enterAmount")}</p> : null;
  const receivedButton = (
    <PosPrimaryButton type="button" disabled={!canReceive || busy} aria-describedby={receivedReasonId} onClick={continueCollect} className={`${wide ? "h-[68px]" : "h-14"} min-h-0 rounded-[20px] text-2xl`}>
      {busy ? t("collect.saving") : <CollectButtonLabel choice={choice} busy={false} />}
    </PosPrimaryButton>
  );

  function openSplit() {
    // Wiring 27 (12 Nov 2026): the parts kept after Back from 27 come back while the amount
    // is unchanged; a changed amount clears them and 27 starts with the new amount.
    const kept = params?.collectSplitDraft;
    const start = collectSplitStart(kept, amountPesewas, methodBeforeSplit.current);
    if (kept) onUpdateParams({ collectSplitDraft: undefined });
    onNavigate("SplitPayment", { ...params, amount, collectSplitDraft: undefined, splitSeeded: undefined, ...start });
  }

  // one_path_select_first_collect 2: the main button continues with the selected method.
  function continueCollect() {
    if (busy || !canReceive) return;
    if (choice === "cash") void receivePayment();
    else if (choice === "momo") onNavigate("MoMoChoice", { ...params, amountPesewas });
    else if (choice === "split") openSplit();
  }

  // Received records Cash only: MoMo is recorded by the MoMo flow, a split by 27.
  async function receivePayment() {
    if (busy || !canReceive || choice !== "cash") return;
    if (askSellerFirst(() => void receivePayment())) return;
    setBusy(true);
    setError("");
    try {
      const parts = [{ paymentMethod: "cash", amountPesewas }];
      await saveAttempt.run({ debtId: debt.id, parts }, (attemptId) => onRecordCollection(debt.id, parts, attemptId));
    } catch (recordError) {
      console.error("Could not record the partial debt collection.", recordError);
      setError(isSaveOutcomeUnknown(recordError) ? "" : t("collect.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PosPage className={`mx-auto flex max-w-2xl flex-col gap-3 px-4 sm:px-6 lg:justify-center ${wide ? "pb-6!" : BOTTOM_ROW_PAGE}`}>
      {debt === undefined ? <CollectionLoading /> : !debt ? <CollectionError>{t("collect.notFound")}</CollectionError> : (
        <>
          {/* rules_global.back_button.bottom_rule (14 Dec 2026): on the phone Back is in the bottom row beside
              Received (PosBottomRow); wide layouts keep Back in the header. */}
          <ScreenHeader title={t("collect.collectFrom", { name: displayName(debt.customerName) })} onBack={wide ? onBack : undefined} />
          <section className={`amount-fit-container rounded-[20px] ${HAIRLINE} bg-white px-4 py-2 text-right`}>
            <p className="text-[17px] font-name text-slate-800">{t("collect.namePays", { name: displayName(debt.customerName) })}</p>
            {/* Decided 15 Nov 2026: the amount is shown like every other pad (GH₵8.00), typed only on the keypad. */}
            <output aria-live="polite" aria-label={t("collect.amountToCollect")} className="amount-fit block font-amount-big">{formatGhs(amountPesewas ?? 0)}</output>
            <p className="text-lg font-amount text-[#0F172A]">{t("collect.leftToPay", { amount: formatGhs(Math.max(0, debt.amountPesewas - (amountPesewas ?? 0))) })}</p>
          </section>
          {aboveBalance && <CollectionError id="collect-why">{t("collect.amountTooHigh")}</CollectionError>}
          <AmountKeypad label={t("collect.enterAmount")} onKey={(digit) => {
            const next = pressAmountKey(amount, digit);
            setAmount(next);
            onUpdateParams({ amount: next });
            setError("");
          }} disabled={busy} />
          <PaymentMethodPicker
            reasonId={receivedReasonId}
            value={choice}
            disabled={aboveBalance}
            zeroAmount={isZeroAmount(amountPesewas)}
            onChange={(method) => {
              if (aboveBalance || busy) return;
              if (method === "momo" && isZeroAmount(amountPesewas)) return;
              if (method === "split" && !canReceive) return;
              choose(method);
              setError("");
            }}
            splitDisabled={!canReceive || busy}
          />
          <CollectionError>{error}</CollectionError>
          <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void receivePayment()} />
          {wide ? <PosActionBar reason={enterReasonLine}>{receivedButton}</PosActionBar> : <PosBottomRow onBack={onBack} reason={enterReasonLine}>{receivedButton}</PosBottomRow>}
        </>
      )}
    </PosPage>
  );
}


export function PaymentReceived({ params, onHome, onNavigate, onSaveCustomerContact, shopName }) {
  const result = params;
  const wide = Boolean(useTaskColumn());
  // Undo after a payment is correct_debts: without it (a salesperson) there is no Undo and the receipt
  // does not wait for it.
  const canUndo = useCan("correct_debts");
  const managesCustomers = useCan("manage_customers");
  const [undoSeconds, setRemainingSeconds] = useState(() => Math.max(0, Math.ceil((result.undoExpiresAt - Date.now()) / 1000)));
  const remainingSeconds = canUndo ? undoSeconds : 0;
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");
  const [undone, setUndone] = useState(false);
  const [contact, setContact] = useState({
    customerId: result.customerId,
    name: result.customerName,
    phone: result.phone ?? "",
    ghanaCardNumber: result.ghanaCardNumber ?? ""
  });
  const savedCustomer = useLiveQuery(async () => (
    result.customerId ? db.customers.get(result.customerId) : null
  ), [result.customerId], null);
  const [contactEditorOpen, setContactEditorOpen] = useState(false);
  const totalCash = result.parts.filter((part) => part.paymentMethod === "cash").reduce((sum, part) => sum + part.amountPesewas, 0);
  const totalMomo = result.parts.filter((part) => part.paymentMethod === "momo").reduce((sum, part) => sum + part.amountPesewas, 0);
  // Send receipt, its wait line and its add-phone prompt show only with VITE_ENABLE_POS_RECEIPTS
  // on (FEATURE_FLAGS.SHOW_POS_RECEIPTS).
  const receiptsOn = isReceiptTemplatesEnabled();
  const receiptMessage = getCollectionReceiptText(result, shopName);
  const receiptPhone = toInternationalPhone(contact.phone);
  const actions = useReceiptActions(receiptMessage, receiptPhone ?? "");
  // Undo is open for a while: the receipt is held back until it has passed, so a payment that is undone is never receipted.
  const receiptReady = remainingSeconds <= 0 && !undone;
  // payment_received_layout: the countdown shows inside Undo and the receipt buttons ("Undo · 8s").
  const countdown = remainingSeconds > 0 && !undone ? ` · ${remainingSeconds}s` : "";
  const sendLabel = receiptReady ? t("collect.receiptShare") : `${t("collect.whatsapp")}${countdown}`;
  const copyLabel = receiptReady ? t("receipt.copy") : `${t("receipt.copy")}${countdown}`;
  // rules_global.pdf_receipt: with Send receipt and Copy receipt, after them, and held back by Undo as they are.
  const pdf = receiptsOn && <PdfReceiptButton payment={paymentReceiptFields(result, shopName)} disabled={!receiptReady} label={`${t("receipt.pdf")}${countdown}`} />;

  useEffect(() => {
    if (!savedCustomer) return;
    setContact((current) => ({
      ...current,
      customerId: savedCustomer.id ?? current.customerId,
      name: savedCustomer.name ?? current.name,
      phone: savedCustomer.phone ?? current.phone,
      ghanaCardNumber: savedCustomer.ghanaCardNumber ?? current.ghanaCardNumber
    }));
  }, [savedCustomer]);

  // E6: the timer stops itself once the Undo window has passed (it used to tick forever).
  useEffect(() => {
    if (secondsUntil(result.undoExpiresAt, Date.now()) <= 0) return undefined;
    const timer = window.setInterval(() => {
      const left = secondsUntil(result.undoExpiresAt, Date.now());
      setRemainingSeconds(left);
      if (left <= 0) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [result.undoExpiresAt]);

  async function undo() {
    if (busy || remainingSeconds <= 0 || undone) return;
    setBusy(true);
    setError("");
    try {
      await undoDebtCollection({ collectionId: result.collectionId });
      setUndone(true);
      onHome();
    } catch (undoError) {
      console.error("Could not undo the debt collection.", undoError);
      setError(t("collect.undoFailed"));
    } finally {
      setBusy(false);
    }
  }

  const details = (
    <PosSecondaryButton type="button" onClick={() => onNavigate("DebtorDetail", { debtId: result.debtId, customerName: result.customerName })} className="w-full">
      {t("collect.seeDetails", { name: displayName(result.customerName) })}
    </PosSecondaryButton>
  );
  const done = <PosPrimaryButton type="button" onClick={onHome} className="h-[68px] min-h-0 rounded-[20px] text-2xl">{t("collect.done")}</PosPrimaryButton>;
  const addPhoneButton = managesCustomers && receiptsOn && !receiptPhone && !undone && (
    <AddButton data-add-phone="" onClick={() => setContactEditorOpen(true)} className="mt-1">
      {t("collect.addPhoneForReceipt")}
    </AddButton>
  );
  return (
    // Wiring 28 "Done on small phones" (4k, 21 Nov 2026): the check circle is 80px like 30, and Done is
    // pinned at the bottom like Save on 18 (the page fills the page area and does not clip, so the
    // sticky row sticks to the page area's bottom); the rest scrolls above it. The pinned row has the
    // page background and a 16px (or safe-area) gap under Done, and takes its own place in the flow,
    // so nothing ends up hidden behind it. No bottom bar on 28.
    <PosPage className={`${RESULT_BAR_PAGE} mx-auto flex max-w-xl flex-col gap-3 px-4 sm:px-6`}>
      <section className="amount-fit-container pt-2 text-center">
        <div data-check-circle="" className="mx-auto mb-2 grid h-20 w-20 place-items-center rounded-full bg-status-green-900 text-white">
          <Check size={56} strokeWidth={2.2} aria-hidden="true" />
        </div>
        <ScreenHeader title={undone ? t("collect.paymentUndone") : t("collect.paymentReceived")} wide={wide} />
        {/* Wide: the one hero number, 56px bold 700 (still shrinking to fit, never clipped). */}
        <p data-result-amount="" className="amount-fit mx-auto font-amount-big" style={wide ? { fontSize: "min(56px, 12cqi)" } : undefined}>{formatGhs(result.amountPesewas)}</p>
        <p className="text-lg text-slate-800">{t("collect.fromLower", { name: displayName(result.customerName) })}</p>
      </section>

      {/* visual_system point 15 c: a card of read-only lines changes only its outline (2px to the 1px hairline);
          one more pixel of padding keeps every line inside exactly where it was. */}
      <section className={`flex flex-col gap-2 rounded-[18px] ${HAIRLINE} bg-white px-[17px] py-[13px] text-lg`}>
        {totalCash > 0 && <div className="flex justify-between"><span>{t("collect.cash")}</span><strong className="font-amount">{formatGhs(totalCash)}</strong></div>}
        {totalMomo > 0 && <div className="flex justify-between"><span>{result.momoVerification ? getMomoDisplayLabel(result) : t("collect.momo")}</span><strong className="font-amount">{formatGhs(totalMomo)}</strong></div>}
        <div className="border-t-2 border-dashed border-edge-dim pt-2">
          <div className="flex justify-between gap-2">
            <span>{t("collect.customerStillOwes", { name: displayName(result.customerName) })}</span>
            <strong className="font-amount text-[#0F172A]">{formatGhs(Number.isSafeInteger(result.personOwedPesewas) ? result.personOwedPesewas : result.remainingPesewas)}</strong>
          </div>
        </div>
      </section>

      <CollectionError>{error}</CollectionError>
      {/* Wide D11 on the WIDE BUTTON GRID: Undo on its own row, then Send and Copy in one with the offline line under
          it (the phone's buttons; Undo stays the only thing that holds the receipt back). */}
      {wide && (
        <>
          {canUndo && <div data-button-row="">
            <PosSecondaryButton type="button" disabled={busy || remainingSeconds <= 0 || undone} onClick={() => void undo()} tone="danger" aria-label={t("collect.undo")} className="w-full">
              <Undo2 size={22} aria-hidden="true" /> {t("collect.undo")}{countdown}
            </PosSecondaryButton>
          </div>}
          {receiptsOn && (
            <ReceiptPair
              oneLine
              send={<SendReceiptButton onClick={() => void actions.send()} disabled={!receiptReady} label={sendLabel} ariaLabel={t("collect.receiptShare")} />}
              copy={<CopyReceiptButton onClick={() => void actions.copy()} copied={actions.copied} disabled={!receiptReady} label={copyLabel} ariaLabel={receiptReady ? undefined : t("receipt.copy")} className="h-14!" />}
              pdf={pdf}
              online={actions.online || !receiptReady}
              failed={receiptReady ? actions.failed : null}
            />
          )}
        </>
      )}
      {!wide && <>
      {/* sweep_30b point 19: under each other, so "Undo · 10s" and "WhatsApp · 10s" stay on one line each at 340. */}
      <div className="grid grid-cols-1 gap-2">
        {canUndo && <PosSecondaryButton type="button" disabled={busy || remainingSeconds <= 0 || undone} onClick={() => void undo()} tone="danger" aria-label={t("collect.undo")}>
          <Undo2 size={22} aria-hidden="true" /> {t("collect.undo")}{countdown}
        </PosSecondaryButton>}
        {/* Without a valid phone, Send receipt opens the share sheet (receiptShare.sendReceipt). Only the Undo window holds it back. */}
        {receiptsOn && <SendReceiptButton onClick={() => void actions.send()} disabled={!receiptReady} label={sendLabel} ariaLabel={t("collect.receiptShare")} />}
        {receiptsOn && receiptReady && <ReceiptOfflineLine online={actions.online} className="col-span-full" />}
      </div>
      {receiptsOn && <CopyReceiptButton onClick={() => void actions.copy()} copied={actions.copied} disabled={!receiptReady} label={copyLabel} ariaLabel={receiptReady ? undefined : t("receipt.copy")} />}
      {receiptsOn && receiptReady && <ReceiptFailedLine failed={actions.failed} />}
      {pdf}
      </>}
      {/* payment_received_layout: one helper line explains the wait (text-helper, #475569), then one dashed
          "+ Add phone number" button 12px under it (the helper never touches the dashed button). */}
      {remainingSeconds > 0 && !undone && (
        <p data-helper="" role="status" className="mb-1 text-center text-helper font-body text-[#475569]">{t(receiptsOn ? "collect.undoThenReceipt" : "collect.undoWindow", { seconds: Math.floor(COLLECTION_UNDO_WINDOW_MS / 1000) })}</p>
      )}
      {wide ? (
        <>
          <div data-button-row="">{addPhoneButton}{details}</div>
          <PosActionBar grid>{done}</PosActionBar>
        </>
      ) : (
        <>
          {addPhoneButton}
          {details}
          <PosResultBar>{done}</PosResultBar>
        </>
      )}
      {contactEditorOpen && (
        <CustomerContactEditor
          customer={contact}
          onClose={() => setContactEditorOpen(false)}
          onSave={async (details) => setContact(await onSaveCustomerContact(details))}
        />
      )}
    </PosPage>
  );
}

// `embedded` (wide_layout.screens "32, 29, 43 Owed", D3): the detail pane beside the Owed list. No Back
// and no Done (nothing was left); Edit contact stands among the buttons; Call only with a valid number.
// Every other control, rule and destination is the phone's.
export function DebtorDetail({ params, onBack, onNavigate, onCollect, onSaveCustomerContact, shopName, embedded = false }) {
  // Corrections are correct_debts, Add to debt is add_manual_debt (a salesperson has neither).
  const canCorrect = useCan("correct_debts");
  const canAddDebt = useCan("add_manual_debt");
  // Collect and the reminder; the contact and the signature. Every owner and salesperson has both rights, the owner who
  // may only look (viewer) has neither: his page has Call, the record and what happened.
  const collects = useCan("take_debt_payment");
  const managesCustomers = useCan("manage_customers");
  // WIDE PERSON GRID (wiring 29 and 43): three columns on the wide page; two in the pane from 1024 (layout.js, the
  // breakpoint of the wide My money). Below that two 200px columns do not fit and the pane is the phone's arrangement.
  const { wide, wideMyMoney } = useLayoutContext();
  const columns = embedded ? (wideMyMoney ? 2 : 0) : (wide ? 3 : 0);
  const grid = columns > 0;
  const [contactEditorOpen, setContactEditorOpen] = useState(false);
  const editContactOpened = useRef(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const wideDialog = useWideDialogs();
  const [correctionAmount, setCorrectionAmount] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionNote, setCorrectionNote] = useState("");
  const [correctionDebtSnapshot, setCorrectionDebtSnapshot] = useState(null);
  const [correctionError, setCorrectionError] = useState("");
  const [correctionSaving, setCorrectionSaving] = useState(false);
  // Wiring 54 "When the sheet first opens": no message until the owner changes the pre-filled value.
  const [correctionChanged, setCorrectionChanged] = useState(false);
  useBackBlock(correctionSaving);
  useBackHandler(correctionOpen, () => setCorrectionOpen(false));
  const data = useLiveQuery(async () => {
    const selectedDebt = params?.debtId ? await db.debts.get(params.debtId) : null;
    const customerId = selectedDebt?.customerId ?? params?.customerId ?? "";
    const customer = customerId ? await db.customers.get(customerId) : null;
    // The person's current name; an older debt's copy, then the name passed in, only when the person
    // is missing.
    const name = debtPersonName(selectedDebt, customer) || (params?.customerName ?? "");
    if (!name) return null;
    // The person's debts by id only (data model 1C): someone else with the same name is never here.
    const debts = await db.debts.toArray();
    const customerDebts = customerId
      ? debts.filter((debt) => debt.customerId === customerId)
      : selectedDebt ? [selectedDebt] : [];
    const debtIds = new Set(customerDebts.map((debt) => debt.id));
    const history = await loadCustomerHistory(customer?.id ?? customerId);
    // rules_global.reminders: the latest reminder recorded for this person (any screen).
    const lastReminderAt = latestReminderAt(await loadReminderEvents(), { customerId: customer?.id ?? customerId, customerName: name });
    const historyRows = groupCollectionHistory(history.events);
    const selectedOpenDebt = customerDebts.find((debt) => debt.id === selectedDebt?.id && debt.status === "unpaid");
    const unpaidDebts = customerDebts.filter((debt) => debt.status === "unpaid");
    // ITEM 28: each open entry lists every credit that points to it. One indexed query for the person
    // (customerId), read once; a debt with no linked credit keeps its note (getOpenDebtEntryReason).
    const creditRecords = customerId && unpaidDebts.length ? await db.transactions.where("customerId").equals(customerId).toArray() : [];
    const entryReasons = Object.fromEntries(unpaidDebts.map((debt) => [debt.id, getOpenDebtEntryReason(debt, creditRecords)]));
    const shownDebt = selectedOpenDebt ?? unpaidDebts[0] ?? selectedDebt ?? customerDebts[0];
    // Money paid against the plan's debt, for the plan card (getPlanProgress).
    const planPaidPesewas = shownDebt?.isInstallmentPlan
      ? getPlanPaidPesewas(getCustomerLedgerRecords({
          customerId: customer?.id ?? customerId,
          debts,
          transactions: await db.transactions.toArray(),
          payments: await db.payments.toArray()
        }), shownDebt.id)
      : 0;
    return {
      name,
      customerId: customer?.id ?? customerId,
      phone: customer?.phone || selectedDebt?.phone || selectedDebt?.customer_phone || "",
      ghanaCardNumber: customer?.ghanaCardNumber || selectedDebt?.ghanaCardNumber || "",
      balancePesewas: getOutstandingDebtPesewas(customerDebts),
      debt: shownDebt,
      planPaidPesewas,
      unpaidDebts: unpaidDebts.sort((left, right) => (
        (right.createdAt ?? 0) - (left.createdAt ?? 0)
      )),
      unpaidDebtCount: unpaidDebts.length,
      entryReasons,
      lastReminderAt,
      history: historyRows
    };
  }, [params?.debtId, params?.customerName], undefined);
  useEffect(() => {
    if (!params?.editContact) {
      editContactOpened.current = false;
      return;
    }
    if (data && !editContactOpened.current) {
      editContactOpened.current = true;
      setContactEditorOpen(true);
    }
  }, [params?.editContact, data]);
  const phone = toInternationalPhone(data?.phone);
  const lastReminderAt = data?.lastReminderAt ?? 0;
  const lastReminder = lastReminderValue(lastReminderAt);
  // rules_global.reminders: both WhatsApp reminder controls go through the shared path, which
  // records a reminder for this person when the app hands over to WhatsApp.
  const reminders = useReminderCheck();
  const reminderPerson = data ? { customerId: data.customerId ?? "", name: data.name } : null;
  // rules_global.whatsapp_links: the shared opener. With a valid saved number, that person's chat in
  // the installed app; with no valid number, WhatsApp stays on and opens the share sheet with the
  // reminder text, the owner picks the chat. A closed share sheet records nothing.
  const reminderText = data ? buildWhatsAppReminderText(data.name, data.balancePesewas, shopName) : null;
  const shareReminder = () => openWhatsApp({ text: reminderText, phone: phone ?? "", title: t("collect.remindOnWhatsApp") });
  // The WhatsApp control: one button for both cases.
  function reminderControl({ label, ariaLabel, className, children }) {
    return <button type="button" disabled={!reminderText} onClick={(event) => (reminderText ? reminders.onReminder(event, { person: reminderPerson, lastReminderAt, share: shareReminder }) : undefined)} aria-label={ariaLabel ?? label} className={className}>{children}</button>;
  }
  // Wiring 29/43 "Collection receipt" (15 Nov 2026): Receipt and Copy receipt cover the person's latest
  // payment only, and the label says so. A person who never paid has no receipt buttons. They show only
  // with VITE_ENABLE_POS_RECEIPTS on. Send goes through the same share logic as 28, 30 and 31.
  const latestPayment = data?.history?.find((row) => row.type === "payment" && row.amountPesewas > 0) ?? null;
  const balanceReceiptText = isReceiptTemplatesEnabled() && data && latestPayment
    ? latestPaymentReceiptOrNull({ shopName, customerName: data.name, payment: latestPayment, balancePesewas: data.balancePesewas, plan: data.debt?.status === "unpaid" ? data.debt : null })
    : null;
  const balanceActions = useReceiptActions(balanceReceiptText ?? "", phone ?? "");
  const receiptLabel = latestPayment ? t("collect.receiptForPayment", { amount: formatGhs(latestPayment.amountPesewas) }) : "";
  // The same "other" button as Copy receipt (8 Dec 2026). A long label takes a second line, never cut;
  // no top or bottom padding, so two lines stay as tall as the one-line buttons beside it.
  // In the grid's 200px column the sides are 4px, so "GH₵12,345.00 payment" stays on one line.
  const balanceReceiptButton = balanceReceiptText && (
    <PosSecondaryButton type="button" data-balance-receipt="" onClick={() => void balanceActions.send()} className={`w-full min-w-0 py-0! ${grid ? "px-1!" : "px-2!"}`}>
      <ReceiptText size={20} aria-hidden="true" className="shrink-0" /> <span className="min-w-0 text-balance">{receiptLabel}</span>
    </PosSecondaryButton>
  );
  const copyReceiptButton = balanceReceiptText && (
    <CopyReceiptButton look="other" onClick={() => void balanceActions.copy()} copied={balanceActions.copied} />
  );
  // A paid debt is due on no date (a payment no longer clears the agreed due date, data model 1H-2).
  const dueDate = data?.debt?.status === "paid" ? "" : data?.debt?.isInstallmentPlan ? data.debt.nextDueDate : data?.debt?.dueDate;
  const dueLabel = data?.debt && getDebtDueLabel(dueDate);
  const isLate = Boolean(dueLabel?.startsWith("Late "));
  // Soft tiles (23 Nov 2026): "Last reminder · today 14:05", centred, a grey helper line, value bold, 8px under the
  // WhatsApp reminder button (43: the wide button; 29: under the action row). Hidden when none.
  const lastReminderLine = lastReminder && (
    <p data-row="last-reminder" className={`${isLate && !grid ? "mt-1" : "-mt-1"} text-center text-helper text-slate-600`}>
      {t("kv.lastReminder")} · <strong data-last-reminder="" className="font-name">{lastReminder}</strong>
    </p>
  );
  // 29 and 43: a fixed due date with no plan gets "Due dd/mm/yyyy · In N days" under the balance.
  // An installment plan keeps its own line (the plan card), and a late plan its late line.
  const dueLine = data?.debt && !data.debt.isInstallmentPlan && dueDate ? getDebtDueLine(dueDate) : "";
  // Plan card (wiring 25/43): paid, left and the bar from money only, never the stored counters.
  const planProgress = getPlanProgress({
    balancePesewas: getInstallmentsLeft(data?.debt) > 0 ? data.debt.amountPesewas : 0,
    installmentAmountPesewas: data?.debt?.installmentAmount,
    paidPesewas: data?.planPaidPesewas ?? 0
  });
  const installmentProgress = planProgress.progress * 100;
  // Paid / Still needed this period and Payments left (wiring 29/43/54 "Plan card rows", 21 Nov 2026).
  const planPeriod = getPlanPeriodFigures(data?.debt);
  const nextDueDate = dueDate ? formatDate(dueDate) : t("collect.notSet");
  // The Payment row: "GH₵2.00 weekly | bi-weekly | monthly" (rules_global.kv_labels, from the translation file).
  const installmentPayment = ["weekly", "bi-weekly", "monthly"].includes(data?.debt?.frequency)
    ? t(`kv.paymentEvery.${data.debt.frequency}`, { amount: formatGhs(data.debt.installmentAmount) })
    : formatGhs(data?.debt?.installmentAmount);
  const correctionCurrentBalancePesewas = correctionDebtSnapshot?.amountPesewas ?? 0;
  const correctionNewBalancePesewas = toPesewas(correctionAmount);
  const correctionAmountValid = correctionAmount.trim() !== "" &&
    Number.isSafeInteger(correctionNewBalancePesewas) &&
    correctionNewBalancePesewas >= 0 &&
    correctionNewBalancePesewas < correctionCurrentBalancePesewas;
  const correctionReasonValid = Boolean(correctionReason) &&
    (correctionReason !== "other" || correctionNote.trim() !== "");
  const correctionCanSave = correctionAmountValid && correctionReasonValid && !correctionSaving;
  const singleDebtMatchesTotal = data?.unpaidDebtCount === 1 &&
    (data.debt?.amountPesewas ?? 0) === data?.balancePesewas;
  const correctionTargetGuidance = correctionDebtSnapshot?.openDebtCount > 1
    ? "This customer has multiple open debt records. Choose an individual entry below to correct it."
    : "The selected debt record does not match the customer total. Choose the individual entry below to correct it.";
  const correctionHasSingleDebtTarget = correctionDebtSnapshot?.individual === true ||
    (correctionDebtSnapshot?.openDebtCount === 1 &&
      correctionDebtSnapshot.targetAmountPesewas === correctionDebtSnapshot.customerTotalPesewas &&
      correctionDebtSnapshot.targetAmountPesewas === correctionCurrentBalancePesewas);
  // rules_global.form_errors: shown after Save correction with a problem, gone as soon as it is fixed.
  const correctionAmountUsable = correctionAmount.trim() !== "" && Number.isSafeInteger(correctionNewBalancePesewas) && correctionNewBalancePesewas >= 0;
  const correctionErrors = useFormErrors([
    ["amount", correctionAmountUsable ? "" : "Enter a valid non-negative balance."],
    ["increase", correctionAmountUsable && correctionNewBalancePesewas > correctionCurrentBalancePesewas ? "Corrections cannot increase debt. Use Add to debt." : ""],
    ["lower", correctionAmountUsable && correctionNewBalancePesewas === correctionCurrentBalancePesewas ? "New balance must be lower." : ""],
    ["target", correctionHasSingleDebtTarget ? "" : "Choose Correct this entry beside an individual debt before saving."],
    ["reason", correctionReason ? "" : "Choose a reason for correcting the balance."],
    ["note", correctionReason === "other" && !correctionNote.trim() ? "Add a note when the correction reason is Other." : ""]
  ]);

  function openCorrection(targetDebt = data?.debt, individual = false) {
    const targetAmountPesewas = targetDebt?.amountPesewas ?? 0;
    const debtSnapshot = targetDebt ? {
      id: targetDebt.id,
      updatedAt: targetDebt.updatedAt,
      amountPesewas: individual ? targetAmountPesewas : data.balancePesewas,
      targetAmountPesewas,
      individual,
      openDebtCount: data.unpaidDebtCount,
      customerTotalPesewas: data.balancePesewas
    } : null;
    setCorrectionDebtSnapshot(debtSnapshot);
    setCorrectionAmount(debtSnapshot ? (debtSnapshot.amountPesewas / 100).toFixed(2) : "");
    setCorrectionReason("");
    setCorrectionChanged(false);
    setCorrectionNote("");
    setCorrectionError("");
    correctionErrors.clear();
    setCorrectionOpen(true);
  }

  async function saveCorrection(event) {
    event.preventDefault();
    const newBalancePesewas = correctionNewBalancePesewas;
    setCorrectionError("");
    if (!correctionErrors.check()) return;
    setCorrectionSaving(true);
    setCorrectionError("");
    try {
      await correctDebtBalance({
        debtId: correctionDebtSnapshot.id,
        expectedUpdatedAt: correctionDebtSnapshot.updatedAt,
        newBalancePesewas,
        reasonCode: correctionReason,
        reasonNote: correctionNote
      });
      setCorrectionOpen(false);
    } catch (error) {
      console.error("Could not correct the POS customer debt.", error);
      setCorrectionError(
        error.message === "The debt changed before the balance could be corrected."
          ? "This debt changed after you opened the editor. Close and reopen the correction form."
          : error.message || "The balance could not be corrected."
      );
    } finally {
      setCorrectionSaving(false);
    }
  }

  const showRecordButton = data && (
  <PosSecondaryButton
      type="button"
      data-show-record=""
      aria-label={t("record.show", { name: displayName(data.name) })}
      onClick={() => onNavigate("CustomerRecordView", { customerId: data.customerId, customerName: data.name })}
      className="w-full min-w-0 whitespace-normal! px-3!"
    >
      {/* The whole name: a long one takes the words on to a second line (sweep_30b point U30(4)). */}
      <span className="min-w-0 text-balance leading-tight [overflow-wrap:anywhere]">Show {displayName(data.name)} the record</span>
    </PosSecondaryButton>
  );
  // Beside Collect: Reminder (29) and Call. 43 has the wide WhatsApp reminder above; in the grid it takes Reminder's cell.
  const actionClass = grid ? GRID_ACTION_BUTTON : ACTION_BUTTON;
  const reminderButton = collects && data && !isLate && reminderControl({
    label: "Reminder",
    ariaLabel: `WhatsApp reminder for ${displayName(data.name)}`,
    className: `${actionClass} ${ACTION_SECONDARY}`,
    children: <><WhatsAppIcon size={26} /><span>Reminder</span></>
  });
  const callButton = phone
    ? <a href={`tel:${phone}`} className={`${actionClass} ${ACTION_SECONDARY}`}>
        <Phone size={26} aria-hidden="true" /><span>{t("collect.call")}</span>
      </a>
    : collects && !embedded && <button type="button" disabled aria-disabled="true" className={`${actionClass} cursor-not-allowed border-transparent bg-[#E2E8F0] text-[#64748B]`}>
        <Phone size={26} aria-hidden="true" /><span>{t("collect.call")}</span>
      </button>;
  const lateReminder = collects && isLate && reminderText && reminderControl({
    label: t("collect.remindOnWhatsApp"),
    className: grid
      ? `${actionClass} ${ACTION_SECONDARY}`
      : `flex h-16 w-full items-center justify-center rounded-[18px] border-[3px] border-transparent ${SECONDARY_TINT} font-button ${embedded ? "gap-2 text-[17px] whitespace-nowrap px-1.5" : "gap-2.5 px-3 text-lg"}`,
    children: grid
      // 8rem: the wrapped label's box is close to its words, so the icon centres with them.
      ? <><WhatsAppIcon size={26} /><span className="min-w-0 max-w-32 text-balance">{t("collect.remindOnWhatsApp")}</span></>
      : <><WhatsAppIcon /> {t("collect.remindOnWhatsApp")}</>
  });
  const collectButton = collects && data && (
    <button type="button" disabled={data.balancePesewas <= 0 || !data.debt?.id} onClick={() => onCollect({ ...data.debt, customerName: data.name })} className={`${actionClass} ${ACTION_PRIMARY}`}>
      <Banknote size={26} aria-hidden="true" /><span>{t("collect.collect")}</span>
    </button>
  );
  const Page = embedded ? EmbeddedPane : PosPage;
  const correctBalanceShown = canCorrect && data && singleDebtMatchesTotal;
  const correctBalanceButton = correctBalanceShown && (
    <PosSecondaryButton type="button" onClick={() => openCorrection()} disabled={!data.debt?.id || data.balancePesewas <= 0} className={embedded ? "w-full" : "mt-2 w-full"}>
      Correct balance
    </PosSecondaryButton>
  );
  const editContactButton = managesCustomers && embedded && (
    <PosSecondaryButton type="button" onClick={() => setContactEditorOpen(true)} className={grid ? "w-full" : "mt-2 w-full"}>
      <UserRoundPen size={20} aria-hidden="true" />{t("collect.editContact")}
    </PosSecondaryButton>
  );
  const addDebtButton = data && canAddDebt && (
    <AddButton
      onClick={() => onNavigate("ManualDebtAmount", {
        manualDebt: true,
        customer: {
          id: data.customerId,
          name: data.name,
          phone: data.phone,
          ghanaCardNumber: data.ghanaCardNumber,
          totalDebtPesewas: data.balancePesewas,
          debt: data.debt
        },
        debtId: data.debt?.id
      })}
    >
      Add to debt
    </AddButton>
  );
  const actionCount = [collectButton, reminderButton, callButton].filter(Boolean).length;
  const doneButton = !embedded && (
    <PosSecondaryButton type="button" data-person-done="" onClick={onBack} className="min-h-14! w-full">
      {t("collect.done")}
    </PosSecondaryButton>
  );
  return (
    <Page className="!pb-6 mx-auto flex max-w-2xl flex-col gap-3 px-4 sm:px-6">
      {data === undefined ? <CollectionLoading /> : !data ? <CollectionError>{t("collect.notFound")}</CollectionError> : (
        <>
          {/* Wiring "Header of 29/43" (final, 16 Nov 2026): Back (to BACK: the previous screen in history, so the
              place on 32 or 22 is kept) is its own plain row above the contact card, left aligned. The card is
              unchanged from before Back was added. D3: no Back (nothing was left). */}
          {!embedded && <PosBackButton iconOnly onClick={onBack} className="self-start" />}
          {!embedded && <section data-row="debtor-header" className={`flex items-center gap-3 rounded-[20px] ${HAIRLINE} bg-white px-3 py-3`}>
            <span className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full bg-primary text-2xl font-button text-on-primary">{displayName(data.name).slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <strong className="line-clamp-2 break-words text-[22px] font-name leading-tight">{displayName(data.name)}</strong>
              {data.ghanaCardNumber && <span className="text-[17px] text-slate-800">{t("collect.customerId", { number: maskGhanaCard(data.ghanaCardNumber) })}</span>}
            </span>
            {!embedded && managesCustomers && (
              <button type="button" onClick={() => setContactEditorOpen(true)} className={`shrink-0 rounded-xl border-2 border-transparent ${SECONDARY_TINT} px-2 py-2 text-[17px] font-button`}>
                <UserRoundPen size={20} className="mx-auto" aria-hidden="true" />{t("collect.editContact")}
              </button>
            )}
          </section>}
          {/* 16b b: the hairline on the grey page only; in the white wide pane (embedded) the fill alone. */}
          <section data-balance-card="" className={`amount-fit-container min-w-0 ${embedded ? SOFT_TILE_FILL : SOFT_TILE} px-4 py-3`}>
            <p className="text-[17px] font-name text-slate-600 [overflow-wrap:anywhere]">{t("collect.balanceOwed", { name: displayName(data.name) })}</p>
            <p className="amount-fit font-amount-big tabular-nums text-[#0F172A]" style={{ fontSize: data.balancePesewas > 0 ? fittedAmountSize(data.balancePesewas, 40) : "40px" }}>{data.balancePesewas > 0 ? formatGhs(data.balancePesewas) : t("collect.nothingOwed")}</p>
            {dueLine
              ? <p className="mt-1 font-name text-slate-900">{dueLine}</p>
              : dueLabel?.startsWith("Late ") && <p className="mt-1 font-name text-slate-900">{dueLabel}</p>}
          </section>
          {/* Wiring 29/43/54 "Key-value rows" (16 Nov 2026): the "Last reminder" line is under the action
              buttons. Per person; it says when the reminder was handed to WhatsApp, never that it was
              delivered. No reminder yet: no line (rule on 43). */}
          {grid ? (
            // WIDE PERSON GRID (25 Dec 2026): every action button of the person is one cell of one centred grid,
            // two columns in the pane and three on the page (styles.css data-button-row="person"). A button that
            // is not there leaves no cell. The DOM order is the order seen, so it is the focus order.
            <div data-row="debtor-actions" data-button-row="person" data-columns={columns}>
              {collectButton}
              {isLate ? lateReminder : reminderButton}
              {columns === 2 && <>{lastReminderLine}{callButton}{editContactButton}{correctBalanceButton}{showRecordButton}</>}
              {columns === 3 && <>{callButton}{lastReminderLine}{showRecordButton}{correctBalanceButton}{addDebtButton}</>}
              {/* RECEIPT PAIR ON WIDE (26 Dec 2026): the two are always one row together, and it is a new row. */}
              {balanceReceiptText && <div data-own-row="">{balanceReceiptButton}{copyReceiptButton}</div>}
              {balanceReceiptText && <ReceiptOfflineLine online={balanceActions.online} className="-mt-1" wide />}
              {balanceReceiptText && <ReceiptFailedLine failed={balanceActions.failed} wide />}
              {/* In the pane "+ Add to debt" has the last row to itself. */}
              {columns === 2 && addDebtButton && <div data-own-row="">{addDebtButton}</div>}
            </div>
          ) : (
            <>
              {/* 43: the wide WhatsApp reminder on top (with or without a saved number). */}
              {lateReminder && (
                <div className="flex flex-col gap-1">
                  {lateReminder}
                  {lastReminderLine}
                </div>
              )}
              {/* Action buttons (wiring 29 and 43): one row that never wraps at 340px and wider, icon above
                  the label, 48px or taller. 29: Collect | WhatsApp | Call. 43: Collect | Call. Call is greyed
                  and disabled without a valid phone (D3: in the pane it is left out, no empty column). */}
              {actionCount > 0 && <div data-row="debtor-actions" className={`grid gap-2 ${embedded ? "" : "sm:gap-3 "}${ACTION_COLUMNS[actionCount]}`}>
                {collectButton}
                {reminderButton}
                {callButton}
              </div>}
              {!lateReminder && lastReminderLine}
              {/* Wiring 29/43 (16 Nov 2026): "Show {Name} the record" under the Last reminder line opens 73,
                  look-only, for the customer to read. */}
              {showRecordButton}
              {balanceReceiptText && (
                <>
                  <div className="flex flex-col gap-2">
                    {balanceReceiptButton}
                    <ReceiptOfflineLine online={balanceActions.online} />
                  </div>
                  {copyReceiptButton}
                  <ReceiptFailedLine failed={balanceActions.failed} />
                </>
              )}
              {editContactButton}
              {correctBalanceButton}
            </>
          )}
          {data.debt?.isInstallmentPlan && (
            <section className={`flex flex-col gap-1.5 ${embedded ? SOFT_TILE_FILL : SOFT_TILE} px-3.5 py-2.5`}>
              <div className="flex items-center justify-between gap-2">
                <CardTitle as="h2">{t("collect.installmentTitle")}</CardTitle>
                {/* The shared due tag colours: grey more than 3 days, amber 3 days or less or today, red late. */}
                <DueTag dueDate={dueDate} />
              </div>
              <KeyValueRows name="plan-payment" className={SOFT_TILE_DIVIDERS}>
                <EventDetail amount label={t("kv.payment")} name="payment">{installmentPayment}</EventDetail>
              </KeyValueRows>
              <div
                role="progressbar"
                aria-label={t("collect.installmentTitle")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(installmentProgress)}
                data-meter=""
                className="h-3.5 w-full overflow-hidden rounded-md border-2 border-primary bg-white"
              >
                <span className="block h-full bg-primary" style={{ width: `${installmentProgress}%` }} />
              </div>
              {/* Wiring 29/43/54 "Plan card rows" (21 Nov 2026): under the bar, Paid and Still needed for the current
                  period (like the 53 card), Payments left (the one shared function), then "Next payment" (29) or
                  "Was due" when late (43, 54). Never a count of installments paid (it replaces "Paid so far 1 of 3"). */}
              <KeyValueRows name="plan" className={SOFT_TILE_DIVIDERS}>
                <EventDetail amount label={t("kv.paid")} name="paid">{formatGhs(planPeriod?.paidPesewas ?? 0)}</EventDetail>
                <EventDetail amount label={t("kv.stillNeeded")} name="still-needed">{formatGhs(planPeriod?.stillNeededPesewas ?? 0)}</EventDetail>
                <EventDetail label={t("kv.paymentsLeft")} name="payments-left">{planPeriod?.paymentsLeft ?? 0}</EventDetail>
                <EventDetail label={t(isLate ? "kv.wasDue" : "kv.nextPayment")} name={isLate ? "was-due" : "next-payment"}>{nextDueDate}</EventDetail>
              </KeyValueRows>
            </section>
          )}
          {/* Wiring 29/43 "No open debt entries" (15 Nov 2026): no heading and no line without an open entry. */}
          {data.unpaidDebtCount > 0 && (data.unpaidDebtCount > 1 || !singleDebtMatchesTotal) && (
            <section className="mt-2">
              <SectionHeading>Open debt entries</SectionHeading>
              <LimitedList rows={data.unpaidDebts} resetKey={data.customerId}>{(shownRows) => (
              <ul className={`overflow-hidden rounded-[18px] ${HAIRLINE} bg-white`}>
                {shownRows.map((debt) => {
                  const amountPesewas = debt.amountPesewas ?? 0;
                  // Each entry shows its own reason, generated words hidden, or "No reason written".
                  const detail = (data.entryReasons ? data.entryReasons[debt.id] : getDebtEntryReason(debt)) || t("creditRow.noReason");
                  return (
                    <li key={debt.id} className="flex flex-wrap items-center gap-3 border-b-2 border-edge-mid px-3.5 py-3 last:border-b-0">
                      <span className="min-w-0 flex-1">
                        <strong className="block text-lg font-amount">{formatGhs(amountPesewas)}</strong>
                        <span className="block text-[17px] text-slate-800">
                          {detail} · {formatHistoryRowTimestamp(debt.createdAt)}
                        </span>
                      </span>
                      {canCorrect && <PosSecondaryButton type="button" onClick={() => openCorrection(debt, true)} className="shrink-0">
                        Correct this entry
                      </PosSecondaryButton>}
                    </li>
                  );
                })}
              </ul>
              )}</LimitedList>
            </section>
          )}
          <section>
            {/* rules_global.button_system.add: "+ Add to debt" is the shared AddButton, 52px; outside the wide
                grid it is full width, on its own line above the What happened heading. */}
            <div className="mb-2 flex flex-col gap-2">
              {!grid && addDebtButton}
              <SectionHeading className="pb-0!">{t("collect.onTimeHistory")}</SectionHeading>
            </div>
            {data.history.length ? (
              // Wiring "What happened cards" (final, 16 Nov 2026): the same cards as 73 (EventRows). An unsigned
              // credit at or above the threshold offers Get signature (17 Nov 2026: the add look without the
              // "+", full width, 52px, on its own line below the card's last row); it opens 72 for that entry
              // and 72 returns here.
              <LimitedList rows={data.history} resetKey={data.customerId}>{(shownRows) => (
              <ul className="flex min-w-0 flex-col gap-2.5">
                {shownRows.map((event) => {
                  const signature = managesCustomers && !event.signed && event.transactionId && event.signatureRequired ? (
                    <AddButton plus={false} onClick={() => onNavigate("CustomerSignature", { transactionId: event.transactionId })}>
                      {t("creditRow.getSignature")}
                    </AddButton>
                  ) : null;
                  const invoice = event.invoiceNo
                    ? <InvoiceButton saleId={event.transactionId} invoiceNo={event.invoiceNo} fullWidth={!grid} className={grid ? "" : "mt-1"} />
                    : null;
                  return (
                    <EventRows
                      key={event.id}
                      event={event}
                      onOpen={SALE_ROW_TYPES.has(event.type) && event.transactionId ? () => onNavigate("SaleRecorded", { viewSaleId: event.transactionId, viewCredit: true }) : null}
                      onWhite={embedded}
                      creditTitle={event.type === "addon" ? t("collect.creditAdded") : t("collect.creditTaken")}
                      signatureAction={grid ? null : signature}
                      // WIDE PERSON GRID: the two are one row of two columns of the card, at the same width.
                      invoiceAction={grid && (signature || invoice) ? <div data-button-row="person" className="mt-1">{signature}{invoice}</div> : invoice}
                    />
                  );
                })}
              </ul>
              )}</LimitedList>
            ) : <p className="mt-2 text-slate-700">{t("collect.noPaymentHistory")}</p>}
          </section>
          {!embedded && (
            <>
              <div className="flex-1" />
              {/* sweep_30b point 41: Collect is the one green button of the page. */}
              {/* On wide Done is one column of the page's grid, centred, the last row. */}
              {grid ? <div data-button-row="person" data-columns={columns}>{doneButton}</div> : doneButton}
            </>
          )}
        </>
      )}
      {managesCustomers && contactEditorOpen && data && (
        <CustomerContactEditor
          customer={data}
          onClose={() => setContactEditorOpen(false)}
          onSave={async (details) => {
            const customer = await onSaveCustomerContact(details);
            if (params?.returnToOwed) onBack();
            return customer;
          }}
        />
      )}
      {canCorrect && correctionOpen && data?.debt && (() => {
        // wide_layout.page_types.dialog: on wide the same content in the shared WideDialog (no sheet
        // handle); Escape and a scrim click are the X, not while the correction is saving.
        const correctionBody = (
          <>
            <div className="mb-2 flex min-w-0 flex-col">
              {/* Sheet header (decided 20 Nov 2026): the title is the person's name; "Now owed" is a key-value
                  row under it, never the name and the amount joined on one line. */}
              <SheetHeader title={displayName(data.name)} titleId="pos-correction-title" onClose={() => setCorrectionOpen(false)} closeLabel="Close balance correction" closeProps={{ disabled: correctionSaving }} />
              <KeyValueRows name="correction-header" className="mt-1">
                <EventDetail amount label={t("kv.nowOwed")} name="now-owed">{formatGhs(correctionCurrentBalancePesewas)}</EventDetail>
              </KeyValueRows>
            </div>
            <form onSubmit={saveCorrection} className="space-y-3">
              <label className="block text-[19px] font-name" htmlFor="pos-correction-amount">New balance
                {/* rules_global.money_fields: the shop symbol right next to the number, both right-aligned.
                    Focused on open, so the shared field selects the pre-filled balance (the first digit replaces it). */}
                <MoneyField label="New balance" id="pos-correction-amount" autoFocus value={correctionAmount} onValue={(value) => { setCorrectionAmount(value); setCorrectionChanged(true); setCorrectionError(""); }} {...fieldErrorProps(["amount", "increase", "lower"].includes(correctionErrors.field), "correction-error")} boxClassName="mt-1 h-14 rounded-[14px] border border-slate-500 px-3 focus-within:ring-2 focus-within:ring-primary/20" textClassName="text-[28px] font-input" />
              </label>
              {/* Wiring 54 (16 Nov 2026): no line when the sheet first opens (until the value changes) and
                  none for an empty field; Save correction is only disabled. */}
              {correctionChanged && correctionAmount.trim() !== "" && (
                <p className={`text-lg font-amount ${correctionNewBalancePesewas < correctionCurrentBalancePesewas ? "text-status-green-900" : "text-slate-700"}`}>
                  {Number.isSafeInteger(correctionNewBalancePesewas) && correctionNewBalancePesewas < correctionCurrentBalancePesewas
                    ? `This lowers the debt by ${formatGhs(correctionCurrentBalancePesewas - correctionNewBalancePesewas)}`
                    : correctionNewBalancePesewas > correctionCurrentBalancePesewas
                      ? "Corrections cannot increase debt. Use Add to debt."
                      : "New balance must be lower."}
                </p>
              )}
              <fieldset>
                <legend className="text-[19px] font-name">Reason</legend>
                <div className="mt-1 flex flex-wrap gap-2">
                  {[
                    ["wrong_amount", "Wrong amount entered"],
                    ["customer_dispute", "Customer dispute"],
                    ["returned_goods", "Goods returned"],
                    ["debt_forgiven", "Debt forgiven"],
                    ["other", "Other"]
                  ].map(([value, label]) => (
                    <ChoiceChip key={value} selected={correctionReason === value} onClick={() => { setCorrectionReason(value); setCorrectionError(""); }} pill className="px-3.5 text-[17px]">
                      {label}
                    </ChoiceChip>
                  ))}
                </div>
              </fieldset>
              {correctionReason === "other" && (
                <label className={`block text-[17px] font-name`} htmlFor="pos-correction-note">Correction note
                  <NoteInput multiline id="pos-correction-note" rows="3" value={correctionNote} onChange={(event) => setCorrectionNote(event.target.value)} {...fieldErrorProps(correctionErrors.field === "note", "correction-error")} className="mt-1 w-full rounded-xl border border-slate-500 px-3 py-2 outline-none focus:border-primary-ring" />
                </label>
              )}
              {!correctionHasSingleDebtTarget && <p className="rounded-xl bg-status-amber-50 p-3 text-[17px] font-body text-status-amber-950">{correctionTargetGuidance}</p>}
              <p className="text-[17px] text-slate-800">No cash moves. Use Collect for money received.</p>
              {(correctionErrors.message || correctionError) && <p id={correctionErrors.message ? "correction-error" : undefined} role="alert" className="rounded-xl bg-status-red-100 p-3 font-name text-status-red-950">{correctionErrors.message || correctionError}</p>}
              <DialogButtons noCancel>
                <PosPrimaryButton type="submit" disabled={!correctionCanSave || !correctionHasSingleDebtTarget}>{correctionSaving ? "Saving…" : "Save correction"}</PosPrimaryButton>
              </DialogButtons>
            </form>
          </>
        );
        if (wideDialog) return <WideDialog labelledBy="pos-correction-title" onClose={() => { if (!correctionSaving) setCorrectionOpen(false); }}>{correctionBody}</WideDialog>;
        return (
          <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4">
            <section role="dialog" aria-modal="true" aria-labelledby="pos-correction-title" className={`safe-bottom relative max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain ${SHEET_EDGE} bg-white px-4 pb-4 pt-5 shadow-xl sm:rounded-[28px] sm:border`}>
              <SheetHandle phoneOnly />
              {correctionBody}
            </section>
          </div>
        );
      })()}
      {reminders.sheet}
    </Page>
  );
}
