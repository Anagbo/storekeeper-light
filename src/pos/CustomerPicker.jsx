import { useEffect, useMemo, useState } from "react";
import { db } from "../db/db.js";
import { customerLevels } from "../lib/customerLevels.js";
import { debtPersonName } from "../lib/debtName.js";
import { displayName } from "../lib/displayName.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { formatGhs } from "../lib/money.js";
import { hasSearchText, matchesSearch } from "../lib/searchMatch.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { AddButton, TickBadge, useTaskColumn } from "./PosComponents.jsx";
import { SectionHeading } from "./ScreenHeader.jsx";
import SearchField from "./SearchField.jsx";

// The one customer picker: search, the customers, New person. 17 (Who owes you?) draws it on its page and the Sell
// customer sheet (CustomerSheet.jsx) draws the same parts.

// Everyone to choose from, the largest balance first. failed: the line to show when they could not be read.
export function useCreditCustomers() {
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // reload: read again after a person was changed (the list stays on screen meanwhile).
  const [version, setVersion] = useState(0);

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
  }, [version]);

  return { customers, loading, error, reload: () => setVersion((count) => count + 1) };
}

function CustomerChoice({ customer, selected, onSelect, compact = false }) {
  // Wide task column (design principles): the amount is 17px, bold 700, neutral #0F172A, on one line;
  // the phone's is the same, without the tabular figures. compact: the wide customer dialog, which has no task column.
  const wide = Boolean(useTaskColumn()) || compact;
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
      {/* One line, cut with an ellipsis (PL-5b): it never wraps and is never clipped. The row's text still says the
          whole name. */}
      <span data-person-name="" className="min-w-0 flex-1 truncate py-1.5 text-lg font-name leading-snug">{displayName(customer.name)}</span>
      {customer.totalDebtPesewas > 0 && (wide ? (
        <span data-person-amount="" className="shrink-0 whitespace-nowrap text-right text-[17px] font-amount tabular-nums text-[#0F172A]">{formatGhs(customer.totalDebtPesewas)}</span>
      ) : (
        // Phone: as wide as its text, never wrapped or clipped, so the name has all the rest (PL-5d).
        <span className="shrink-0 whitespace-nowrap text-right text-[17px] font-amount text-[#0F172A]">{formatGhs(customer.totalDebtPesewas)}</span>
      ))}
      {selected && <TickBadge />}
    </button>
  );
}

// The Sell sheet's list without a search: those who do not buy at the base level first, then the rest, by name.
function sheetPeople(customers, levels) {
  const base = effectiveLevelId(null, levels);
  const rank = (customer) => (customerLevels(customer, levels).start === base ? 1 : 0);
  return [...customers].sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name));
}

// picker: useCreditCustomers(). query and onQuery: the search text, the caller's. selectedId: the person ticked.
// pinnedId: a person shown first also when the list without a search would not hold them (the sale's customer, who
// may owe nothing). levels: every price level record, given by the Sell sheet only; without a search it then shows at
// most 5 people (sheetPeople) under no heading. 17 gives none and shows who owes the most.
// underSearch: drawn right under the search field. fill: in a column of a set height (the wide Sell dialog), the
// people scroll between the search and New person.
export default function CustomerPicker({ picker, query, onQuery, selectedId = null, pinnedId = null, levels = null, onSelect, onNew, compact = false, underSearch = null, fill = false }) {
  const { customers, loading, error } = picker;
  const addsPeople = useCan("manage_customers");
  const filteredCustomers = useMemo(() => {
    // The same rule as 32: case and spaces ignored, name or phone.
    if (hasSearchText(query)) return customers.filter((customer) => matchesSearch(query, customer.name, customer.phone));
    const matches = levels
      ? sheetPeople(customers, levels).slice(0, 5)
      : customers.filter((customer) => customer.totalDebtPesewas > 0).slice(0, 5);
    const pinned = !matches.some((customer) => customer.id === pinnedId) && customers.find((customer) => customer.id === pinnedId);
    if (!pinned) return matches;
    return levels ? [pinned, ...matches].slice(0, 5) : [pinned, ...matches];
  }, [customers, query, pinnedId, levels]);

  const people = loading ? <p role="status">{t("credit.loading")}</p> : (
    <div className="flex flex-col gap-2">
      {filteredCustomers.map((customer) => (
        <CustomerChoice
          key={customer.id}
          customer={customer}
          compact={compact}
          selected={selectedId === customer.id}
          onSelect={() => onSelect(customer)}
        />
      ))}
      {!filteredCustomers.length && <p className="rounded-xl bg-light-press p-3">{hasSearchText(query) ? t("credit.noMatches") : levels ? t("sale.noCustomers") : t("credit.noDebtors")}</p>}
    </div>
  );

  return (
    <>
      <SearchField value={query} onChange={onQuery} />
      {underSearch}
      {hasSearchText(query) ? <SectionHeading>{t("credit.searchResults")}</SectionHeading>
        : !levels && <SectionHeading>{t("credit.topDebtors")}</SectionHeading>}
      {fill ? <div data-people-scroll="" className="-m-1 min-h-0 flex-1 overflow-y-auto p-1">{people}</div> : people}
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {/* rules_global.button_system.open_text_sweep: "+ New person" is the add look on every path. */}
      {addsPeople && <AddButton onClick={onNew} className={fill ? "shrink-0 max-w-60" : ""}>{t("credit.newPerson")}</AddButton>}
    </>
  );
}
