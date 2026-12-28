import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Banknote, Smartphone } from "lucide-react";
import SearchField from "./SearchField.jsx";
import { hasSearchText, matchesSearch } from "../lib/searchMatch.js";
import { debtPersonName } from "../lib/debtName.js";
import { db } from "../db/db.js";
import { isValidGhanaCardNumber, normalizeGhanaCardNumber } from "../lib/ghanaCardNumber.js";
import { formatDate } from "../lib/formatDate.js";
import { displayName } from "../lib/displayName.js";
import { formatGhs, toPesewas } from "../lib/money.js";
import { formatGhanaCard } from "../utils/formatters.js";
import { PLAN_ERROR } from "../lib/planErrors.js";
import { addDueCycles, dayAfter, getCreditBalanceAfterSale, getNextCycleDate, isValidDateString, localDateString, PAYMENT_FREQUENCIES, prepareInstallmentPlan } from "../utils/installments.js";
import { PhoneFieldMessage, phoneInputProps, usePhoneCheck } from "./PhoneField.jsx";
import { getCreditAmountOwedPesewas } from "./creditAmount.js";
import { AddButton, ChoiceChip, TickBadge, PosActionBar, PosCard, PosPage, PosPrimaryButton, PosResultBar, RESULT_BAR_PAGE, PosSecondaryButton, PosBottomRow, BOTTOM_ROW_PAGE, SplitIcons, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT, DISABLED_LOOK, SECONDARY_TINT, SOFT_TILE, SOFT_TILE_FILL } from "./softTile.js";
import { useLayoutContext } from "./layout.js";
import { shortSaveName } from "./saveLabel.js";
import InvoiceButton from "./invoice/InvoiceButton.jsx";
import PdfReceiptButton from "./invoice/PdfReceiptButton.jsx";
import SavedCreditReceiptActions, { useSavedCreditPhone } from "./SavedCreditReceiptActions.jsx";
import { buildCreditSaleReceipt, creditSaleReceiptFields, isReceiptTemplatesEnabled } from "./receiptTemplates.js";
import { PhoneInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { isSaveOutcomeUnknown } from "../lib/saveAttempt.js";
import { useLargeAmountConfirm } from "./LargeAmountConfirm.jsx";
import SaveAttemptNotice from "./SaveAttemptNotice.jsx";
import SavedCreditSummary from "./SavedCreditSummary.jsx";
import StillOwedRow from "./StillOwedRow.jsx";
import { useSaveAttempt } from "./useSaveAttempt.js";
import { getCarriedPaymentParts, getMomoPickParams, getPaidPaymentPesewas } from "./paymentAmount.js";
import { useBackBlock } from "./browserBack.js";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import MoneyField from "./MoneyField.jsx";
import { confirmDirectMomoParts, describeSplitPart, isLockedMomoRow, isUnconfirmedDirectMomo } from "./splitTender.js";
import { CREDIT_REASON_MAX, reasonChipSelected, toggleReasonChip } from "../lib/creditReason.js";
import { findDuplicatePerson, loadKnownCustomers } from "./duplicatePerson.js";
import DuplicatePersonQuestion from "./DuplicatePersonQuestion.jsx";
import CustomerPriceLevel, { useCustomerPriceLevel } from "./CustomerPriceLevel.jsx";
import DateField from "./DateField.jsx";
import { tidyPersonName } from "../lib/personName.js";
import { loadRecentCreditReasons } from "../db/recentReasons.js";
import { getCreditReasonCase } from "./creditDraft.js";
import { isModuleLoadError, requestSaveModules } from "./saveModules.js";
import { askSellerFirst } from "../sync/sellingAs.js";

function CreditAmount({ amountPesewas }) {
  // Phone sweep, 24 Nov 2026: one soft tile row, label left, amount right, neutral dark, no pink.
  return (
    <div data-owed-tile="" className={`amount-fit-container amount-fit-row flex items-center justify-between gap-3 ${SOFT_TILE} px-4 py-3 text-[#0F172A]`}>
      <span className="text-lg font-name">{t("credit.owed")}</span>
      <strong className="amount-fit text-right font-amount-big">{formatGhs(amountPesewas)}</strong>
    </div>
  );
}

// 34 in a sale (wiring "No amount field on 34"): one read-only row, label left, amount right, never
// wrapping. The amount is up to 28px; a longer amount gets a smaller font so it still fits the row:
// the box is the container, the label keeps about 10.5rem, and a bold amount character is about
// 0.62em wide (measured at 340px). Soft tile (phone sweep, 24 Nov 2026): #F1F5F9, neutral dark amount.
function OwesFromSale({ amountPesewas }) {
  const amountText = formatGhs(amountPesewas);
  return (
    <p data-owes-from-sale="" className={`@container flex min-h-14 items-center justify-between gap-2 ${SOFT_TILE} px-3 py-2 text-[#0F172A]`}>
      <span className="shrink-0 whitespace-nowrap text-[17px] font-name">{t("credit.owesFromThisSale")}</span>{" "}
      <strong
        className="min-w-0 overflow-hidden whitespace-nowrap font-amount leading-tight text-[#0F172A]"
        style={{ "--amount-chars": String(amountText.length), fontSize: "clamp(1.0625rem, calc((100cqi - 10.5rem) / (var(--amount-chars) * 0.62)), 1.75rem)" }}
      >
        {amountText}
      </strong>
    </p>
  );
}

function CustomerChoice({ customer, selected, onSelect }) {
  // Wide task column (design principles): the amount is 17px, bold 700, neutral #0F172A, on one line;
  // the 640px panel has room, so it is not squeezed into a 96px fit box. The phone keeps its look.
  const wide = Boolean(useTaskColumn());
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      // rules_global.visual_system point 4 (run 3): a person row is a card, the 1px #E2E8F0 hairline; chosen it keeps
      // its selected fill with the 2px dark-green border.
      className={`flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring ${selected ? "border-2 border-primary bg-light-strong" : "border border-edge bg-white"}`}
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-lg font-button text-on-primary">
        {displayName(customer.name).charAt(0)}
      </span>
      {/* Never cut beside an amount (sweep_30b point 42): two lines, and a third for "Kwabena Asamoah-Boateng" at 340px. */}
      <span data-person-name="" className="line-clamp-3 min-w-0 flex-1 break-words py-1.5 text-lg font-name leading-snug">{displayName(customer.name)}</span>
      {customer.totalDebtPesewas > 0 && (wide ? (
        <span data-person-amount="" className="shrink-0 whitespace-nowrap text-right text-[17px] font-amount tabular-nums text-[#0F172A]">{formatGhs(customer.totalDebtPesewas)}</span>
      ) : (
        <span className="amount-fit-container w-24 shrink-0 text-right font-amount text-[#0F172A]">
          <span className="amount-fit">{formatGhs(customer.totalDebtPesewas)}</span>
        </span>
      ))}
      {selected && <TickBadge />}
    </button>
  );
}

