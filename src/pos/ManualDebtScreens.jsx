import { useEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { formatDate } from "../lib/formatDate.js";
import AmountKeypad from "./AmountKeypad.jsx";
import { amountTextToPesewas, pressAmountKey } from "./amountKeypad.js";
import { formatGhs } from "../lib/money.js";
import { useLiveQuery } from "dexie-react-hooks";
import { buildDebtAddedReceipt } from "./paymentReceipts.js";
import { isReceiptTemplatesEnabled } from "./receiptTemplates.js";
import { db } from "../db/db.js";
import SavedCreditReceiptActions, { useSavedCreditPhone } from "./SavedCreditReceiptActions.jsx";
import { getPlanPeriodFigures, isValidInstallmentPlanForBalance, localDateString } from "../utils/installments.js";
import { PosActionBar, PosPage, PosPrimaryButton, PosSecondaryButton, PosBottomRow, BOTTOM_ROW_PAGE, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { useLayoutContext } from "./layout.js";
import { EventDetail, KeyValueRows } from "./EventRows.jsx";
import { getDebtDueLabel } from "./money.js";
import DateField from "./DateField.jsx";
import { TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { displayName } from "../lib/displayName.js";
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import SavedCreditSummary from "./SavedCreditSummary.jsx";
import { useSaveAttempt } from "./useSaveAttempt.js";
import { isSaveOutcomeUnknown } from "../lib/saveAttempt.js";
import { useBackBlock } from "./browserBack.js";
import { SECONDARY_TINT, SOFT_TILE, SOFT_TILE_DIVIDERS } from "./softTile.js";

export function ManualDebtAmount({ params, onBack, onNavigate, onUpdateParams, onSaveManualDebt }) {
  // The typed amount and note are kept in the route params (as the split parts on 16 are), so
  // Menu > Settings > Back > Close menu, or Back from the next screen, restores them.
  const initialText = typeof params.debtAmountText === "string" ? params.debtAmountText : "";
  const [amountText, setAmountText] = useState(initialText);
  const textRef = useRef(initialText);
  const [note, setNote] = useState(typeof params.note === "string" ? params.note : "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const saveAttempt = useSaveAttempt();
  // Taken on (brief line 372): defaults to today, can be set to an older date.
  const today = localDateString();
  const [takenOn, setTakenOn] = useState(params.takenOn ?? today);
  const [pickingDate, setPickingDate] = useState(false);
  // Phone review item 5 (25 Nov 2026): while "What for?" has focus the phone keyboard is open, and the
  // on-screen keypad above the field pushed the amount out of view. The keypad hides while the field
  // has focus, so the amount stays on screen. It comes back a moment after the field loses focus, so a
  // tap on Next is not moved away from under the finger by the keypad reappearing.
  const [typingNote, setTypingNote] = useState(false);
  const { wide } = useLayoutContext();
  const keypadTimer = useRef(0);
  useEffect(() => () => clearTimeout(keypadTimer.current), []);
  const noteFocus = () => { clearTimeout(keypadTimer.current); setTypingNote(true); };
  const noteBlur = () => { clearTimeout(keypadTimer.current); keypadTimer.current = setTimeout(() => setTypingNote(false), 300); };
  const amountPesewas = amountTextToPesewas(amountText);
  const amountValid = Number.isSafeInteger(amountPesewas) && amountPesewas > 0;
  // Wiring 53 OLD DEBTS ONLY, REASON REQUIRED (25 Dec 2026): nothing goes on (Next, Change) until "What for?" says something.
  const complete = amountValid && note.trim() !== "";
  const debt = params.customer?.debt;
  const hasPlanRecord = Boolean(debt?.isInstallmentPlan && debt.installmentAmount > 0);
  const existingBalancePesewas = debt?.amountPesewas ?? 0;
  const hasValidPlan = hasPlanRecord &&
    isValidInstallmentPlanForBalance(debt, existingBalancePesewas);
  const hasPlan = hasPlanRecord && hasValidPlan;
  const hasDueDate = !hasPlan && Boolean(debt?.dueDate);
  // The card's wording follows the plan's frequency (contract 53 existing_terms_card).
  const frequencyKey = ["weekly", "bi-weekly", "monthly"].includes(debt?.frequency) ? debt.frequency : "weekly";
  // Paid and Still needed this period: the same shared figures as the plan card on 29, 43 and 54.
  const planPeriod = hasPlan ? getPlanPeriodFigures(debt) : null;
  const existingInstallmentCarry = planPeriod?.paidPesewas ?? 0;
  const existingInstallmentStillNeeded = planPeriod?.stillNeededPesewas ?? 0;
  // This cycle's progress: paid toward this installment out of the installment amount.
  const cycleProgress = hasPlan
    ? Math.min(100, (existingInstallmentCarry / debt.installmentAmount) * 100)
    : 0;
  // Payments left after adding the amount typed now, worked out here, not read from the
  // stored counter (contract 53: "{n} payments left now").
  const paymentsLeftNow = hasPlan
    ? Math.ceil((existingBalancePesewas + (amountValid ? amountPesewas : 0)) / debt.installmentAmount)
    : 0;
  // The plan's tag usually says "Due …" itself; then its row has no "Due" label.
  const planDueTag = hasPlan ? getDebtDueLabel(debt.nextDueDate) : "";
  const existingNextDate = hasPlan
    ? formatDate(debt.nextDueDate)
    : debt?.dueDate
      ? formatDate(debt.dueDate)
      : "";
  const inheritedPlan = hasPlan ? {
    isInstallmentPlan: true,
    installmentAmount: debt.installmentAmount,
    frequency: debt.frequency,
    nextDueDate: debt.nextDueDate,
    installmentsRemaining: paymentsLeftNow,
    totalInstallments: debt.totalInstallments ?? debt.installmentsRemaining
  } : null;

  function continueFlow() {
    if (!complete) return;
    if (hasPlanRecord && !hasValidPlan) {
      setError(t("manualDebt.invalidTermsSave"));
      return;
    }
    const nextParams = {
      ...params,
      amountPesewas,
      note,
      takenOn
    };
    if (inheritedPlan || hasDueDate) {
      setSaving(true);
      setError("");
      const content = {
        ...nextParams,
        dueDate: hasDueDate ? debt.dueDate : "",
        installmentPlan: inheritedPlan
      };
      void saveAttempt.run(content, (attemptId) => onSaveManualDebt({ ...content, attemptId })).catch((saveError) => {
        console.error("Could not save the manual debt.", saveError);
        setError(isSaveOutcomeUnknown(saveError) ? "" : saveError?.message === "The manual debt installment plan is invalid."
          ? t("manualDebt.invalidTermsSave")
          : "This debt could not be saved. No changes were committed. Try again.");
      }).finally(() => setSaving(false));
      return;
    }
    onNavigate("WhenWillTheyPay", nextParams);
  }

  function pressAmount(key) {
    // The ref holds the latest text, so two taps in one frame both count.
    const current = textRef.current;
    const next = pressAmountKey(current, key);
    if (next === current) return;
    textRef.current = next;
    setAmountText(next);
    onUpdateParams?.({ debtAmountText: next });
  }

  // rules_global.back_button.bottom_rule (14 Dec 2026): on the phone Back is in the bottom row beside Next
  // (PosBottomRow); wide layouts keep Back in the header.
  // rules_global.disabled_control_reason: Next and Change off say what is missing, the amount first, then "What for?"
  // (DISABLED NEXT LINE); never both lines.
  const missing = !amountValid ? t("expense.enterAmountHint") : note.trim() === "" ? t("manualDebt.enterWhatFor") : "";
  const nextWhy = !saving && missing !== "";
  const nextReason = nextWhy ? <p id="manual-debt-next-why" data-field-reason="" className="text-center text-helper font-body text-[#475569]">{missing}</p> : null;
  const nextButton = (
    <PosPrimaryButton type="button" disabled={saving || !complete} aria-describedby={nextWhy ? "manual-debt-next-why" : undefined} onClick={continueFlow}>
      Next
    </PosPrimaryButton>
  );
  return (
    <PosPage className={`flex flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("manualDebt.amountTitle")} onBack={wide ? onBack : undefined} />
      <div className={`flex min-h-12 items-center gap-3 ${SOFT_TILE} px-3`}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary font-button text-on-primary">{displayName(params.customer?.name).slice(0, 1)}</span>
        <strong className="truncate text-lg font-name">{displayName(params.customer?.name)}</strong>
      </div>
      <div data-debt-amount="" className="rounded-2xl border border-edge bg-white px-4 py-2 text-right">
        <span className="sr-only">Amount owed</span>
        <strong className={`block text-4xl font-amount-big sm:text-5xl ${amountPesewas > 0 ? "text-[#0F172A]" : "text-[#64748B]"}`}>{formatGhs(amountPesewas)}</strong>
      </div>
      {!typingNote && <AmountKeypad label="Amount keypad" onKey={pressAmount} />}
      <label className="block">
        <span className="sr-only">{t("expense.whatFor")}</span>
        <TextInput fieldType="freeText" hint="whatFor" onFocus={noteFocus} onBlur={noteBlur} value={note} onChange={(event) => { setNote(event.target.value); onUpdateParams?.({ note: event.target.value }); }} className="h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg" />
      </label>
      <button type="button" aria-expanded={pickingDate} onClick={() => setPickingDate((open) => !open)} className={`flex h-14 w-full items-center justify-between rounded-2xl ${SECONDARY_TINT} px-3 text-lg font-button`}>
        <span>{t("manualDebt.takenOn", { date: takenOn === today ? t("manualDebt.today") : formatDate(takenOn) })}</span>
        <CalendarDays size={24} aria-hidden="true" />
      </button>
      {pickingDate && (
        <DateField
          aria-label={t("manualDebt.takenOnLabel")}
          value={takenOn}
          max={today}
          onChange={(event) => {
            const value = event.target.value;
            if (value && value <= today) {
              setTakenOn(value);
              // Kept in the route params with the amount and the note.
              onUpdateParams?.({ takenOn: value });
            }
          }}
          className="h-14 w-full rounded-2xl border border-slate-500 bg-white px-3 text-lg"
        />
      )}
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={saving} onTryAgain={continueFlow} />
      {(hasPlanRecord || hasDueDate) && (
        <section className={`min-w-0 ${SOFT_TILE} p-4`}>
          <CardTitle as="h2">{t("manualDebt.existingTerms")}</CardTitle>
          {/* Contract 53 existing_terms_card.rows_final (17 Nov 2026): label-value rows like the card on 72, short
              labels (rules_global.kv_labels), the period only in the Payment value. Debt replaces the line
              "Plan for the debt of …". The bar sits between Due and Paid. */}
          <KeyValueRows name="existing-terms" className={`mt-1 ${SOFT_TILE_DIVIDERS}`}>
            <EventDetail amount label={t("kv.debt")} name="debt">{formatGhs(existingBalancePesewas)}</EventDetail>
            {hasPlan && (
              <>
                <EventDetail amount label={t("kv.payment")} name="payment">{t(`kv.paymentEvery.${frequencyKey}`, { amount: formatGhs(debt.installmentAmount) })}</EventDetail>
                <EventDetail label={planDueTag.startsWith(t("kv.due")) ? "" : t("kv.due")} name="due">
                  <span data-status-tag="plan-due" className="inline-flex min-h-8 items-center rounded-xl border-2 border-status-green-900 bg-white px-2 font-button text-status-green-950">
                    {planDueTag}
                  </span>
                </EventDetail>
              </>
            )}
            {hasDueDate && <EventDetail label={t("kv.due")} name="due">{existingNextDate}</EventDetail>}
          </KeyValueRows>
          {hasPlan ? (
            <>
              <div
                role="progressbar"
                aria-label={t("kv.paid")}
                aria-valuemin={0}
                aria-valuemax={debt.installmentAmount}
                aria-valuenow={existingInstallmentCarry}
                data-meter=""
                className="my-2 h-4 overflow-hidden rounded-full border-2 border-primary bg-white"
              >
                <div className="h-full bg-primary" style={{ width: `${cycleProgress}%` }} />
              </div>
              <KeyValueRows name="existing-progress">
                <EventDetail amount label={t("kv.paid")} name="paid">{formatGhs(existingInstallmentCarry)}</EventDetail>
                <EventDetail amount label={t("kv.stillNeeded")} name="still-needed">{formatGhs(existingInstallmentStillNeeded)}</EventDetail>
                <EventDetail label={t("kv.paymentsLeft")} name="payments-left">{paymentsLeftNow}</EventDetail>
                <EventDetail label={t("kv.nextPayment")} name="next-payment">{existingNextDate}</EventDetail>
              </KeyValueRows>
            </>
          ) : hasPlanRecord && (
            <p className="mt-2 text-lg font-name text-status-red-950">{t("manualDebt.invalidTerms")}</p>
          )}
          {/* Change at the bottom of the card, full width, 52px, the "other" look; disabled until an amount and
              "What for?" are there; goes to 18 with the amount and note. */}
          <PosSecondaryButton
            type="button"
            disabled={!complete}
            aria-describedby={missing ? "manual-debt-change-why" : undefined}
            className="mt-3 w-full"
            onClick={() => {
              if (complete) onNavigate("WhenWillTheyPay", { ...params, amountPesewas, note, takenOn });
            }}
          >
            {t("manualDebt.change")}
          </PosSecondaryButton>
          {missing && <p id="manual-debt-change-why" data-field-reason="" className="mt-1 text-center text-helper font-body text-[#475569]">{missing}</p>}
        </section>
      )}
      {wide ? <PosActionBar reason={nextReason}>{nextButton}</PosActionBar> : <PosBottomRow onBack={onBack} reason={nextReason}>{nextButton}</PosBottomRow>}
    </PosPage>
  );
}

export function ManualDebtSaved({ params, onDone, onNavigate, onSaveCustomerContact, shopName }) {
  const result = params.manualDebtResult;
  const balance = result?.debt?.amountPesewas ?? params.customer?.totalDebtPesewas ?? params.amountPesewas ?? 0;
  const previousDebt = result?.debt?.amountPesewas !== undefined && params.amountPesewas !== undefined
    ? Math.max(0, result.debt.amountPesewas - (params.amountPesewas - (result.initialPaymentPesewas ?? params.initialPaymentPesewas ?? 0)))
    : 0;
  const initialPaymentPesewas = result?.initialPaymentPesewas ?? params.initialPaymentPesewas ?? 0;
  const initialPaymentParts = result?.initialPaymentParts ?? params.initialPaymentParts ?? [];
  // rules_global.saved_credit_layout (25 Nov 2026): the same receipt block as Sell → Owe's Saved as credit
  // (SavedCreditReceiptActions). Send receipt is always there; the dashed add-phone button only without a phone.
  const reminderCustomerId = result?.customer?.id ?? params.customer?.id ?? "";
  const reminderName = params.customer?.name ?? "";
  const storedCustomer = useLiveQuery(async () => (
    reminderCustomerId ? db.customers.get(reminderCustomerId) : null
  ), ["manualDebtSavedCustomer", reminderCustomerId], null);
  const stored = storedCustomer && typeof storedCustomer === "object" ? storedCustomer : null;
  const { phone, hasPhone, setAddedContact } = useSavedCreditPhone(stored?.phone || params.customer?.phone || "");
  const wide = Boolean(useTaskColumn());
  // Same flag as Sell → Owe: with VITE_ENABLE_POS_RECEIPTS off, no Send receipt, Copy receipt or add-phone button.
  const receiptsOn = isReceiptTemplatesEnabled();
  let receiptText = null;
  try {
    receiptText = buildDebtAddedReceipt({
      shopName: shopName || "StoreKeeper Light",
      customerName: reminderName,
      addedPesewas: params.amountPesewas ?? 0,
      paidPesewas: initialPaymentPesewas,
      balancePesewas: balance,
      reason: params.note
    });
  } catch (receiptError) {
    console.error("Could not build the debt receipt.", receiptError);
  }
  const contact = { customerId: reminderCustomerId, id: reminderCustomerId, name: reminderName, phone, ghanaCardNumber: stored?.ghanaCardNumber ?? params.customer?.ghanaCardNumber ?? "" };
  const details = <PosSecondaryButton type="button" className="w-full" onClick={() => onNavigate("DebtorDetail", { customerId: result?.customer?.id ?? params.customer?.id, customerName: params.customer?.name, debtId: result?.debt?.id })}>{t("credit.seeDetails", { name: displayName(params.customer?.name) })}</PosSecondaryButton>;
  const done = <PosPrimaryButton type="button" onClick={onDone}>Done</PosPrimaryButton>;
  return (
    <PosPage className="flex flex-col gap-4 text-center">
      <SavedCreditSummary
        name={displayName(params.customer?.name)}
        owesPesewas={balance}
        subline={params.note?.trim() ? t("credit.forLine", { reason: params.note.trim() }) : null}
        beforePesewas={previousDebt}
        addedLabel={t("debtSaved.added")}
        addedPesewas={params.amountPesewas ?? 0}
        paidPesewas={initialPaymentPesewas}
        parts={initialPaymentParts}
        planLine={params.installmentPlan?.isInstallmentPlan ? params.payBackLabel ?? null : null}
      />
      {/* Buttons on this screen (wiring ManualDebtSaved rules): "WhatsApp {Name}" and "See {Name}’s details"
          are other buttons, full width, 52px, stacked; Done is the main button at the bottom. Wide: the WIDE BUTTON
          GRID, the details button beside + Add phone number and Done centred in the footer. */}
      <div data-debt-saved-actions="" className="flex flex-col gap-2">
        {receiptsOn && receiptText && (
          <SavedCreditReceiptActions
            text={receiptText}
            phone={phone}
            hasPhone={hasPhone}
            customer={contact}
            onSaveCustomerContact={onSaveCustomerContact}
            onSaved={setAddedContact}
            wide={wide}
            details={wide ? details : null}
          />
        )}
        {!wide && details}
        {wide && !(receiptsOn && receiptText) && <div data-button-row="">{details}</div>}
      </div>
      {wide ? <PosActionBar grid>{done}</PosActionBar> : <div className="mt-auto grid gap-2">{done}</div>}
    </PosPage>
  );
}
