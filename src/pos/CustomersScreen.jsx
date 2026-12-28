import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { upsertCustomer } from "../db/customers.js";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { customerLevels } from "../lib/customerLevels.js";
import { displayName } from "../lib/displayName.js";
import { formatGhs } from "../lib/money.js";
import { hasSearchText, matchesSearch, squashSearchText } from "../lib/searchMatch.js";
import { useCan } from "../sync/role.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { NewPerson } from "./CreditScreens.jsx";
import CustomerContactEditor, { CustomerContactForm } from "./CustomerContactEditor.jsx";
import { posText as t } from "./i18n.js";
import { PHONE_LAYOUT } from "./layout.js";
import { LIST_STEP, LimitedList } from "./LimitedList.jsx";
import { LockSheet } from "./OwnerLock.jsx";
import { AddButton, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { priceLevelName } from "./priceLevelName.js";
import { ScreenHeader, SheetHeader } from "./ScreenHeader.jsx";
import SearchField from "./SearchField.jsx";
import { PriceLevelTag } from "./Strips.jsx";

// Customers (screen 94, price levels design section 13): every saved customer of the open shop, owing or not, by
// name. A row opens the one customer form: on the phone the sheet Edit contact uses, on wide layouts in the pane on
// the right. It reads and writes this phone's own database only, so it works offline.

// The customers, what each owes now (with their largest open debt, for See details) and the price levels.
async function loadList() {
  try {
    const [records, debts, levels] = await Promise.all([
      db.customers.toArray(),
      db.debts.where("status").equals("unpaid").toArray(),
      db.priceLevels.toArray()
    ]);
    const owed = new Map();
    for (const debt of debts) {
      if (!debt.customerId) continue;
      const held = owed.get(debt.customerId) ?? { pesewas: 0, debt };
      held.pesewas += debt.amountPesewas ?? 0;
      if ((debt.amountPesewas ?? 0) > (held.debt.amountPesewas ?? 0)) held.debt = debt;
      owed.set(debt.customerId, held);
    }
    const customers = records.filter((customer) => !isDeleted(customer) && customer.name)
      .sort((left, right) => left.name.localeCompare(right.name));
    return { status: "ready", customers, owed, levels };
  } catch (error) {
    console.error("Could not load the customers.", error);
    return { status: "error" };
  }
}

const LOADING = { status: "loading" };
const ERROR_BOX = "rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950";

export default function Customers({ onBack, onNavigate, onSaveCustomerContact, layout = PHONE_LAYOUT, params = {}, onUpdateParams }) {
  const wide = layout.wide;
  const seesOwed = useCan("view_owed");
  const data = useLiveQuery(loadList, [], LOADING);
  const [query, setQuery] = useState(params.customerSearch ?? "");
  // Phone: the person whose sheet is open. The person last opened, on either layout, is kept in the screen's params.
  const [open, setOpen] = useState(null);
  const paneRef = useRef(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // The person just added, so that the list shows them however far down the names they are.
  const [added, setAdded] = useState(null);
  const [saved, setSaved] = useState(null);
  const openerRef = useRef(null);
  const shownRef = useRef(params.customerShown ?? null);
  useBackHandler(adding, () => setAdding(false));
  useBackBlock(saving);

  const customers = data.customers ?? [];
  const found = hasSearchText(query) ? customers.filter((customer) => matchesSearch(query, customer.name, customer.phone)) : customers;
  const addedAt = found.findIndex((customer) => customer.id === added);
  const first = addedAt < 0 ? LIST_STEP : Math.ceil((addedAt + 1) / LIST_STEP) * LIST_STEP;
  // Wide: the pane is never empty. The person opened before, if still there, else the first by name (never the first
  // found by a search). A person just added is waited for, not replaced by the first one.
  const awaited = added !== null && added === params.customerSelected;
  const selected = customers.find((customer) => customer.id === params.customerSelected) ?? (awaited ? null : customers[0] ?? null);
  const person = wide ? selected : customers.find((customer) => customer.id === open) ?? null;
  // No customer at all: on wide the New person form is already in the pane.
  const nobody = wide && data.status === "ready" && !customers.length;
  // Kept in the params, so that neither a new first name nor a narrower window changes who is selected. A narrower
  // window goes to the list: no sheet opens by itself.
  useEffect(() => {
    if (!wide) return;
    setOpen(null);
    if (selected && selected.id !== params.customerSelected) onUpdateParams?.({ customerSelected: selected.id });
  }, [wide, selected?.id, params.customerSelected]);
  const owedBy = (customer) => (seesOwed ? data.owed?.get(customer.id)?.pesewas ?? 0 : 0);
  const tagsOf = (customer) => customerLevels(customer, data.levels).allowed.slice(1)
    .map((id) => ({ id, name: priceLevelName(data.levels.find((level) => level.id === id)) }));

  // Closing gives the focus back to what opened.
  const backToOpener = () => setTimeout(() => openerRef.current?.focus?.({ preventScroll: true }), 0);
  function openPerson(event, customer) {
    openerRef.current = event?.currentTarget ?? null;
    setSaved(null);
    onUpdateParams?.({ customerSelected: customer.id });
    if (!wide) setOpen(customer.id);
  }
  // + New person: a sheet (wide: a dialog), or the form already in the pane.
  function startNew(event) {
    if (nobody) {
      paneRef.current?.querySelector?.("[data-person-name]")?.focus();
      return;
    }
    openerRef.current = event?.currentTarget ?? null;
    setFailed(false);
    setAdding(true);
  }
  function closePerson() {
    setOpen(null);
    backToOpener();
  }
  function closeNew() {
    if (saving) return;
    setAdding(false);
    backToOpener();
  }

  function seeDetails(customer) {
    // Back from 29 or 43 comes here with the same search and as many rows.
    onUpdateParams?.({ customerSearch: query, customerShown: shownRef.current });
    onNavigate("DebtorDetail", { customerId: customer.id, customerName: customer.name, debtId: data.owed.get(customer.id).debt.id });
  }

  // New person's Save: a person already known is shown as they are; a new one is saved first.
  async function saveNew(entry, isNew) {
    const show = (id) => {
      setAdding(false);
      setQuery("");
      setAdded(id ?? null);
      setSaved(null);
      if (id) onUpdateParams?.({ customerSelected: id });
      backToOpener();
    };
    if (!isNew) {
      show(entry.id);
      return;
    }
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      show((await upsertCustomer(entry))?.id);
    } catch (error) {
      console.error("Could not save the new customer.", error);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  // See details leaves the form as closing Edit contact does: what was typed and not saved is dropped, never saved.
  // Wide: the left button of the pane's actions row, a long name cut inside it.
  const detailsButton = person && owedBy(person) > 0 && (
    <PosSecondaryButton type="button" data-see-details="" onClick={() => seeDetails(person)}
      className={wide ? "min-w-40 max-w-60 border-2! px-3 text-[17px] text-[#0F172A]!" : "min-h-12 w-full break-words px-3 text-[17px]"}>
      <span className={wide ? "min-w-0 truncate" : "min-w-0"}>{t("collect.seeDetails", { name: displayName(person.name) })}</span>
    </PosSecondaryButton>
  );

  const rows = data.status === "loading" ? <p role="status">{t("credit.loading")}</p>
    : data.status === "error" ? <p role="alert" className={ERROR_BOX}>{t("credit.loadFailed")}</p>
    : !found.length ? <p data-customers-empty="" className="text-[17px] font-body">{customers.length ? t("credit.noMatches") : t("sale.noCustomers")}</p>
    : (
      <LimitedList rows={found} first={first} start={params.customerShown ?? null} resetKey={`${squashSearchText(query)}|${added ?? ""}`} rowSelector="[data-customer-row]">{(shownRows, shown) => {
        shownRef.current = shown;
        return (
          <ul className="flex min-w-0 flex-col gap-2">
            {shownRows.map((customer) => {
              const tags = tagsOf(customer);
              const amount = owedBy(customer);
              const current = wide && customer.id === person?.id;
              return (
                <li key={customer.id} className="min-w-0">
                  <button
                    type="button"
                    data-customer-row={customer.id}
                    aria-current={current ? "true" : undefined}
                    onClick={(event) => openPerson(event, customer)}
                    className={`grid min-h-14 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-3 rounded-2xl px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${current ? "border-2 border-primary bg-light-strong" : "border border-edge bg-white"}`}
                  >
                    <span data-customer-name="" className="col-start-1 row-start-1 min-w-0 truncate text-lg font-name leading-snug text-[#0F172A]">{displayName(customer.name)}</span>
                    {tags.length > 0 && (
                      <span data-customer-tags="" className="col-span-2 row-start-2 mt-1 flex min-w-0 flex-wrap gap-1.5">
                        {tags.map((tag) => <PriceLevelTag key={tag.id} name={tag.name} className="max-w-full!" />)}
                      </span>
                    )}
                    {amount > 0 && <span data-customer-owes="" className="col-start-2 row-start-1 whitespace-nowrap text-right text-[17px] font-amount text-[#0F172A]">{formatGhs(amount)}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        );
      }}</LimitedList>
    );

  const list = (
    <>
      {customers.length > 0 && <SearchField value={query} onChange={setQuery} wide={wide} />}
      {rows}
      {/* As wide as the list above it. */}
      <AddButton data-new-customer="" onClick={startNew}>{t("credit.newPerson")}</AddButton>
    </>
  );

  const newForm = (
    <>
      <NewPerson params={{}} onPick={saveNew} busy={saving} />
      {failed && <p role="alert" className={ERROR_BOX}>{t("contact.saveFailed")}</p>}
    </>
  );
  const newSheet = adding && !nobody && (
    <LockSheet titleId="new-customer-title" mark="data-new-customer-sheet" onClose={closeNew}>
      <div className="flex min-w-0 flex-col gap-3">
        <SheetHeader title={t("credit.newPerson")} titleId="new-customer-title" onClose={closeNew} closeLabel={t("collect.close")} closeProps={{ disabled: saving }} />
        {newForm}
      </div>
    </LockSheet>
  );

  if (!wide) {
    return (
      <PosPage className="mx-auto flex max-w-2xl flex-col gap-4">
        <ScreenHeader title={t("customers.title")} onBack={onBack} />
        {list}
        {person && <CustomerContactEditor key={person.id} customer={person} onClose={closePerson} onSave={onSaveCustomerContact} extra={detailsButton} />}
        {newSheet}
      </PosPage>
    );
  }

  return (
    <PosPage wide rail={layout.mode !== "sidebar"} className="flex flex-col gap-5 tabular-nums">
      <ScreenHeader wide title={t("customers.title")} onBack={onBack} />
      {/* The pane is never under 374px: two 160px actions on one row; the list gives way. */}
      <div data-customer-panes="" className="grid min-w-0 items-start gap-5" style={{ gridTemplateColumns: "minmax(0, min(400px, 44%)) minmax(374px, 1fr)" }}>
        <section data-customer-list="" aria-label={t("customers.title")} className="flex min-w-0 flex-col gap-4">{list}</section>
        {nobody && (
          <section ref={paneRef} data-customer-detail="" aria-labelledby="customer-pane-title" className="flex min-w-0 flex-col gap-3 rounded-card border border-edge bg-white p-5">
            <h2 id="customer-pane-title" className="text-[22px] font-title leading-tight text-[#0F172A]">{t("credit.newPerson")}</h2>
            {newForm}
          </section>
        )}
        {person && (
          // Another person replaces the form, and what was typed and not saved is dropped, as closing Edit contact does.
          <section data-customer-detail="" aria-labelledby="customer-pane-title" onClickCapture={() => setSaved(null)} onChangeCapture={() => setSaved(null)}
            className="min-w-0 rounded-card border border-edge bg-white p-5">
            <h2 id="customer-pane-title" className="break-words text-[22px] font-title leading-tight text-[#0F172A]">{t("contact.title", { name: displayName(person.name) })}</h2>
            <CustomerContactForm key={person.id} customer={person} onSave={onSaveCustomerContact} onSaved={() => setSaved(person.id)} extra={detailsButton} row />
            {saved === person.id && <p role="status" data-customer-saved="" className="mt-3 text-right text-[17px] font-name">{t("items.saved")}</p>}
          </section>
        )}
      </div>
      {newSheet}
    </PosPage>
  );
}