function WhoOwesYou({ params, onBack, onNavigate, onUpdateParams }) {
  const [customers, setCustomers] = useState([]);
  // draft_survives_trip_away: the search text and the chosen person are also kept in the route
  // params, so New person (34) or Next (18) and Back show them again.
  const [query, setQuery] = useState(params.customerSearch ?? "");
  const [selectedCustomer, setSelectedCustomer] = useState(params.selectedCustomer ?? params.customer ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const amountOwedPesewas = getCreditAmountOwedPesewas(params);

  useEffect(() => {
    let active = true;
    async function loadCustomers() {
      try {
        const [customerRows, unpaidDebts] = await Promise.all([
          db.customers.toArray(),
          db.debts.where("status").equals("unpaid").toArray()
        ]);
        // One entry per person id (data model 1C): two people with the same name are two entries.
        const byId = new Map(customerRows.map((customer) => [
          customer.id,
          { ...customer, totalDebtPesewas: 0 }
        ]));
        for (const debt of unpaidDebts) {
          // The person's current name; an older debt's copy only when the person is missing.
          const name = debtPersonName(debt, byId.get(debt.customerId));
          if (!debt.customerId || !name) continue;
          const customer = byId.get(debt.customerId) ?? {
            id: debt.customerId,
            name,
            nameLower: name.toLowerCase(),
            phone: debt.phone ?? debt.customer_phone ?? "",
            ghanaCardNumber: debt.ghanaCardNumber ?? "",
            totalDebtPesewas: 0
          };
          customer.totalDebtPesewas += debt.amountPesewas ?? 0;
          if (!customer.debt || (debt.amountPesewas ?? 0) > (customer.debt.amountPesewas ?? 0)) {
            customer.debt = debt;
          }
          byId.set(debt.customerId, customer);
        }
        if (active) setCustomers([...byId.values()].sort((left, right) =>
          right.totalDebtPesewas - left.totalDebtPesewas || left.name.localeCompare(right.name)
        ));
      } catch (loadError) {
        console.error("Could not load customers for credit sale.", loadError);
        if (active) setError(t("credit.loadFailed"));
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadCustomers();
    return () => { active = false; };
  }, []);

  const filteredCustomers = useMemo(() => {
    // The same rule as 32: case and spaces ignored, name or phone.
    const matches = hasSearchText(query)
      ? customers.filter((customer) => matchesSearch(query, customer.name, customer.phone))
      : customers.filter((customer) => customer.totalDebtPesewas > 0).slice(0, 5);
    return matches;
  }, [customers, query]);

  const wideLayout = useLayoutContext().wide;

  function continueToPaymentDate() {
    if (!selectedCustomer) return;
    onNavigate(params.manualDebt ? "ManualDebtAmount" : "WhenWillTheyPay", { ...params, customer: selectedCustomer });
  }

  const nextButton = (
    <PosPrimaryButton type="button" disabled={!selectedCustomer || loading} onClick={continueToPaymentDate}>
      {t("credit.next")}
    </PosPrimaryButton>
  );

  return (
    <PosPage className={`flex flex-col gap-3 ${wideLayout ? "" : BOTTOM_ROW_PAGE}`}>
      {/* screen_hierarchy f: on the phone Back sits in the bottom row, so the header has none. On wide it is at the
          top, as in the other task columns (rules_global.wide_v2 H). */}
      <ScreenHeader title={t("credit.whoOwes")} onBack={wideLayout ? onBack : undefined} wide={wideLayout} />
      {!params.manualDebt && <CreditAmount amountPesewas={amountOwedPesewas} />}
      <SearchField value={query} onChange={(next) => { setQuery(next); onUpdateParams?.({ customerSearch: next }); }} />
      <SectionHeading>{hasSearchText(query) ? t("credit.searchResults") : t("credit.topDebtors")}</SectionHeading>
      {loading ? <p role="status">{t("credit.loading")}</p> : (
        <div className="flex flex-col gap-2">
          {filteredCustomers.map((customer) => (
            <CustomerChoice
              key={customer.id}
              customer={customer}
              selected={selectedCustomer?.id === customer.id}
              onSelect={() => { setSelectedCustomer(customer); onUpdateParams?.({ selectedCustomer: customer }); }}
            />
          ))}
          {!filteredCustomers.length && <p className="rounded-xl bg-light-press p-3">{hasSearchText(query) ? t("credit.noMatches") : t("credit.noDebtors")}</p>}
        </div>
      )}
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {/* rules_global.button_system.open_text_sweep: "+ New person" is the add look on every path. */}
      <AddButton onClick={() => onNavigate("NewPerson", { ...params })}>{t("credit.newPerson")}</AddButton>
      {wideLayout ? <PosActionBar>{nextButton}</PosActionBar> : <PosBottomRow onBack={onBack}>{nextButton}</PosBottomRow>}
    </PosPage>
  );
}

function NewPerson({ params, onBack, onNavigate, onUpdateParams }) {
  // Wiring 34 "No amount field on 34" (15 Nov 2026): no typed amount. In a sale the amount comes
  // from the sale and is shown read-only; in add debt (manualDebt) it is entered next on 53.
  const amountOwedPesewas = getCreditAmountOwedPesewas(params);
  // Wiring 34 "Draft survives Back" (12 Nov 2026): what is typed is also kept in the route params
  // (newPerson*), so Next > 18 > Back (or Back from 19 or 53) shows it again. The error box is local
  // state: it shows only after Next with a problem, never on a returning form.
  const [name, setName] = useState(params.newPersonName ?? "");
  const [phone, setPhone] = useState(params.newPersonPhone ?? "");
  const [ghanaCardNumber, setGhanaCardNumber] = useState(params.newPersonGhanaCard ?? "");
  // rules_global.duplicate_person: someone already known by this name or phone (owing 0 too) is asked
  // about under the field: Use this person (goes on as if picked on 17, so 19 sizes the plan on the whole
  // balance) or Save as a new person. Next waits for that answer. A phone match saved as new is a
  // different name, so a new person; a name match must be renamed (wiring AS BUILT, kept as it is). Use
  // this person passes that person's id; a new person has no id and the writer makes a new one (data
  // model 1C: never merged by name).
  const [duplicate, setDuplicate] = useState(null);
  const [keptAsNew, setKeptAsNew] = useState("");
  const useThisPerson = useRef(null);
  const nameInput = useRef(null);
  const { wide } = useLayoutContext();
  // Price level: part of the draft like the rest; the sale or debt save writes it on the new person.
  const priceLevel = useCustomerPriceLevel(undefined, params.newPersonPriceLevel);
  const duplicateKey = duplicate ? `${duplicate.by}:${duplicate.person.id || duplicate.person.name}` : "";
  const renaming = Boolean(duplicate && keptAsNew === duplicateKey && duplicate.by === "name");
  const unresolved = Boolean(duplicate && keptAsNew !== duplicateKey) || renaming;
  // The phone is checked on leaving the field and on Next; its message is under the field (PhoneField).
  const phoneCheck = usePhoneCheck(phone);
  // Wiring 34 "Error on 34" and rules_global.form_errors: there is no amount field here, so the box
  // names only the name or card (the phone message is under its field); it shows after Next and goes as soon as that is fixed.
  const formErrors = useFormErrors([
    ["name", name.trim() ? "" : t("credit.nameRequired")],
    ["ghanaCard", isValidGhanaCardNumber(ghanaCardNumber) ? "" : t("credit.invalidGhanaCard")]
  ]);

  useEffect(() => {
    if (!name.trim() && !phone.trim()) {
      setDuplicate(null);
      return undefined;
    }
    let active = true;
    loadKnownCustomers().then((people) => {
      if (active) setDuplicate(findDuplicatePerson(people, { name, phone }));
    }).catch((lookupError) => {
      console.error("Could not check whether this person already exists.", lookupError);
      if (active) setDuplicate(null);
    });
    return () => { active = false; };
  }, [name, phone]);

  function goOn(customer, extra = {}) {
    onNavigate(params.manualDebt ? "ManualDebtAmount" : "WhenWillTheyPay", { ...params, customer, ...extra });
  }

  function continueWithNewCustomer(event) {
    event.preventDefault();
    // rules_global.form_fields: the name is saved tidied, a capital first letter per word.
    const cleanName = tidyPersonName(name);
    const phoneOk = phoneCheck.check();
    if (!formErrors.check() || !phoneOk) return;
    // A sale always reaches 34 with its amount (Owe on 15 needs one); without it there is nothing to
    // owe and nothing the owner can fix here, so Next does nothing.
    if (!params.manualDebt && amountOwedPesewas <= 0) return;
    if (unresolved) {
      (renaming ? nameInput : useThisPerson).current?.focus();
      return;
    }
    goOn({
      name: cleanName,
      nameLower: cleanName.toLowerCase(),
      phone: phone.trim(),
      ghanaCardNumber: normalizeGhanaCardNumber(ghanaCardNumber),
      ...(priceLevel.value && { priceLevelId: priceLevel.value })
    }, { isNewCustomer: true });
  }

  function saveAsNew() {
    setKeptAsNew(duplicateKey);
    if (duplicate?.by === "name") setTimeout(() => nameInput.current?.focus(), 0);
  }

  const question = unresolved ? (
    <DuplicatePersonQuestion match={duplicate} renaming={renaming} buttonRef={useThisPerson} onUse={() => goOn(duplicate.person)} onNew={saveAsNew} />
  ) : null;

  // rules_global.back_button.bottom_rule (14 Dec 2026): on the phone Back is in the bottom row beside Next
  // (PosBottomRow); wide layouts keep Back in the header.
  return (
    <PosPage className={`flex flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("credit.newPerson")} onBack={wide ? onBack : undefined} />
      <form onSubmit={continueWithNewCustomer} className="flex flex-1 flex-col gap-3">
        {!params.manualDebt && <OwesFromSale amountPesewas={amountOwedPesewas} />}
        <label className="block">
          <span className="mb-1 block font-name">{t("credit.name")}</span>
          <TextInput fieldType="personName" ref={nameInput} data-person-name="" autoCapitalize="words" value={name} onChange={(event) => { setName(event.target.value); onUpdateParams?.({ newPersonName: event.target.value }); }} {...fieldErrorProps(formErrors.field === "name", "new-person-error")} className="h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg" />
          <span className="text-helper font-body text-[#475569]">{t("credit.nameHint")}</span>
        </label>
        {duplicate?.by === "name" && question}
        <label className="block">
          <span className="mb-1 block font-name">{t("credit.phone")}</span>
          <PhoneInput value={phone} onChange={(event) => { setPhone(event.target.value); onUpdateParams?.({ newPersonPhone: event.target.value }); }} {...phoneInputProps(phoneCheck, "new-person-phone-hint", { hint: true })} className={`h-14 w-full rounded-2xl border px-3 text-lg ${phoneCheck.showError ? "border-status-red-900" : "border-slate-500"}`} />
          <PhoneFieldMessage id="new-person-phone-hint" check={phoneCheck} hint={t("credit.phoneHint")} />
        </label>
        {duplicate?.by === "phone" && question}
        <label className="block">
          <span className="mb-1 block font-name">{t("credit.ghanaCard")}</span>
          <TextInput fieldType="freeText" hint="ghanaCard" autoCapitalize="characters" maxLength="15" value={ghanaCardNumber} onChange={(event) => { const formatted = formatGhanaCard(event.target.value); setGhanaCardNumber(formatted); onUpdateParams?.({ newPersonGhanaCard: formatted }); }} {...fieldErrorProps(formErrors.field === "ghanaCard", "new-person-error")} className="h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg" />
          <span className="text-helper font-body text-[#475569]">{t("credit.ghanaCardHint")}</span>
        </label>
        <CustomerPriceLevel field={priceLevel} onChoose={(levelId) => onUpdateParams?.({ newPersonPriceLevel: levelId })} />
        {formErrors.message && <p id="new-person-error" role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{formErrors.message}</p>}
        {wide ? <PosActionBar><PosPrimaryButton type="submit">{t("credit.next")}</PosPrimaryButton></PosActionBar> : (
          <PosBottomRow onBack={onBack}>
            <PosPrimaryButton type="submit">{t("credit.next")}</PosPrimaryButton>
          </PosBottomRow>
        )}
      </form>
    </PosPage>
  );
}

function WhenWillTheyPay({ params, onBack, onNavigate, onUpdateParams, onReturnToSplit, onSaveCredit }) {
  const [dueChoice, setDueChoice] = useState(params.creditDueChoice ?? "week");
  const [saving, setSaving] = useState(false);
  const { wide } = useLayoutContext();
  useBackBlock(saving);
  const [error, setError] = useState("");
  // E8: a ref, not the state, so a second tap in the same frame sees the first one.
  const savingRef = useRef(false);
  const saveAttempt = useSaveAttempt();
  const largeAmount = useLargeAmountConfirm();
  // Shown with a capital first letter; the stored name is not changed.
  const customerName = displayName(params.customer?.name);
  const choices = [
    { value: "today", label: t("credit.today") },
    { value: "week", label: t("credit.inOneWeek") },
    { value: "twoWeeks", label: t("credit.inTwoWeeks") }
  ];
  const totalAfterSalePesewas = (params.customer?.totalDebtPesewas ?? 0) + getCreditAmountOwedPesewas(params);
  // Wiring 18 "Reason on 18": a field for a keypad sale or split, the items or the 53 note read-only.
  const reasonCase = getCreditReasonCase(params);
  const [reason, setReason] = useState(typeof params.creditReason === "string" ? params.creditReason.slice(0, CREDIT_REASON_MAX) : "");
  const [recentReasons, setRecentReasons] = useState([]);
  const reasonParams = reasonCase.kind === "field" ? { creditReason: reason } : {};

  useEffect(() => {
    if (reasonCase.kind !== "field") return undefined;
    let active = true;
    loadRecentCreditReasons().then((reasons) => { if (active) setRecentReasons(reasons); }, (loadError) => {
      console.error("Could not load recent reasons.", loadError);
    });
    return () => { active = false; };
  }, [reasonCase.kind]);

  // Typing edits the text; a chip adds its text as one more item (joined with ", ") or, when already one of
  // the items, removes it (polish 6). Kept in the route params with the rest of the draft.
  function changeReason(value) {
    const next = value.slice(0, CREDIT_REASON_MAX);
    setReason(next);
    onUpdateParams?.({ creditReason: next });
  }

  async function save(confirmed = false) {
    if (savingRef.current) return;
    // Shared phone: a split records on 16, and a debt added by hand with nothing paid records no
    // seller's record; every other save here asks first.
    if (params.flow !== "split" && (!params.manualDebt || params.initialPaymentPesewas > 0) &&
      askSellerFirst(() => void save(confirmed))) return;
    // Brief 3.12: a large credit sale asks first. In a split (16 saves) and for a manual debt (a later
    // extension) it does not ask here.
    if (!confirmed && params.flow !== "split" && !params.manualDebt &&
      largeAmount.guard(params.amountPesewas, () => void save(true))) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const days = { today: 0, week: 7, twoWeeks: 14 }[dueChoice];
      const details = {
        ...params,
        ...reasonParams,
        dueDate: addDueCycles(localDateString(), "weekly", days / 7),
        payBackLabel: choices.find((choice) => choice.value === dueChoice)?.label ?? t("credit.inOneWeek")
      };
      if (params.flow === "split") {
        // SAVECREDIT: back to the existing 16, dropping 17 and 18 from history (K4).
        onReturnToSplit({ ...details, splitParts: params.initialPaymentParts ?? [] });
      } else {
        await saveAttempt.run(details, (attemptId) => onSaveCredit({ ...details, attemptId }));
      }
    } catch (saveError) {
      console.error("Could not save this credit sale.", saveError);
      setError(isSaveOutcomeUnknown(saveError) ? "" : t("credit.saveFailed"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  // Wiring 18 "Reason on 18": the reason sits above the Pay by choices. So that 18 fits 360x667 with a
  // short name (16 Nov 2026): options 56px, 10px between blocks, 6px inside the field block and between
  // chip rows, 16px top padding. rules_global.back_button.bottom_rule (14 Dec 2026, owner): on the phone
  // Back is in the pinned bottom row beside Save (PosBottomRow) and the title row keeps only the title;
  // wide layouts keep Back beside the title. The page fills the shell's page area
  // (rules_global.shell_height), so a page that fits ends exactly at the bottom of the screen and a
  // longer one scrolls with the row stuck to the bottom.
  const saveButton = (
    <PosPrimaryButton type="button" disabled={saving} onClick={() => void save()} aria-label={saving ? undefined : t("credit.saveAmount", { name: shortSaveName(customerName), amount: formatGhs(totalAfterSalePesewas) })} data-save-18="" className={wide ? "h-auto min-h-14 flex-col gap-0 px-3 py-1.5 leading-tight" : "h-14 min-h-0 flex-col gap-0! px-3 py-0 leading-tight"}>
      {/* Phone: exactly 56px like Back beside it (bottom_rule): the two lines sit tight (same text sizes). */}
      {saving ? t("credit.saving") : (
        <>
          <span data-save-line="1" className={`text-[18px] font-button ${wide ? "" : "leading-tight"}`}>{t("credit.saveWord")}</span>
          <span data-save-line="2" className={`max-w-full whitespace-nowrap text-[17px] font-button ${wide ? "" : "leading-tight"}`}>{t("credit.saveDetail", { amount: formatGhs(totalAfterSalePesewas) })}</span>
        </>
      )}
    </PosPrimaryButton>
  );
  return (
    <PosPage className={`flex flex-col gap-2.5 overflow-visible! pt-4! ${wide ? "pb-4!" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("credit.whenPay", { name: customerName })} onBack={wide ? onBack : undefined} />
      {reasonCase.kind === "field" ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="credit-reason" className="-mb-0.5 text-[17px] font-name text-slate-950">{t("credit.whatFor")}</label>
          <TextInput
            fieldType="freeText"
            hint="creditReason"
            id="credit-reason"
            maxLength={CREDIT_REASON_MAX}
            value={reason}
            onChange={(event) => changeReason(event.target.value)}
            className="h-[52px] w-full min-w-0 rounded-[14px] border border-slate-500 px-3 text-lg"
          />
          {recentReasons.length > 0 && (
            <div role="group" aria-label={t("credit.recentReasons")} data-recent-reasons="" className="flex flex-wrap gap-x-2 gap-y-1.5">
              {recentReasons.map((recent) => (
                <ChoiceChip key={recent} data-reason-chip="" selected={reasonChipSelected(reason, recent)} onClick={() => changeReason(toggleReasonChip(reason, recent))} className="max-w-full px-3.5 text-[17px] font-button">
                  <span className="min-w-0 truncate">{recent}</span>
                </ChoiceChip>
              ))}
            </div>
          )}
        </div>
      ) : reasonCase.text ? <ReasonForRow text={reasonCase.text} /> : null}
      {choices.map((choice) => (
        <ChoiceChip key={choice.value} selected={dueChoice === choice.value} onClick={() => { setDueChoice(choice.value); onUpdateParams?.({ creditDueChoice: choice.value }); }} className="min-h-14 shrink-0 px-4 text-xl">
          {choice.label}
        </ChoiceChip>
      ))}
      <button type="button" onClick={() => onNavigate("ALittleAtATime", { ...params, ...reasonParams, creditDueChoice: dueChoice })} className={`flex min-h-14 shrink-0 flex-col items-center justify-center rounded-2xl border-[3px] border-transparent ${SECONDARY_TINT} px-4 text-lg font-button leading-tight`}>
        {t("credit.aLittleAtATime")}
        <span className="text-helper font-body text-[#475569]">{t("credit.installmentSubtitle")}</span>
      </button>
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={saving} onTryAgain={() => void save(true)} />
      {/* Save: at least 56px, line 1 "Save" (800, 18px), line 2 "Owes GH₵x" (one line, never cut; the
          title already names the person); the name for screen readers stays "Save · {Name} owes GH₵x".
          Phone: Back beside it in the pinned PosBottomRow. Wide: Back in the title row, Save in the action bar. */}
      {wide ? <PosActionBar>{saveButton}</PosActionBar> : <PosBottomRow onBack={onBack}>{saveButton}</PosBottomRow>}
      {largeAmount.dialog}
    </PosPage>
  );
}

// Wiring 18 cases B and C, and 19: what the credit is for, read-only ("For" on the left).
function ReasonForRow({ text }) {
  return (
    <p data-credit-for="" className="flex min-w-0 items-baseline gap-3 rounded-2xl bg-light-press px-3 py-2.5 text-lg">
      <span className="shrink-0 font-name text-slate-700">{t("signature.for")}</span>
      <span className="min-w-0 font-name text-slate-950 [overflow-wrap:anywhere]">{text}</span>
    </p>
  );
}

// 19 (owner, 25 Dec 2026): Owed as a row in the style of the "For" row above it, the bold figure at the right.
function OwedRow({ amountPesewas }) {
  return (
    <p data-owed-tile="" className="flex min-w-0 items-baseline justify-between gap-3 rounded-2xl bg-light-press px-3 py-2.5 text-lg">
      <span className="shrink-0 font-name text-slate-700">{t("credit.owed")}</span>{" "}
      <strong className="min-w-0 text-right font-amount-big tabular-nums text-slate-950 [overflow-wrap:anywhere]">{formatGhs(amountPesewas)}</strong>
    </p>
  );
}

// What the merchant sees when saving the plan fails: the known causes name what to fix; anything
// else keeps the general message.
function describePlanSaveError(saveError, maxCreditPesewas) {
  if (saveError?.message === "Choose a valid next installment due date.") return t("credit.invalidDueDate");
  if (saveError?.code === PLAN_ERROR.eachTimeTooHigh) return t("credit.eachTimeTooHigh");
  if (saveError?.code === PLAN_ERROR.paymentTooHigh) {
    const maximumPesewas = Number.isSafeInteger(saveError.maximumPesewas) ? saveError.maximumPesewas : maxCreditPesewas;
    return t("credit.paymentTodayTooHigh", { amount: formatGhs(maximumPesewas) });
  }
  if (saveError?.code === PLAN_ERROR.debtChanged) return t("credit.debtChanged");
  if (saveError?.code === PLAN_ERROR.paymentPartsMismatch) return t("credit.paymentPartsMismatch");
  if (isModuleLoadError(saveError)) return t("credit.screenNotLoaded");
  return t("credit.planNotSaved");
}

// 19's own MoMo choice carries its method and confirmation on the saved part (MOMO16).
function getMomoChoiceFields(paymentMethod, params) {
  if (paymentMethod !== "momo") return {};
  return {
    ...(params.momoMethod ? { momoMethod: params.momoMethod } : {}),
    ...(params.verification ? { verification: params.verification } : {}),
    ...(Number.isSafeInteger(params.momoConfirmedPesewas) ? { confirmedPesewas: params.momoConfirmedPesewas } : {})
  };
}

// A part of today's payment on 19, with its status: "Received ✓" (green) once the MoMo money is
// confirmed, "Customer sends · not confirmed yet" before.
function RecordedPartRow({ part }) {
  const locked = isLockedMomoRow(part);
  const status = locked ? t("split.received") : describeSplitPart(part);
  return (
    <div data-recorded-part={part.paymentMethod} className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 font-name">
      <span className="flex min-w-0 items-center gap-2">
        {part.paymentMethod === "cash"
          ? <Banknote size={18} className="shrink-0" aria-hidden="true" />
          : <Smartphone size={18} className="shrink-0" aria-hidden="true" />}
        <span className="min-w-0">
          <span className="block truncate">{t(`credit.method.${part.paymentMethod}`)}</span>
          {status && (locked
            ? <span data-row-status="" className="block text-[17px] font-body text-status-green-900">{status}</span>
            : <span data-row-status="" className="block text-helper font-body text-slate-700 [overflow-wrap:anywhere]">{status}</span>)}
        </span>
      </span>
      <span data-paying-today-amount="" className="shrink-0 whitespace-nowrap font-amount tabular-nums">{formatGhs(part.amountPesewas)}</span>
    </div>
  );
}

// 19 "Owe in the draft panel" (12 Nov 2026): the rows above "Total today" are only the paid parts
// (Cash, MoMo) and add up to it. What is still owed is a separate neutral row below the total
// (StillOwedRow, shared with 27).

const paidOnly = (parts) => parts.filter((part) => part.paymentMethod !== "owe");

// The Paying today panel on 19 (one of three: the recorded parts, one method, or the parts paid on 16).
// Phone and wide D10 (soft tiles on phone 19, 24 Nov 2026): the soft tile (#F1F5F9, no border, white
// rows, a #E2E8F0 divider) with the neutral Still owed row; on wide it is drawn in the summary column.
function PayingTodayPanel({ wide, single = false, totalPesewas, stillOwedPesewas, customerName, children }) {
  // 16b b: on wide the panel sits on the white summary card (fill only); on the phone, on the grey (hairline).
  const box = wide
    ? `${SOFT_TILE_FILL} p-4`
    : `${single ? "mt-3 " : ""}${SOFT_TILE} p-3`;
  return (
    <div {...(single ? { "data-single-method-panel": "" } : {})} data-paying-today="" className={box} aria-live="polite">
      <CardTitle as="h2" className="mb-2">{t("credit.payingToday")}</CardTitle>
      <div className="flex flex-col gap-2">{children}</div>
      <div data-total-today="" className={wide
        ? "mt-2 flex items-center justify-between gap-3 border-t border-edge px-3 pt-2 text-[19px] font-name text-[#0F172A]"
        : "mt-2 flex items-center justify-between gap-3 border-t border-edge px-3 pt-2 font-name text-[#0F172A]"}>
        <span>{t("credit.totalToday")}</span>
        <span data-paying-today-amount="" className="shrink-0 whitespace-nowrap font-amount tabular-nums">{formatGhs(totalPesewas)}</span>
      </div>
      <StillOwedRow amountPesewas={stillOwedPesewas} customerName={customerName} neutral />
    </div>
  );
}

function ALittleAtATime({ params, onBack, onNavigate, onUpdateParams, onReturnToSplit, onSaveCredit, saveLoaders }) {
  const today = localDateString();
  const [installmentAmount, setInstallmentAmount] = useState(params.installmentAmount ?? "");
  const [frequency, setFrequency] = useState(params.frequency ?? "weekly");
  const carriedPaymentParts = getCarriedPaymentParts(params);
  const paidTodayPesewas = getPaidPaymentPesewas(carriedPaymentParts);
  // Wiring 18 split rule: 19 carries the reason and shows it as a read-only "For" row.
  const reasonOn19 = getCreditReasonCase(params).text;
  // In a split sale (flow=split) the payment today is taken on 16, so 19 hides its own
  // payment section and passes 16's parts through unchanged (K5, E2).
  const paymentAlreadyMadeToday = params.paymentAlreadyMadeToday === true ||
    params.flow === "split";
  const [startToday, setStartToday] = useState(paymentAlreadyMadeToday ? false : (params.startToday ?? false));
  const [nextDueDate, setNextDueDate] = useState(params.nextDueDate ?? getNextCycleDate(today, params.frequency ?? "weekly"));
  // A selected Split never exists without parts behind it (ITEM 31): a kept "split" with no parts is Cash.
  const [paymentMethod, setPaymentMethod] = useState(params.paymentMethod === "split" && carriedPaymentParts.length === 0 ? "cash" : params.paymentMethod ?? "cash");
  const [todayPaymentAmount, setTodayPaymentAmount] = useState(params.todayPaymentAmount ?? null);
  const [todayPaymentTyped, setTodayPaymentTyped] = useState(false);
  const [installmentCapped, setInstallmentCapped] = useState(false);
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  // E8: a ref, not the state, so a second tap in the same frame sees the first one.
  const savingRef = useRef(false);
  const saveAttempt = useSaveAttempt();
  const largeAmount = useLargeAmountConfirm();
  // Wide D10 (wide_layout.screens["19 A little at a time"]): form left, summary right. Layout only.
  const wide = Boolean(useTaskColumn());
  const installmentPesewas = toPesewas(installmentAmount);
  const amountPesewas = params.amountPesewas ?? 0;
  const currentDebtPesewas = params.customer?.totalDebtPesewas ?? 0;
  // Paid before 19 (the cash and MoMo parts on 16): already taken off the balance. A payment taken
  // on this screen, including the parts that come back from 27, is today's payment on 19: the
  // balance stays whole and the plan writer takes the payment off once.
  const paidBefore19Pesewas = Number.isSafeInteger(params.initialPaymentPesewas) ? params.initialPaymentPesewas : 0;
  const alreadyPaidPesewas = paymentAlreadyMadeToday ? Math.max(paidBefore19Pesewas, paidTodayPesewas) : paidBefore19Pesewas;
  const creditBalanceBeforeTodayPayment = getCreditBalanceAfterSale(currentDebtPesewas, amountPesewas);
  const maxCreditPesewas = Math.max(0, creditBalanceBeforeTodayPayment - alreadyPaidPesewas);
  const maxStartTodayInstallmentPesewas = creditBalanceBeforeTodayPayment;
  const maxInstallmentPesewas = maxCreditPesewas;
  const maxInstallmentAmount = (maxInstallmentPesewas / 100).toFixed(2);
  const todayPaymentInput = todayPaymentAmount ?? installmentAmount;
  const todayPaymentPesewas = toPesewas(todayPaymentInput);
  const splitParts = carriedPaymentParts;
  // MOMO16 on 19: today's MoMo payment (19's own MoMo choice) once received on 62 is locked: the
  // amount, the method and Next cycle cannot change it. Shown like the parts that come back from 27.
  const singleMomoReceived = paymentMethod === "momo" && isLockedMomoRow({ paymentMethod: "momo", verification: params.verification });
  const recordedParts = splitParts.length > 0
    ? splitParts
    : singleMomoReceived && Number.isSafeInteger(params.momoConfirmedPesewas)
      ? [{ paymentMethod: "momo", amountPesewas: params.momoConfirmedPesewas, momoMethod: params.momoMethod, verification: params.verification }]
      : [];
  const hasReceivedMomo = recordedParts.some(isLockedMomoRow);
  // Wiring 19 "Still owed row, all flows": the neutral row is the customer's balance after this sale and
  // today's payment (what 31 shows as "owes"). With a payment already made on 16 the Owed figure at
  // the top is already net of it; a payment taken on 19 is taken off here.
  const stillOwedAfterTodayPesewas = Math.max(0, maxCreditPesewas -
    (paymentAlreadyMadeToday ? 0 : getPaidPaymentPesewas(recordedParts)));
  const validTodayPayment = Number.isSafeInteger(todayPaymentPesewas) &&
    todayPaymentPesewas > 0 &&
    todayPaymentPesewas <= maxCreditPesewas;
  // Wiring 19 (12 Nov 2026): the Paying today panel is also shown for a single method (Cash only or
  // MoMo only: one row) whenever Amount paid today is above zero and a method is chosen. Hidden for
  // Next cycle, for nothing paid today, and while a split is still to be entered on 27.
  const singlePreviewParts = startToday && !paymentAlreadyMadeToday && recordedParts.length === 0 &&
    validTodayPayment && (paymentMethod === "cash" || paymentMethod === "momo")
    // A MoMo row carries its method, so it shows the same status line as on the split panel
    // ("Customer sends · not confirmed yet").
    ? [{ paymentMethod, amountPesewas: todayPaymentPesewas, ...(paymentMethod === "momo" ? { momoMethod: params.momoMethod, verification: params.verification } : {}) }]
    : [];
  // Save plan stays disabled until the plan is valid (K5): an amount each time, a next
  // payment date from today on, and, when paying today on this screen, a valid amount.
  // The first payment date must be after today (brief 3.9 rule 2); the fixed date on 18 may be today.
  const dateValid = isValidDateString(nextDueDate) && nextDueDate > today;
  const planReady = Number.isSafeInteger(installmentPesewas) && installmentPesewas > 0 &&
    dateValid &&
    (!startToday || paymentAlreadyMadeToday || validTodayPayment);
  // rules_global.form_errors: Amount paid today is named under its field and the split check in the
  // box, only after Save plan (or Split) is tapped, and each goes as soon as it is fixed.
  const formErrors = useFormErrors([
    ["todayAmount", startToday && !validTodayPayment
      ? todayPaymentPesewas > maxCreditPesewas
        ? t("credit.paymentTodayTooHigh", { amount: formatGhs(maxCreditPesewas) })
        : t("credit.paymentTodayRequired")
      : ""],
    ["split", startToday && paymentMethod === "split" && splitParts.length === 0 ? t("credit.paymentSplitRequired") : ""]
  ]);
  // Save plan is grey while Amount paid today is wrong, so once something is typed the line under
  // the field also says why (as before); the Split tap shows it when nothing was typed.
  const todayAmountError = formErrors.field === "todayAmount"
    ? formErrors.message
    : todayPaymentTyped && startToday && !validTodayPayment
      ? (todayPaymentPesewas > maxCreditPesewas
        ? t("credit.paymentTodayTooHigh", { amount: formatGhs(maxCreditPesewas) })
        : t("credit.paymentTodayRequired"))
      : "";
  const boxError = (formErrors.field === "split" ? formErrors.message : "") || error;
  // Shown only while the field still holds the capped amount.
  const installmentCappedShown = installmentCapped && installmentAmount === maxInstallmentAmount;

  // Back from a MoMo pick (61/62): returnRoute is stripped on return (E4), so use the method.
  useEffect(() => {
    if (params.paymentMethod === "momo" && params.momoMethod) {
      setPaymentMethod("momo");
    }
  }, [params.paymentMethod, params.momoMethod]);

  // Everything typed or chosen on 19 is also kept in the route params (the same pattern as the
  // amount paid today and the split parts), so Menu > Settings > Back > Close menu and Back from
  // the next screen restore it. The state above already reads these keys back on mount.
  function selectFrequency(nextFrequency) {
    const nextDate = getNextCycleDate(today, nextFrequency);
    setFrequency(nextFrequency);
    setNextDueDate(nextDate);
    setError("");
    onUpdateParams?.({ frequency: nextFrequency, nextDueDate: nextDate });
  }

  // Everything Save plan loads on demand (a credit sale, a manual debt) is requested now, so saving
  // never waits on a network request. A failure shows nothing until Save plan is pressed.
  useEffect(() => {
    requestSaveModules(["debts", "debtLedger"], saveLoaders);
  }, []);

  // Received on 62 after Save plan: commit once, straight away (the large-amount ask already ran).
  useEffect(() => {
    if (!params.commitNow) return;
    onUpdateParams?.({ commitNow: undefined });
    void savePlan(true);
  }, []);

  async function savePlan(confirmed = false) {
    if (savingRef.current) return;
    if (!formErrors.check()) return;
    // Shared phone: a split records on 16, and a debt added by hand with nothing paid records no
    // seller's record; every other save here asks first.
    if (params.flow !== "split" && (!params.manualDebt || startToday || alreadyPaidPesewas > 0) &&
      askSellerFirst(() => void savePlan(confirmed))) return;
    // Brief 3.12: a large plan asks first, once the entries are valid. In a split (16 saves) and for a
    // manual debt (a later extension) it does not ask here.
    if (!confirmed && params.flow !== "split" && !params.manualDebt &&
      largeAmount.guard(amountPesewas, () => void savePlan(true))) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      if (!dateValid) {
        throw new Error("Choose a valid next installment due date.");
      }
      const prepared = prepareInstallmentPlan({
        amountPesewas: maxCreditPesewas,
        installmentAmountPesewas: installmentPesewas,
        frequency,
        nextDueDate: startToday ? today : nextDueDate,
        startToday,
        initialPaymentLimitPesewas: startToday ? todayPaymentPesewas : 0
      });
      const plan = startToday && prepared.plan.isInstallmentPlan
        ? { ...prepared.plan, nextDueDate }
        : prepared.plan;
      const payBackLabel = startToday
        ? t("credit.firstPaymentTodayNext", { date: formatDate(nextDueDate) })
        : t("credit.firstPaymentOn", { date: formatDate(nextDueDate) });
      const initialPaymentParts = paymentAlreadyMadeToday
        ? carriedPaymentParts
        : startToday && paymentMethod === "split"
        ? [...(params.initialPaymentParts ?? []), ...splitParts]
        : startToday && prepared.initialPaymentPesewas > 0
          ? [...(params.initialPaymentParts ?? []), { paymentMethod, amountPesewas: prepared.initialPaymentPesewas, ...getMomoChoiceFields(paymentMethod, params) }]
          : (params.initialPaymentParts ?? []);
      if (params.flow === "split") {
        // SAVE19 in a split: back to the existing 16 with the Owe part complete (K4).
        onReturnToSplit({
          ...params,
          dueDate: "",
          installmentPlan: plan,
          splitParts: initialPaymentParts,
          payBackLabel,
          // The 16 Owe row says "first payment {date}" (wiring 16 row layout, 12 Nov 2026).
          firstPaymentDate: startToday ? today : nextDueDate
        });
        return;
      }
      // SAVE19 / MOMO16: a Direct MoMo part not confirmed yet is confirmed on 62 first. Received
      // there brings 19 back with the part received and the plan is saved once (commitNow above).
      const unconfirmed = initialPaymentParts.find(isUnconfirmedDirectMomo);
      if (unconfirmed) {
        const confirmedParts = confirmDirectMomoParts(splitParts);
        onNavigate("MoMoDirect", {
          ...params,
          splitTotalPesewas: initialPaymentParts.reduce((sum, part) => sum + part.amountPesewas, 0),
          splitParts: initialPaymentParts.filter((part) => part !== unconfirmed),
          pendingMomoAmountPesewas: unconfirmed.amountPesewas,
          momoMethod: "direct",
          confirmFor: "plan19",
          confirmedParams: paymentMethod === "split"
            ? { firstPaymentParts: confirmedParts, splitParts: confirmedParts }
            : { paymentMethod: "momo", momoMethod: "direct", verification: "merchant_confirmed", momoConfirmedPesewas: unconfirmed.amountPesewas, todayPaymentAmount: todayPaymentInput, startToday: true }
        });
        return;
      }
      const { commitNow: _commitNow, ...draftParams } = params;
      const content = {
        ...draftParams,
        dueDate: "",
        installmentPlan: plan,
        initialPaymentPesewas: alreadyPaidPesewas + prepared.initialPaymentPesewas,
        initialPaymentParts,
        paymentMethod: paymentMethod === "momo" ? "momo" : "cash",
        payBackLabel
      };
      await saveAttempt.run(content, (attemptId) => onSaveCredit({ ...content, attemptId }));
    } catch (saveError) {
      console.error("Could not save this installment plan.", saveError);
      setError(isSaveOutcomeUnknown(saveError) ? "" : describePlanSaveError(saveError, maxCreditPesewas));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function choosePaymentMethod(method) {
    if (method !== "split" && !paymentAlreadyMadeToday && splitParts.length > 0) {
      // Parts never exist without the selected Split tile: choosing Cash or MoMo drops them (ITEM 31).
      onUpdateParams?.({ firstPaymentParts: undefined, splitParts: undefined, splitTotalPesewas: undefined, installmentSplitDraft: undefined });
      if (method === "cash") setPaymentMethod("cash");
    }
    if (method === "momo") {
      const { firstPaymentParts: _fp, splitParts: _sp, splitTotalPesewas: _st, ...withoutParts } = params;
      const toMomo = () => onNavigate("MoMoChoice", getMomoPickParams(paymentAlreadyMadeToday ? params : withoutParts, { todayPaymentPesewas, maxCreditPesewas }));
      // Brief 3.12: a large MoMo amount asks before 61 (before the customer is asked to pay).
      if (!largeAmount.guard(todayPaymentPesewas, toMomo, { momo: true })) toMomo();
      return;
    }
    if (method !== "split") {
      setPaymentMethod(method);
      onUpdateParams?.({ paymentMethod: method });
      setError("");
      return;
    }
    if (!Number.isSafeInteger(todayPaymentPesewas) || todayPaymentPesewas <= 0) {
      // Named once, under Amount paid today (it was also repeated in the box below).
      formErrors.check(["todayAmount"]);
      return;
    }
    // Wiring 27: the parts kept after Back from 27 come back while Amount paid today is unchanged;
    // a changed amount clears them and 27 starts again with the new amount.
    const kept = params.installmentSplitDraft;
    const recordedHere = !paymentAlreadyMadeToday && splitParts.length > 0 && getPaidPaymentPesewas(splitParts) === todayPaymentPesewas ? splitParts : [];
    const draftParts = kept?.totalPesewas === todayPaymentPesewas && !kept.seeded ? kept.splitParts : [];
    // Cash selected: 27 opens with Cash for the whole amount paid today, as MoMo does (ITEM 31).
    const cashFirst = !draftParts.length && !recordedHere.length && paymentMethod === "cash" ? [{ paymentMethod: "cash", amountPesewas: todayPaymentPesewas }] : [];
    const keptParts = recordedHere.length ? recordedHere : draftParts.length ? draftParts : cashFirst;
    if (kept && !keptParts.length) onUpdateParams?.({ installmentSplitDraft: undefined });
    // 19's own MoMo pick (61 Direct) stays in the params with the amount it was picked at. 27 starts
    // from the amount paid today as it is now (the figure the Paying today panel shows): MoMo was
    // the chosen method, so it opens with MoMo for that amount. A pick left over from an earlier
    // amount, or from before Cash was chosen, is dropped, never sent to 27.
    const singleMomo = !keptParts.length && paymentMethod === "momo" && Boolean(params.momoMethod);
    onNavigate("SplitPayment", {
      ...params,
      paymentMethod: "split",
      installmentSplit: true,
      pendingMomoAmountPesewas: singleMomo ? todayPaymentPesewas : undefined,
      momoMethod: singleMomo ? params.momoMethod : undefined,
      verification: singleMomo ? params.verification : undefined,
      installmentSplitDraft: undefined,
      splitSeeded: keptParts.length > 0 && !recordedHere.length && !draftParts.length ? true : undefined,
      splitParts: keptParts,
      splitTotalPesewas: todayPaymentPesewas,
      todayPaymentAmount: todayPaymentInput,
      installmentAmount,
      frequency,
      startToday: true,
      nextDueDate
    });
  }

  // The one Paying today panel shown, picked as on the phone (each case keeps its own figures).
  const panelKind = startToday && !paymentAlreadyMadeToday
    ? (recordedParts.length > 0 ? "recorded" : singlePreviewParts.length > 0 ? "single" : null)
    : paymentAlreadyMadeToday && paidTodayPesewas > 0 && splitParts.length > 0 ? "split16" : null;
  const customerName = params.customer?.name;
  const payingToday = panelKind === "recorded" ? (
    <PayingTodayPanel wide={wide} totalPesewas={getPaidPaymentPesewas(recordedParts)} stillOwedPesewas={stillOwedAfterTodayPesewas} customerName={customerName}>
      {paidOnly(recordedParts).map((part) => <RecordedPartRow key={`${part.paymentMethod}-${part.amountPesewas}`} part={part} />)}
    </PayingTodayPanel>
  ) : panelKind === "single" ? (
    <PayingTodayPanel wide={wide} single totalPesewas={todayPaymentPesewas} stillOwedPesewas={Math.max(0, maxCreditPesewas - todayPaymentPesewas)} customerName={customerName}>
      {singlePreviewParts.map((part) => <RecordedPartRow key={part.paymentMethod} part={part} />)}
    </PayingTodayPanel>
  ) : panelKind === "split16" ? (
    <PayingTodayPanel wide={wide} totalPesewas={paidTodayPesewas} stillOwedPesewas={stillOwedAfterTodayPesewas} customerName={customerName}>
      {paidOnly(splitParts).map((part) => (
        <div key={`${part.paymentMethod}-${part.amountPesewas}`} className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 font-name">
          <span>{t(`credit.method.${part.paymentMethod}`)}</span>
          <span data-paying-today-amount="" className="shrink-0 whitespace-nowrap font-amount tabular-nums">{formatGhs(part.amountPesewas)}</span>
        </div>
      ))}
    </PayingTodayPanel>
  ) : null;
  // Wide D10: tile labels are 17px; helper lines are text-helper (rules_global.wide_v2).
  const amountMissing = !(Number.isSafeInteger(installmentPesewas) && installmentPesewas > 0);
  const saveButton = (
    <PosPrimaryButton type="button" disabled={saving || !planReady} aria-describedby={amountMissing ? "save-plan-why" : undefined} className={wide ? "min-h-14 w-full" : "h-14"} onClick={() => void savePlan()}>{saving ? t("credit.saving") : t("credit.savePlan")}</PosPrimaryButton>
  );
  // The reason line goes in PosBottomRow's reason slot on the phone (under Save plan, never under Back).
  const saveHint = amountMissing ? <p id="save-plan-why" data-save-hint="" className="mt-1 text-center text-helper font-body text-[#475569]">{t("expense.enterAmountHint")}</p> : null;
  const notices = (
    <>
      {boxError && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{boxError}</p>}
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={saving} onTryAgain={() => void savePlan(true)} />
    </>
  );

  const form = (
    <>
      {/* Wiring 18 "Reason on 18": the reason carried from 18 (typed, the items or the 53 note), read-only; no row when empty. */}
      {reasonOn19 && (wide ? <div className="col-span-2"><ReasonForRow text={reasonOn19} /></div> : <ReasonForRow text={reasonOn19} />)}
      {wide ? <div className="col-span-2"><OwedRow amountPesewas={maxCreditPesewas} /></div> : <OwedRow amountPesewas={maxCreditPesewas} />}
      <label className={wide ? "col-span-2 block" : "block"}>
        <span className="mb-1 block text-lg font-name">{t("credit.howMuchEachTime")}</span>
        <MoneyField
            label={t("credit.howMuchEachTime")}
            boxClassName="min-h-16 rounded-2xl border border-slate-500 px-4"
            textClassName="text-2xl font-input sm:text-3xl"
            value={installmentAmount}
            onValue={(nextValue) => {
              const nextPesewas = toPesewas(nextValue);
              const capped = Number.isSafeInteger(nextPesewas) && nextPesewas > maxInstallmentPesewas;
              const shown = capped ? maxInstallmentAmount : nextValue;
              setInstallmentAmount(shown);
              onUpdateParams?.({ installmentAmount: shown });
              setInstallmentCapped(capped);
              setError("");
            }}
            aria-describedby="installment-amount-limit"
          />
        <span id="installment-amount-limit" className="mt-1 block text-helper font-body text-[#475569]">
          {t("credit.installmentMaximum", { amount: formatGhs(maxInstallmentPesewas) })}
        </span>
        {/* Decided 16 Nov 2026: the capped notice is live under the field (not in the box) and goes as
            soon as the amount is changed to one within the maximum. */}
        {installmentCappedShown && (
          <span role="status" data-installment-capped="" className={`mt-1 block px-4 py-3 text-[17px] font-body ${AMBER_NOTICE} ${AMBER_NOTICE_TEXT}`}>{t("credit.installmentCapped")}</span>
        )}
      </label>
      <fieldset className={wide ? "col-span-2" : undefined}>
        <legend className="mb-1 text-lg font-name">{t("credit.howOften")}</legend>
        <div className="grid grid-cols-3 gap-2">
          {PAYMENT_FREQUENCIES.map((option) => (
            <ChoiceChip key={option.value} selected={frequency === option.value} onClick={() => selectFrequency(option.value)} className="min-h-14 text-[17px]">
              {t(`credit.frequency.${option.value}`)}
            </ChoiceChip>
          ))}
        </div>
      </fieldset>
      <fieldset className={wide ? "col-span-2" : undefined}>
        <legend className="mb-1 text-lg font-name">{t("credit.firstPayment")}</legend>
        {/* Wide: Next cycle ({frequency}) gets two thirds, so its 17px label stays on one line at 1024px. */}
        <div className={wide ? "grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2" : "grid grid-cols-2 gap-2"}>
          <ChoiceChip
            selected={startToday}
            aria-describedby={alreadyPaidPesewas > 0 ? "first-payment-today-why" : undefined}
            disabled={paymentAlreadyMadeToday || alreadyPaidPesewas > 0}
            onClick={() => {
              if (paymentAlreadyMadeToday || alreadyPaidPesewas > 0) return;
              setStartToday(true);
              setTodayPaymentTyped(false);
              const nextDate = getNextCycleDate(today, frequency);
              setNextDueDate(nextDate);
              const draftUpdates = { startToday: true, nextDueDate: nextDate };
              if (installmentPesewas > maxStartTodayInstallmentPesewas) {
                const cappedAmount = (Math.max(0, maxStartTodayInstallmentPesewas) / 100).toFixed(2);
                setInstallmentAmount(cappedAmount);
                draftUpdates.installmentAmount = cappedAmount;
              }
              onUpdateParams?.(draftUpdates);
            }}
            className="min-h-14"
          >
            {t("credit.today")}
          </ChoiceChip>
          <ChoiceChip selected={!startToday} disabled={hasReceivedMomo} onClick={() => {
            // Received MoMo is locked: Next cycle would drop it, so it is not offered then.
            if (hasReceivedMomo) return;
            setStartToday(false);
            setTodayPaymentTyped(false);
            const nextDate = getNextCycleDate(today, frequency);
            setNextDueDate(nextDate);
            const draftUpdates = { startToday: false, nextDueDate: nextDate };
            // Amount paid today counts as 0 on Next cycle: a payment recorded on 27 is discarded.
            if (!paymentAlreadyMadeToday && (params.firstPaymentParts !== undefined || params.splitParts !== undefined)) {
              setPaymentMethod("cash");
              Object.assign(draftUpdates, { firstPaymentParts: undefined, splitParts: undefined, splitTotalPesewas: undefined, paymentMethod: "cash" });
            }
            onUpdateParams?.(draftUpdates);
          }} className="min-h-14 text-[17px]">{t("credit.nextCycle", { frequency: t(`credit.frequency.${frequency}`) })}</ChoiceChip>
        </div>
        {alreadyPaidPesewas > 0 && <p id="first-payment-today-why" data-first-payment-why="" className="mt-1 text-helper font-body text-[#475569]">{t("credit.alreadyPaidToday", { amount: formatGhs(alreadyPaidPesewas) })}</p>}
      </fieldset>
      {startToday && !paymentAlreadyMadeToday && (
        <label className="block">
          <span className="mb-1 block text-lg font-name">{t("credit.amountPaidToday")}</span>
            <MoneyField
              label={t("credit.amountPaidToday")}
              boxClassName={`min-h-14 rounded-2xl border px-4 ${recordedParts.length > 0 ? DISABLED_LOOK : todayAmountError ? "border-status-red-800" : "border-slate-500"}`}
              textClassName="text-xl font-input disabled:cursor-not-allowed"
              {...fieldErrorProps(Boolean(todayAmountError), "today-payment-error", "today-payment-limit")}
              value={todayPaymentInput}
              disabled={recordedParts.length > 0}
              onValue={(value) => {
                setTodayPaymentAmount(value);
                // Kept in the route params, so Menu > Settings > Back > Close menu restores it.
                onUpdateParams?.({ todayPaymentAmount: value });
                setTodayPaymentTyped(true);
                setError("");
              }}
            />
          <span id="today-payment-limit" data-field-reason={recordedParts.length > 0 ? "" : undefined} className="mt-1 block text-helper font-body text-[#475569]">
            {recordedParts.length > 0
              ? t("credit.alreadyPaidToday", { amount: formatGhs(getPaidPaymentPesewas(recordedParts)) })
              : t("credit.paymentTodayMaximum", { amount: formatGhs(maxCreditPesewas) })}
          </span>
          {todayAmountError && (
            <span id="today-payment-error" role="alert" className="mt-1 block text-[17px] font-name text-status-red-900">{todayAmountError}</span>
          )}
        </label>
      )}
      <label className="block">
        <span className="mb-1 block text-lg font-name">{t("credit.nextPaymentDate")}</span>
        <DateField min={dayAfter(today)} value={nextDueDate} {...fieldErrorProps(!dateValid, "next-due-date-error")} onChange={(event) => { setNextDueDate(event.target.value); setError(""); onUpdateParams?.({ nextDueDate: event.target.value }); }} className="h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg font-input" />
        {!dateValid && <span id="next-due-date-error" role="alert" className="mt-1 block text-[17px] font-name text-status-red-900">{t("credit.invalidDueDate")}</span>}
      </label>
      {/* Wide: with the parts recorded, the panel is the only content here and it sits under the
          form, so the empty group is left out of the form. */}
      {startToday && !paymentAlreadyMadeToday && !(wide && recordedParts.length > 0 && splitParts.length === 0) && (
        <fieldset className={wide ? "col-span-2" : undefined}>
          <legend className={wide ? "mb-1 text-lg font-name" : "mb-1 text-[17px] font-name"}>{t("credit.firstPaymentMethod")}</legend>
          {recordedParts.length > 0 && splitParts.length === 0 ? payingToday : (
            <>
            <div className="grid grid-cols-3 gap-2">
              {["cash", "momo"].map((method) => (
                <ChoiceChip
                  key={method}
                  selected={paymentMethod === method}
                  onClick={() => {
                    choosePaymentMethod(method);
                  }}
                  className={wide ? "gap-2 text-[17px]" : "text-[17px]"}
                >
                  {/* rules_global.icons: on wide each choice shows its icon with the label (the name stays the label). */}
                  {wide && (method === "cash" ? <Banknote size={20} className="shrink-0" aria-hidden="true" /> : <Smartphone size={20} className="shrink-0" aria-hidden="true" />)}
                  {t(`credit.method.${method}`)}
                </ChoiceChip>
              ))}
              {/* split_payment_look (21 Nov 2026): the add look with the joined cash + phone icons and the
                  label; chosen, it keeps the dashed border with the green fill of the tiles beside it. The
                  corners are 14px like the Cash and MoMo choice chips beside it (selected_states, 25 Nov 2026). */}
              <AddButton
                plus={false}
                pressed={paymentMethod === "split"}
                aria-label={t("split.title")}
                data-split-19=""
                onClick={() => choosePaymentMethod("split")}
                className={wide
                  ? "relative min-h-12! flex-col gap-0.5! overflow-hidden rounded-[14px]! px-1! py-1! text-[17px]!"
                  : "relative min-h-12! flex-col gap-0.5! overflow-hidden rounded-[14px]! px-1! py-1! text-[17px]!"}
              >
                <SplitIcons size={16} />
                <span className="w-full min-w-0 text-center leading-tight [overflow-wrap:anywhere]">{t("split.title")}</span>
              </AddButton>
            </div>
            {!wide && (panelKind === "single" || (panelKind === "recorded" && splitParts.length > 0)) && payingToday}
            </>
          )}
        </fieldset>
      )}
      {!wide && panelKind === "split16" && payingToday}
    </>
  );

  if (wide) {
    // Wide 19: the one 640px task column (wide_v2, W3, 23 Dec 2026: no summary column that stays empty under
    // Owed). For, Owed and How much each time? take the full width (owner, 25 Dec 2026), the other fields are paired
    // in the phone's order, and the one Paying today panel ends the form; Save plan is in the action bar.
    return (
      <PosPage className="flex flex-col gap-4">
        <ScreenHeader title={t("credit.aLittleAtATime")} onBack={onBack} />
        <div data-d10="" className="flex min-w-0 flex-col gap-4">
          <div data-d10-form="" className="grid min-w-0 grid-cols-2 content-start gap-x-4 gap-y-4">{form}</div>
          <div data-d10-summary="" className="flex min-w-0 flex-col gap-3 empty:hidden">
            {payingToday}
            {notices}
          </div>
        </div>
        <PosActionBar reason={saveHint}>{saveButton}</PosActionBar>
        {largeAmount.dialog}
      </PosPage>
    );
  }

  return (
    <PosPage className={`flex flex-col gap-3 ${BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("credit.aLittleAtATime")} />
      {form}
      {notices}
      <PosBottomRow onBack={onBack} reason={saveHint}>{saveButton}</PosBottomRow>
      {largeAmount.dialog}
    </PosPage>
  );
}

// The credit sale receipt text, or null when the record cannot give one (31 still shows, saved).
function buildCreditReceiptText(result, shopName) {
  if (!isReceiptTemplatesEnabled() || !result?.saleTransaction) return null;
  try {
    return buildCreditSaleReceipt(result, shopName);
  } catch (receiptError) {
    console.error("Could not build the credit sale receipt.", receiptError);
    return null;
  }
}

// 31 (wiring "No reminder button on 31", 14 Nov 2026): no WhatsApp reminder and no contact
// buttons. Reminders live on 29/43, Home's Collect first tile and the Owed list; a number is added
// through Edit contact on 29/43. The saved number is still read so Send receipt opens that chat;
// without a valid number (saved_credit_layout, 25 Nov 2026) the dashed add-phone button replaces it.
function CreditSaved({ params, onHome, onNavigate, onSaveCustomerContact, shopName }) {
  const result = params.creditResult;
  const savedCustomer = useLiveQuery(async () => {
    const customerId = result?.customerId ?? params.customer?.id;
    return customerId ? db.customers.get(customerId) : null;
  }, [result?.customerId, params.customer?.id], null);
  const { phone, hasPhone, setAddedContact } = useSavedCreditPhone(savedCustomer?.phone ?? result?.phone ?? params.customer?.phone ?? "");
  const customerName = result?.customerName ?? params.customer?.name ?? "";
  const customerId = savedCustomer?.id ?? result?.customerId ?? params.customer?.id ?? "";
  const contact = { customerId, id: customerId, name: customerName, phone, ghanaCardNumber: savedCustomer?.ghanaCardNumber ?? params.customer?.ghanaCardNumber ?? "" };
  const shownName = displayName(customerName);
  const totalDebtPesewas = result?.totalDebtPesewas ?? 0;
  // Send receipt and Copy receipt show only with VITE_ENABLE_POS_RECEIPTS on (FEATURE_FLAGS.SHOW_POS_RECEIPTS).
  const receiptsOn = isReceiptTemplatesEnabled();
  const receiptText = buildCreditReceiptText(result, shopName);
  const wide = Boolean(useTaskColumn());
  const details = result?.debtId ? <PosSecondaryButton type="button" className="w-full" onClick={() => onNavigate("DebtorDetail", { debtId: result.debtId, customerName })}>{t("credit.seeDetails", { name: shownName })}</PosSecondaryButton> : null;
  const done = <PosPrimaryButton type="button" onClick={onHome} className="mt-auto h-14 text-2xl">{t("credit.done")}</PosPrimaryButton>;
  const invoice = <InvoiceButton saleId={result?.saleTransaction?.id} invoiceNo={result?.saleTransaction?.invoice_no} fullWidth={!wide} className="self-center" />;
  const receipts = Boolean(receiptsOn && receiptText);
  return (
    <PosPage className={`${wide ? "" : RESULT_BAR_PAGE} flex flex-col gap-2`}>
      <SavedCreditSummary
        name={shownName}
        owesPesewas={totalDebtPesewas}
        subline={t("credit.thisSaleLine", { amount: formatGhs(result?.amountPesewas ?? params.amountPesewas ?? 0) })}
        beforePesewas={result?.previousDebtPesewas ?? 0}
        addedLabel={t("credit.thisSaleRow")}
        addedPesewas={result?.addedDebtPesewas ?? 0}
        paidPesewas={result?.initialPaymentPesewas ?? 0}
        parts={result?.initialPaymentParts}
        fallbackMethod={result?.saleTransaction?.payment_method}
        planLine={params.installmentPlan?.isInstallmentPlan ? params.payBackLabel ?? null : null}
      />
      {/* Wide D11 on the WIDE BUTTON GRID: Send, Copy and Invoice in one row, the offline line full width under it;
          + Add phone number and See details in the next; Done centred in the footer. */}
      {/* saved_credit_layout (25 Nov 2026, polish 6): Send receipt is always there. Without a phone
          openWhatsApp opens WhatsApp's contact chooser (share sheet), as on a cash or MoMo sale; the dashed
          add-phone button sits under it. */}
      {receipts && (
        <SavedCreditReceiptActions
          text={receiptText}
          pdf={<PdfReceiptButton sale={creditSaleReceiptFields(result, shopName)} />}
          phone={phone}
          hasPhone={hasPhone}
          customer={contact}
          onSaveCustomerContact={onSaveCustomerContact}
          onSaved={setAddedContact}
          wide={wide}
          invoice={invoice}
          details={wide ? details : null}
        />
      )}
      {wide ? (
        <>
          {!receipts && <div data-button-row="">{invoice}{details}</div>}
          <PosActionBar grid>{done}</PosActionBar>
        </>
      ) : <>{!receipts && invoice}{details}<PosResultBar>{done}</PosResultBar></>}
    </PosPage>
  );
}

export default function CreditScreens({ route, params, onBack, onNavigate, onUpdateParams, onReturnToSplit, onSaveCredit, onSaveCustomerContact, onHome, shopName, saveLoaders }) {
  if (route === "WhoOwesYou") return <WhoOwesYou params={params} onBack={onBack} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />;
  if (route === "NewPerson") return <NewPerson params={params} onBack={onBack} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />;
  if (route === "WhenWillTheyPay") return <WhenWillTheyPay params={params} onBack={onBack} onNavigate={onNavigate} onUpdateParams={onUpdateParams} onReturnToSplit={onReturnToSplit} onSaveCredit={onSaveCredit} />;
  if (route === "ALittleAtATime") return <ALittleAtATime params={params} onBack={onBack} onNavigate={onNavigate} onUpdateParams={onUpdateParams} onReturnToSplit={onReturnToSplit} onSaveCredit={onSaveCredit} saveLoaders={saveLoaders} />;
  if (route === "CreditSaved") return <CreditSaved params={params} onHome={onHome} onNavigate={onNavigate} onSaveCustomerContact={onSaveCustomerContact} shopName={shopName} />;
  return null;
}
