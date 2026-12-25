import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Banknote, Smartphone, Wallet } from "lucide-react";
import { db } from "../db/db.js";
import { displayName } from "../lib/displayName.js";
import { formatDate } from "../lib/formatDate.js";
import { formatGhs, toPesewas } from "../lib/money.js";
import { useCan } from "../sync/role.js";
import { localDateString } from "../utils/installments.js";
import { getSupplierBalances, orderSuppliersByRecentUse, orderSuppliersByUrgency, SUPPLIER_CATEGORIES } from "../utils/suppliers.js";
import { FieldHint } from "./AuthForm.jsx";
import { NoteInput, PhoneInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import MoneyField from "./MoneyField.jsx";
import { PartyCard, callHrefFor } from "./PartyCard.jsx";
import { AddButton, BOTTOM_ROW_PAGE, ChoiceChip, PosActionBar, PosBottomRow, PosPage, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";
import { useLayoutContext } from "./layout.js";
import { SECONDARY_DISABLED, SECONDARY_TINT, SHEET_EDGE, SOFT_TILE } from "./softTile.js";
import { findDuplicatePerson } from "./duplicatePerson.js";
import DuplicatePersonQuestion from "./DuplicatePersonQuestion.jsx";
import SupplierEditor from "./SupplierEditor.jsx";
import { PhoneFieldMessage, phoneInputProps, usePhoneCheck } from "./PhoneField.jsx";
import { CardTitle, ScreenHeader, SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import DateField from "./DateField.jsx";
import { tidyPersonName } from "../lib/personName.js";

const CATEGORY_LABELS = Object.freeze({
  stock: "expense.category.stock",
  transport: "expense.category.transport",
  rent: "expense.category.rent",
  utilities: "expense.category.utilities",
  refund: "expense.category.refund",
  other: "expense.category.other"
});

// Every supplier, with what the owner owes them now (0 when nothing is open).
function suppliersWithBalances(suppliers, transactions) {
  let open = [];
  try {
    open = getSupplierBalances(transactions, suppliers);
  } catch (error) {
    console.error("Could not work out what is owed to suppliers.", error);
  }
  const owed = new Map(open.map((supplier) => [supplier.id, supplier.balancePesewas]));
  return suppliers.map((supplier) => ({ ...supplier, balancePesewas: owed.get(supplier.id) ?? 0 }));
}

// Wiring 44/45/46 "Paid with": Cash or MoMo, Cash by default, each with its icon (wide_layout icons
// rule). One control for the three screens; the choice is stored as paidWith.
export function PaidWithChoice({ value, onChange }) {
  return (
    <fieldset data-paid-with="">
      <legend className="mb-1 text-lg font-name">{t("expense.paidWith")}</legend>
      <div className="grid grid-cols-2 gap-2">
        {[["cash", Banknote, "credit.method.cash"], ["momo", Smartphone, "credit.method.momo"]].map(([method, Icon, label]) => (
          <ChoiceChip
            key={method}
            selected={value === method}
            onClick={() => onChange(method)}
            className="min-h-[56px] gap-2 whitespace-nowrap px-2 text-xl"
          >
            <Icon size={22} aria-hidden="true" />{t(label)}
          </ChoiceChip>
        ))}
      </div>
    </fieldset>
  );
}

// No word in the box (C2b): only the grey 0.00. `label` is the field's accessible name.
function AmountInput({ label, value, onChange, ...fieldProps }) {
  return (
    // 48px at least: at 340px the amount's own line is under 29px (styles.css, 7vw), 47px with the padding.
    <label data-field-box="" className="flex min-h-12 flex-col justify-center rounded-[18px] border border-slate-500 bg-white px-3 py-2">
      <MoneyField {...fieldProps} label={label} value={value} onValue={onChange} textClassName="text-3xl font-input" />
    </label>
  );
}

export function SpentMoney({ params = {}, onBack, onNavigate, onUpdateParams, onSave }) {
  // draft_survives_trip_away: the amount, category and note are also kept in the route params, so
  // No > 45 > Back shows them again. Save and Home start empty.
  const [amount, setAmount] = useState(params.expenseAmount ?? "");
  const [category, setCategory] = useState(params.expenseCategory ?? "stock");
  const [note, setNote] = useState(params.expenseNote ?? "");
  const [paidWith, setPaidWith] = useState(params.expensePaidWith === "momo" ? "momo" : "cash");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  const amountPesewas = toPesewas(amount);
  // rules_global.form_errors: shown after No with a problem, gone as soon as it is fixed.
  const formErrors = useFormErrors([
    ["amount", Number.isSafeInteger(amountPesewas) && amountPesewas > 0 ? "" : t("expense.enterAmount")],
    ["category", category === "stock" ? "" : t("expense.creditStockOnly")]
  ]);

  function continueToSupplierScreen() {
    setError("");
    if (!formErrors.check()) return;
    // 45's own draft kept from a Back comes back while the amount is the same (routes keptDrafts).
    onNavigate("StockOnCredit", { amountPesewas, category, note, ...(params.keptDrafts && { keptDrafts: params.keptDrafts }) });
  }

  async function save() {
    if (saving || !Number.isSafeInteger(amountPesewas) || amountPesewas <= 0) return;
    setSaving(true);
    setError("");
    formErrors.clear();
    try {
      await onSave({ amountPesewas, paidAmountPesewas: amountPesewas, category, note, paidWith });
    } catch (saveError) {
      console.error("Could not save this expense.", saveError);
      setError(t("expense.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  // rules_global.back_button.bottom_rule: on the phone Back is in the bottom row beside Save, its reason line under
  // Save; wide as before.
  const { wide } = useLayoutContext();
  const noAmount = !Number.isSafeInteger(amountPesewas) || amountPesewas <= 0;
  const saveButton = (
    <PosPrimaryButton type="button" onClick={() => void save()} disabled={saving || noAmount} aria-describedby={!saving && noAmount ? "expense-save-why" : undefined} className={wide ? "" : "h-14 min-h-0"}>
      {saving ? t("expense.saving") : t("expense.save")}
    </PosPrimaryButton>
  );
  const hint = noAmount && <p id="expense-save-why" data-save-hint="" className="text-center text-helper font-body text-[#475569]">{t("expense.enterAmountHint")}</p>;

  return (
    <PosPage className={`flex max-w-2xl flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("expense.title")} onBack={wide ? onBack : undefined} />
      <AmountInput label={t("expense.amount")} {...fieldErrorProps(formErrors.field === "amount", "expense-error")} value={amount} onChange={(value) => {
        // Wiring rules_global.amount_entry: the typed field follows the shared rules (AmountTextInput).
        setAmount(value);
        onUpdateParams?.({ expenseAmount: value });
      }} />
      <fieldset className="space-y-2">
        <legend className="mb-1 text-lg font-name">{t("expense.whatFor")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {SUPPLIER_CATEGORIES.map((option) => (
            <ChoiceChip key={option} selected={category === option} onClick={() => { setCategory(option); onUpdateParams?.({ expenseCategory: option }); }} className="justify-start px-3 text-left">
              {t(CATEGORY_LABELS[option])}
            </ChoiceChip>
          ))}
        </div>
      </fieldset>
      <label className="block space-y-1">
        <span className="text-[17px] font-name">{t("expense.note")}</span>
        <NoteInput value={note} onChange={(event) => { setNote(event.target.value); onUpdateParams?.({ expenseNote: event.target.value }); }} className="min-h-12 w-full rounded-xl border border-slate-500 px-3" />
      </label>
      <fieldset>
        <legend className="mb-1 text-lg font-name">{t("expense.paidAllNow")}</legend>
        <div className="grid grid-cols-2 gap-2">
          <ChoiceChip selected className="min-h-[60px] text-xl">
            {t("expense.yes")}
          </ChoiceChip>
          <ChoiceChip selected={false} onClick={continueToSupplierScreen} className="min-h-[60px] text-xl">
            {t("expense.no")}
          </ChoiceChip>
        </div>
      </fieldset>
      {/* Wiring 44: Paid with under Paid all now?, for Yes (Save). No asks it on 45 or at Pay on 46. */}
      <PaidWithChoice value={paidWith} onChange={(method) => { setPaidWith(method); onUpdateParams?.({ expensePaidWith: method }); }} />
      {(formErrors.message || error) && <p id={formErrors.message ? "expense-error" : undefined} role="alert" className="rounded-xl bg-status-red-100 p-3 font-name text-status-red-950">{formErrors.message || error}</p>}
      {wide ? <PosActionBar reason={hint}>{saveButton}</PosActionBar> : <PosBottomRow onBack={onBack} reason={hint || null}>{saveButton}</PosBottomRow>}
    </PosPage>
  );
}

// 45: a supplier row in the "Who do you owe?" picker (role radio, 60px, circle on the left).
function SupplierRadio({ checked, onSelect, children, ...rest }) {
  // Soft look (run 3): a supplier row is a card row, the 1px #E2E8F0 hairline; chosen it keeps its fill and the
  // 2px dark-green border with the filled radio.
  const tone = checked ? "border-2 border-primary bg-light-icon" : "border border-edge bg-white";
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={onSelect} {...rest} className={`flex min-h-[60px] w-full min-w-0 items-center gap-3 rounded-[14px] border-solid px-3.5 py-2 text-left text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${tone}`}>
      {children}
    </button>
  );
}

export function StockOnCredit({ params, onBack, onUpdateParams, onSaveExpense }) {
  // 45: the most recently used suppliers come first (undefined while loading).
  const suppliers = useLiveQuery(async () => {
    const [records, linked] = await Promise.all([db.suppliers.toArray(), db.transactions.where("supplierId").above("").toArray()]);
    return orderSuppliersByRecentUse(suppliersWithBalances(records, linked), linked);
  }, [], undefined);
  const amountPesewas = Number.isSafeInteger(params?.amountPesewas) ? params.amountPesewas : 0;
  // draft_survives_trip_away: Paid now, the supplier (chosen or typed) and the pay-by date are also
  // kept in the route params (stock*), and Back to 44 and No again brings them back.
  const [paidAmount, setPaidAmount] = useState(params?.stockPaidNow ?? "0");
  const [supplierId, setSupplierId] = useState(params?.stockSupplierId ?? "");
  const [newSupplier, setNewSupplier] = useState(params?.stockNewSupplier === true);
  const [showAll, setShowAll] = useState(false);
  const [supplierName, setSupplierName] = useState(params?.stockSupplierName ?? "");
  const [supplierPhone, setSupplierPhone] = useState(params?.stockSupplierPhone ?? "");
  // Phone (optional) is checked on leaving the field and on Save; its message is under the field.
  const phoneCheck = usePhoneCheck(supplierPhone);
  const [payBy, setPayBy] = useState(params?.stockPayBy ?? "");
  // Wiring 45: Paid with for the part paid now, asked only when Paid now is above zero.
  const [paidWith, setPaidWith] = useState(params?.stockPaidWith === "momo" ? "momo" : "cash");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  const paidPesewas = toPesewas(paidAmount);
  const validPaidAmount = Number.isSafeInteger(paidPesewas) && paidPesewas >= 0 && paidPesewas <= amountPesewas;
  const owedPesewas = Math.max(0, amountPesewas - (Number.isSafeInteger(paidPesewas) ? paidPesewas : 0));
  // With no suppliers yet, "+ New supplier" is the only row and is already chosen.
  const noSuppliers = Array.isArray(suppliers) && suppliers.length === 0;
  const isNew = newSupplier || noSuppliers;
  const listed = suppliers ?? [];
  const visible = showAll || listed.length <= 4 ? listed : listed.slice(0, 4);
  // rules_global.form_errors: shown after Save with a problem, gone as soon as it is fixed (a supplier
  // chosen, a name typed, or nothing left owed).
  const formErrors = useFormErrors([
    ["supplier", owedPesewas > 0 && !isNew && !supplierId ? t("expense.supplierRequired") : ""],
    ["supplierName", owedPesewas > 0 && isNew && !supplierName.trim() ? t("expense.supplierNameRequired") : ""]
  ]);

  // rules_global.duplicate_person: a new supplier with the name or phone of a known one (owed 0 too)
  // is asked about under the field; Save waits for the answer. "Use this person" picks that supplier;
  // a phone match saved as new has another name, a name match must be renamed (kept by name).
  const [keptAsNew, setKeptAsNew] = useState("");
  const useThisPerson = useRef(null);
  const nameInput = useRef(null);
  const duplicate = isNew ? findDuplicatePerson(listed, { name: supplierName, phone: supplierPhone }) : null;
  const duplicateKey = duplicate ? `${duplicate.by}:${duplicate.person.id}` : "";
  const renaming = Boolean(duplicate && keptAsNew === duplicateKey && duplicate.by === "name");
  const unresolved = Boolean(duplicate && keptAsNew !== duplicateKey) || renaming;
  const question = unresolved ? (
    <DuplicatePersonQuestion
      match={duplicate}
      supplier
      renaming={renaming}
      buttonRef={useThisPerson}
      onUse={() => chooseSupplier(duplicate.person.id)}
      onNew={() => { setKeptAsNew(duplicateKey); if (duplicate.by === "name") setTimeout(() => nameInput.current?.focus(), 0); }}
    />
  ) : null;

  function chooseSupplier(id) {
    // The new supplier fields are hidden, but what was typed in them is kept until Save.
    setNewSupplier(false);
    setSupplierId(id);
    onUpdateParams?.({ stockNewSupplier: false, stockSupplierId: id });
  }

  async function save() {
    if (saving || !Number.isSafeInteger(paidPesewas) || paidPesewas < 0 || paidPesewas > amountPesewas) return;
    setError("");
    // The new supplier's phone counts only while its fields are shown (something owed, + New supplier).
    const phoneOk = !(owedPesewas > 0 && isNew) || phoneCheck.check();
    if (!formErrors.check() || !phoneOk) return;
    if (owedPesewas > 0 && unresolved) {
      (renaming ? nameInput : useThisPerson).current?.focus();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSaveExpense({
        amountPesewas,
        paidAmountPesewas: paidPesewas,
        category: "stock",
        note: params?.note ?? "",
        supplierId: isNew ? undefined : supplierId || undefined,
        newSupplier: isNew ? { name: tidyPersonName(supplierName), phone: supplierPhone } : undefined,
        payBy,
        ...(paidPesewas > 0 && { paidWith })
      });
    } catch (saveError) {
      console.error("Could not save the stock purchase.", saveError);
      setError(t("expense.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  // form_fields: flat fields on the page, no bordered card around each question; the totals are the soft tile.
  const card = "";
  const field = "h-[52px] w-full min-w-0 rounded-[14px] border border-slate-500 bg-white px-3.5 text-lg font-input text-[#0F172A]";
  // rules_global.back_button.bottom_rule: on the phone Back is in the bottom row beside Save, its reason line under
  // Save; wide as before.
  const { wide } = useLayoutContext();
  const noAmount = !Number.isSafeInteger(amountPesewas) || amountPesewas <= 0;
  const saveButton = (
    <PosPrimaryButton type="button" onClick={() => void save()} disabled={saving || noAmount || !validPaidAmount} aria-describedby={saving ? undefined : !validPaidAmount ? "stock-paid-error" : noAmount ? "stock-credit-why" : undefined} className={wide ? "" : "h-14 min-h-0"}>
      {saving ? t("expense.saving") : t("expense.save")}
    </PosPrimaryButton>
  );
  const hint = !saving && validPaidAmount && noAmount && <p id="stock-credit-why" data-save-hint="" className="text-center text-helper font-body text-[#475569]">{t("expense.enterAmountHint")}</p>;

  return (
    <PosPage className={`flex max-w-2xl flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("expense.stockTitle")} onBack={wide ? onBack : undefined} />
      <section data-card="totals" className={`flex flex-col gap-2 ${SOFT_TILE} p-4`}>
        <div className="flex items-center justify-between gap-3 text-[17px]"><span>{t("expense.stockTotal")}</span><strong className="whitespace-nowrap text-xl font-amount">{formatGhs(amountPesewas ?? 0)}</strong></div>
        <div className="flex items-center justify-between gap-3 text-[17px]"><span>{t("expense.stillOwed")}</span><strong data-still-owed="" className={`whitespace-nowrap text-xl font-amount ${owedPesewas > 0 ? "text-[#0F172A]" : "text-status-green-900"}`}>{formatGhs(owedPesewas)}</strong></div>
      </section>
      <section data-card="paid-now" className={card}>
        <label className="block">
          <span className="mb-1.5 block text-[17px] font-name">{t("expense.paidNow")}</span>
          <MoneyField label={t("expense.paidNow")} value={paidAmount} onValue={(value) => { setPaidAmount(value); onUpdateParams?.({ stockPaidNow: value }); }} {...fieldErrorProps(!validPaidAmount, "stock-paid-error")} boxClassName="h-14 rounded-[14px] border border-slate-500 bg-white px-3.5" textClassName="text-2xl font-input" />
        </label>
      </section>
      {validPaidAmount && paidPesewas > 0 && (
        <section data-card="paid-with" className={card}>
          <PaidWithChoice value={paidWith} onChange={(method) => { setPaidWith(method); onUpdateParams?.({ stockPaidWith: method }); }} />
        </section>
      )}
      {!validPaidAmount && <p id="stock-paid-error" role="alert" className="rounded-xl bg-status-red-100 p-3 font-name text-status-red-950">{t("expense.paidAmountTooHigh")}</p>}
      {owedPesewas > 0 && (
        <>
          <section data-card="supplier" className={`flex flex-col gap-2.5 ${card}`}>
            <CardTitle as="h2" id="who-do-you-owe">{t("expense.whoDoYouOwe")}</CardTitle>
            <div role="radiogroup" aria-labelledby="who-do-you-owe" className="flex flex-col gap-2">
              {visible.map((supplier) => {
                const checked = !isNew && supplierId === supplier.id;
                return (
                  <SupplierRadio key={supplier.id} data-supplier-id={supplier.id} checked={checked} onSelect={() => chooseSupplier(supplier.id)}>
                    <span aria-hidden="true" data-radio-dot="" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${checked ? "border-primary" : "border-slate-500"}`}>
                      {checked && <span data-dot="" className="h-3 w-3 rounded-full bg-primary" />}
                    </span>
                    <b className="min-w-0 flex-1 text-lg font-name [overflow-wrap:anywhere]">{displayName(supplier.name)}</b>
                  </SupplierRadio>
                );
              })}
              {!showAll && listed.length > 4 && (
                <PosSecondaryButton type="button" data-show-all="" onClick={() => setShowAll(true)} className="w-full">
                  {t("expense.showAllSuppliers", { count: listed.length })}
                </PosSecondaryButton>
              )}
              {/* rules_global.button_system.add_variants: "+ New supplier" is the AddButton radio variant. */}
              <AddButton role="radio" checked={isNew} data-supplier-id="new" onClick={() => { setNewSupplier(true); onUpdateParams?.({ stockNewSupplier: true }); }}>
                {t("expense.newSupplierRow")}
              </AddButton>
            </div>
            {isNew && (
              <div data-new-supplier-fields="" className="flex flex-col gap-2.5 pt-1">
                <label className="block"><span className="mb-1.5 block text-[17px] font-name text-slate-600">{t("expense.supplierName")}</span><TextInput fieldType="supplierName" ref={nameInput} autoCapitalize="words" value={supplierName} onChange={(event) => { setSupplierName(event.target.value); onUpdateParams?.({ stockSupplierName: event.target.value }); }} {...fieldErrorProps(formErrors.field === "supplierName", "stock-credit-error")} className={field} /></label>
                {duplicate?.by === "name" && question}
                <label className="block"><span className="mb-1.5 block text-[17px] font-name text-slate-600">{t("expense.supplierPhone")}</span><PhoneInput value={supplierPhone} onChange={(event) => { setSupplierPhone(event.target.value); onUpdateParams?.({ stockSupplierPhone: event.target.value }); }} {...phoneInputProps(phoneCheck, "new-supplier-phone-message")} className={phoneCheck.showError ? field.replace("border-slate-500", "border-status-red-900") : field} /><PhoneFieldMessage id="new-supplier-phone-message" check={phoneCheck} /></label>
                {duplicate?.by === "phone" && question}
              </div>
            )}
          </section>
          <section data-card="pay-by" className={card}>
            <label className="block"><span className="mb-1.5 block text-[17px] font-name">{t("expense.payBy")}</span><DateField min={localDateString()} value={payBy} onChange={(event) => { setPayBy(event.target.value); onUpdateParams?.({ stockPayBy: event.target.value }); }} className={field} /></label>
          </section>
        </>
      )}
      {(formErrors.message || error) && <p id={formErrors.message ? "stock-credit-error" : undefined} role="alert" className="rounded-xl bg-status-red-100 p-3 font-name text-status-red-950">{formErrors.message || error}</p>}
      {wide ? <PosActionBar reason={hint}>{saveButton}</PosActionBar> : <PosBottomRow onBack={onBack} reason={hint || null}>{saveButton}</PosBottomRow>}
    </PosPage>
  );
}


export function YouOweSuppliers({ onBack, onNavigate, onPay, onSaveSupplier = null }) {
  const receivesStock = useCan("receive_stock");
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [editing, setEditing] = useState(null);
  const wideDialog = useWideDialogs();
  const layout = useLayoutContext();
  const [amount, setAmount] = useState("");
  // Wiring 44 rule: Pay on 46 records Cash or MoMo (default Cash) for money owed from a No on 44.
  const [paidWith, setPaidWith] = useState("cash");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  // A back press closes the Pay sheet as Cancel does (not while the payment is saving).
  useBackHandler(Boolean(selectedSupplier), () => setSelectedSupplier(null));
  const today = localDateString();
  const suppliers = useLiveQuery(async () => {
    const [transactions, records] = await Promise.all([db.transactions.toArray(), db.suppliers.toArray()]);
    return getSupplierBalances(transactions, records);
  }, [], undefined);

  async function submitPayment(supplier) {
    const amountPesewas = toPesewas(amount);
    if (saving || !Number.isSafeInteger(amountPesewas) || amountPesewas <= 0 || amountPesewas > supplier.balancePesewas) return;
    setSaving(true);
    setError("");
    try {
      await onPay(supplier.id, amountPesewas, paidWith);
      setSelectedSupplier(null);
      setAmount("");
    } catch (paymentError) {
      console.error("Could not record the supplier payment.", paymentError);
      setError(t("supplier.paymentFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PosPage className="flex max-w-3xl flex-col gap-3">
      <ScreenHeader title={t("supplier.title")} onBack={onBack} />
      {!suppliers ? <p role="status">{t("supplier.loading")}</p> : suppliers.length === 0 ? (
        <>
          <p data-empty-hint="" className="text-[17px] font-body">{t("supplier.empty")}</p>
          {/* The button the line names, for whoever may use it. */}
          {receivesStock && <PosSecondaryButton type="button" data-empty-stock-arrived="" onClick={() => onNavigate("StockArrived")} className={layout.wide ? "w-full max-w-[240px]" : "w-full"}>{t("stock.arrived")}</PosSecondaryButton>}
        </>
      ) : (
        <>
          {/* D14 / 46: never amber. Wide: on the grey page with no card (as the Total owed on 32); phone: the soft grey tile. */}
          <section data-summary="suppliers" className={layout.wide ? "flex items-center justify-between gap-4 px-1" : `${SOFT_TILE} p-4 text-[#0F172A]`}>
            <div className={layout.wide ? "min-w-0" : "flex flex-1 items-baseline justify-between gap-2"}>
              <strong className={`${layout.wide ? "block text-[17px]" : "text-lg"} font-name text-[#334155]`}>{t("supplier.totalOwed")}</strong>
              <span className={`${layout.wide ? "block" : ""} text-helper font-body text-[#334155]`}>{suppliers.length === 1 ? t("supplier.countOne") : t("supplier.countMany", { count: suppliers.length })}</span>
            </div>
            <p data-supplier-total="" className={`${layout.wide ? "text-[40px]" : "mt-1 text-[28px]"} whitespace-nowrap font-amount-big leading-tight text-[#0F172A]`}>{formatGhs(suppliers.reduce((sum, supplier) => sum + supplier.balancePesewas, 0))}</p>
          </section>
          {/* supplier_pay_slot: on the phone the empty 52px Call slot is reserved only when at least one
              supplier in the list has a phone; otherwise Pay is full width. Wide keeps its rule. */}
          <LimitedList rows={orderSuppliersByUrgency(suppliers, today)} rowSelector="[data-supplier]">{(shownRows) => (
          <div data-supplier-grid="" className={`grid min-w-0 gap-3 ${layout.mode === "sidebar" ? "grid-cols-2" : "grid-cols-1"}`}>
          {shownRows.map((supplier) => {
            const name = displayName(supplier.name);
            // 46: every Pay is outlined; the tag says who is late (sweep_30b point 41: never two green buttons at once).
            const late = supplier.nextDueDate && supplier.nextDueDate < today;
            const dateText = formatDate(supplier.nextDueDate) ? t(late ? "supplier.wasDue" : "supplier.dueDate", { date: formatDate(supplier.nextDueDate) }) : "";
            return (
              <PartyCard
                key={supplier.id}
                data-supplier={supplier.name}
                name={supplier.name}
                amountPesewas={supplier.balancePesewas}
                amountSize={layout.wide ? 26 : 24}
                dueDate={supplier.nextDueDate}
                today={today}
                dateText={dateText}
                cardWide={layout.wide}
                reserveCall={layout.wide || suppliers.some((entry) => Boolean(callHrefFor(entry.phone)))}
                wording="supplier"
                onEdit={onSaveSupplier ? () => setEditing(supplier) : undefined}
                editLabel={t("supplier.editAria", { name })}
                action={{ label: t("supplier.pay"), ariaLabel: t("supplier.payAria", { name }), icon: Wallet, outlined: true, onClick: () => { setSelectedSupplier(supplier); setAmount((supplier.balancePesewas / 100).toFixed(2)); setPaidWith("cash"); setError(""); } }}
                phone={supplier.phone}
                callLabel={t("supplier.call", { name })}
              />
            );
          })}
          </div>
          )}</LimitedList>
        </>
      )}
      {editing && <SupplierEditor key={editing.id} supplier={editing} onClose={() => setEditing(null)} onSave={onSaveSupplier} />}
      {selectedSupplier && (() => {
        const payBody = (
          <>
            <SheetHeader title={t("supplier.payTitle", { name: displayName(selectedSupplier.name) })} titleId="supplier-payment-title" titleProps={{ "data-sheet-title": "supplier-pay" }} onClose={() => setSelectedSupplier(null)} closeLabel={t("collect.close")} />
            <p className="font-amount">{t("supplier.balance", { amount: formatGhs(selectedSupplier.balancePesewas) })}</p>
            <AmountInput label={t("supplier.paymentAmount")} value={amount} onChange={setAmount} />
            <PaidWithChoice value={paidWith} onChange={setPaidWith} />
            {toPesewas(amount) > selectedSupplier.balancePesewas && <FieldHint id="supplier-pay-why">{t("supplier.amountTooHigh")}</FieldHint>}
            {!saving && !(toPesewas(amount) > selectedSupplier.balancePesewas) && (!Number.isSafeInteger(toPesewas(amount)) || toPesewas(amount) <= 0) && <FieldHint id="supplier-pay-why">{t("expense.enterAmountHint")}</FieldHint>}
            {error &&<p role="alert" className="rounded-xl bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
            {/* 46 Pay sheet: Record payment (green) and Cancel (outlined) below it, both full width and 52px. */}
            <button type="button" onClick={() => void submitPayment(selectedSupplier)} aria-describedby={!saving && (toPesewas(amount) > selectedSupplier.balancePesewas || !Number.isSafeInteger(toPesewas(amount)) || toPesewas(amount) <= 0) ? "supplier-pay-why" : undefined} disabled={saving || !Number.isSafeInteger(toPesewas(amount)) || toPesewas(amount) <= 0 || toPesewas(amount) > selectedSupplier.balancePesewas} className={`flex h-[52px] w-full items-center justify-center rounded-2xl bg-primary px-4 text-lg font-button text-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}`}>
              {saving ? t("expense.saving") : t("supplier.recordPayment")}
            </button>
            <button type="button" onClick={() => setSelectedSupplier(null)} className={`flex h-[52px] w-full items-center justify-center rounded-2xl ${SECONDARY_TINT} px-4 text-lg font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>{t("expense.cancel")}</button>
          </>
        );
        // wide_layout.page_types.dialog: on wide the shared WideDialog; Escape and a scrim click are
        // Cancel, not while the payment is saving.
        if (wideDialog) {
          return (
            <WideDialog labelledBy="supplier-payment-title" onClose={() => { if (!saving) setSelectedSupplier(null); }}>
              <div className="min-w-0 space-y-3">{payBody}</div>
            </WideDialog>
          );
        }
        return (
          <section role="dialog" aria-modal="true" aria-labelledby="supplier-payment-title" className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4">
            <div className={`safe-bottom relative w-full min-w-0 max-w-md ${SHEET_EDGE} bg-white p-4 pt-5 sm:rounded-[28px] sm:border`}><SheetHandle phoneOnly /><div className="min-w-0 space-y-3">{payBody}</div></div>
          </section>
        );
      })()}
    </PosPage>
  );
}
