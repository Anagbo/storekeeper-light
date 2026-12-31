import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { UserRound } from "lucide-react";
import { db } from "../db/db.js";
import { formatGhs } from "../lib/money.js";
import { hasSearchText, squashSearchText } from "../lib/searchMatch.js";
import { posText } from "./i18n.js";
import { CountTiles } from "./CountTiles.jsx";
import { LimitedList } from "./LimitedList.jsx";
import { displayName } from "../lib/displayName.js";
import { getDebtDueDate, groupUnpaidDebts, loadAllUnpaidDebts, matchesOwedFilter, matchesOwedSearch, owedCounts, owedFilterCounts } from "./owed.js";
import SearchField from "./SearchField.jsx";
import { DueTag, hasSavedPhone, PersonRow } from "./PartyCard.jsx";
import { AddButton, ChoiceChip, PosPage, PosSecondaryButton, TickBadge } from "./PosComponents.jsx";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { buildWhatsAppReminderText } from "../utils/whatsapp.js";
import { latestReminderAt, loadReminderEvents } from "../db/reminders.js";
import { useReminderCheck } from "./ReminderCheck.jsx";
import { CardTitle, ScreenHeader, ShopChoiceContext } from "./ScreenHeader.jsx";
import { PHONE_LAYOUT } from "./layout.js";
import { useCan } from "../sync/role.js";
import { useCustomerLevelTag } from "./CustomerPriceLevel.jsx";
import { PriceLevelTag } from "./Strips.jsx";
import { phoneHeroSize, SOFT_TILE } from "./softTile.js";

// wide_layout.screens "32, 29, 43 Owed" (D3, list_with_detail): on wide layouts (layout.js, the one
// decision) the list sits on the left and the selected person on the right. The selection lives in
// this screen's own route params (owedSelected), changed by replacing the current entry, so it
// survives a trip to 25, 73 or Add to debt and never touches another screen's draft.
// `renderDetail({ customerId, customerName, debtId })` is the 29/43 detail without Back and Done.
// Phone review item 6 (25 Nov 2026): with Late or Due soon on, the tile shows only those people's total,
// so it must not say "Total owed to you": it reads "Late · GH₵X" or "Due soon · GH₵X" (label and amount
// on one line). All, and a search, keep "Total owed to you" above the amount.
const FILTER_TILE_LABEL = { late: "Late", soon: "Due soon" };
function filterTileLabel(filter, searching) {
  return searching ? null : FILTER_TILE_LABEL[filter] ?? null;
}
function owedTileName(filter, searching, totalPesewas) {
  const label = filterTileLabel(filter, searching);
  return label ? `${label} · ${formatGhs(totalPesewas)}` : posText("owed.stillOwedNow");
}

export default function PeopleWhoOweYou({ onBack, onNavigate, onCollect, shopName, layout = PHONE_LAYOUT, params = {}, onUpdateParams, renderDetail }) {
  const wide = layout.wide && typeof renderDetail === "function";
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  // Every open debt, from the phone's own database (no network): the counts, the total, the filters and the search
  // all look at the same full set (owner 25 Dec 2026). Only the rows that show are limited (LimitedList).
  const openDebts = useLiveQuery(async () => {
    try {
      return { status: "ready", debts: await loadAllUnpaidDebts() };
    } catch (error) {
      console.error("Could not load outstanding debts.", error);
      return { status: "error", debts: [] };
    }
  }, [reloadKey], { status: "loading", debts: [] });
  const customerResult = useLiveQuery(async () => {
    try {
      const [customers, reminderEvents] = await Promise.all([db.customers.toArray(), loadReminderEvents()]);
      return { status: "ready", customers, reminderEvents };
    } catch (error) {
      console.error("Could not load customer details for outstanding debts.", error);
      return { status: "error", customers: [] };
    }
  }, [reloadKey], { status: "loading", customers: [] });

  const isLoading = openDebts.status === "loading" || customerResult.status === "loading";
  const hasFailed = openDebts.status === "error" || customerResult.status === "error";
  const people = useMemo(() => (isLoading || hasFailed ? [] : groupUnpaidDebts(openDebts.debts, customerResult.customers)), [openDebts, customerResult]);
  // Price levels: the tag of a person whose level is not the base one, on the phone and wide rows.
  const levelTagOf = useCustomerLevelTag(customerResult.customers);
  // The filter and the search work together. Clearing the field returns to the normal list.
  const searching = hasSearchText(query);
  const found = useMemo(() => (searching ? people.filter((customer) => matchesOwedSearch(customer, query)) : people), [people, searching, query]);
  const visibleCustomers = useMemo(() => found.filter((customer) => matchesOwedFilter(customer, filter)), [found, filter]);
  // money_rules.still_owed_now: with All and no search this is the sum of every open balance, as on Home; Late,
  // Due soon and a search total their own people.
  const totalPesewas = visibleCustomers.reduce((total, customer) => total + customer.balancePesewas, 0);
  // Nobody owes at all: the line that names Add debt, whichever count tile is on. A search with no match, and a
  // filter with nobody while someone owes, keep their own words.
  const nobodyOwes = !searching && !isLoading && !hasFailed && people.length === 0;
  // owed_redesign 2: the chips and the line under the title count every open debt (the matches while searching).
  const counts = isLoading || hasFailed ? null : searching ? owedFilterCounts(found) : owedCounts(openDebts.debts);

  // rules_global.list_limit: five people at first, five more each tap, again from five after a filter or a search.
  const listProps = { resetKey: `${filter}|${squashSearchText(query)}`, rowSelector: "[data-owed-person]" };

  // rules_global.reminders: each row's WhatsApp button goes through the shared check and records the
  // reminder. No Last reminder text on this screen. rules_global.whatsapp_links: the button opens
  // WhatsApp through the shared opener (the person's chat in the installed app on a phone).
  const reminders = useReminderCheck();
  function onWhatsApp(event, customer, text) {
    const person = { customerId: customer.customerId ?? "", name: customer.customerName };
    return reminders.onReminder(event, {
      person,
      lastReminderAt: latestReminderAt(customerResult.reminderEvents ?? [], { customerId: person.customerId, customerName: person.name }),
      share: () => openWhatsApp({ text, phone: customer.phone, title: posText("collect.remindOnWhatsApp") })
    });
  }

  function openDetails(customer, editContact = false) {
    onNavigate("DebtorDetail", {
      customerId: customer.customerId,
      customerName: customer.customerName,
      debtId: customer.representativeDebtId,
      ...(editContact ? { editContact: true, returnToOwed: true } : {})
    });
  }

  function openAddDebt() {
    onNavigate("WhoOwesYou", { manualDebt: true });
  }

  // Salesperson limits: a debt that is not a sale is the owner's to add. owed_redesign 1: inside the summary
  // card, the card's full width and 56px (as wide as its words on wide, wide_v2 C).
  const addDebtButton = useCan("add_manual_debt") && (
    <AddButton onClick={openAddDebt} className={wide ? "min-h-14! w-auto! px-6!" : "min-h-14!"}>Add debt</AddButton>
  );

  // D3: the person shown on the right. The chosen one while listed; otherwise the first listed person.
  const listed = !isLoading && !hasFailed ? visibleCustomers : [];
  const selected = wide ? (listed.find((customer) => customer.id === params.owedSelected) ?? listed[0] ?? null) : null;
  const selectedId = selected?.id ?? null;
  useEffect(() => {
    if (!wide || !selectedId || selectedId === params.owedSelected) return;
    onUpdateParams?.({ owedSelected: selectedId });
  }, [wide, selectedId, params.owedSelected]);

  if (wide) {
    return (
      <WideOwed
        layout={layout}
        onBack={onBack}
        addDebtButton={addDebtButton}
        filter={filter}
        setFilter={setFilter}
        counts={counts}
        query={query}
        setQuery={setQuery}
        isLoading={isLoading}
        hasFailed={hasFailed}
        onRetry={() => setReloadKey((key) => key + 1)}
        customers={visibleCustomers}
        nobodyOwes={nobodyOwes}
        searching={searching}
        totalPesewas={totalPesewas}
        listProps={listProps}
        levelTagOf={levelTagOf}
        selected={selected}
        onSelect={(customer) => onUpdateParams?.({ owedSelected: customer.id })}
        renderDetail={renderDetail}
      />
    );
  }

  return (
    <PosPage className="mx-auto flex max-w-2xl flex-col gap-4">
      {/* The phone has no title row here to hold it. */}
      <ShopChoiceContext.Consumer>{(withChoice) => withChoice?.(null)}</ShopChoiceContext.Consumer>
      <OwedSummary filter={filter} searching={searching} totalPesewas={totalPesewas} showTotal={listed.length > 0} addDebtButton={addDebtButton} />
      <OwedFilterTiles filter={filter} setFilter={setFilter} counts={counts} />
      <SearchField value={query} onChange={setQuery} />
      {isLoading ? (
        <section role="status" aria-label="Loading outstanding balances" className="flex flex-col gap-3">
          {[1, 2].map((customer) => <div key={customer} className="h-24 animate-pulse rounded-card border border-edge bg-white" />)}
        </section>
      ) : hasFailed ? (
        <section role="alert" className="flex flex-col items-center gap-3 rounded-card border-2 border-status-red-300 bg-status-red-50 p-5 text-center">
          <p className="font-name text-status-red-950">Outstanding balances could not be loaded. Try again.</p>
          <PosSecondaryButton type="button" onClick={() => setReloadKey((key) => key + 1)}>
            Retry
          </PosSecondaryButton>
        </section>
      ) : nobodyOwes ? <NoDebtsYet /> : visibleCustomers.length === 0 ? (
        <EmptyCard filter={filter} searching={searching} />
      ) : (
        <section className="box-border flex min-w-0 w-full flex-col gap-3" aria-label={owedTileName(filter, searching, totalPesewas)}>
          <LimitedList rows={visibleCustomers} {...listProps}>{(shownRows) => (
          <div className="flex flex-col gap-3" role="list">
          {shownRows.map((customer) => {
            const dueDate = getDebtDueDate(customer.debt);
            // rules_global.person_row: Home's row. WhatsApp and Call with any saved number; a number
            // that fails the WhatsApp check opens the share sheet through the opener.
            const reminderText = hasSavedPhone(customer.phone)
              ? buildWhatsAppReminderText(customer.customerName, customer.balancePesewas, shopName)
              : null;
            return (
              <article key={customer.id} role="listitem" data-owed-person={customer.id} className="min-w-0 w-full rounded-card border border-edge bg-white p-4">
                <PersonRow
                  name={customer.customerName}
                  amountPesewas={customer.balancePesewas}
                  dueDate={dueDate}
                  phone={customer.phone}
                  onOpen={() => openDetails(customer)}
                  collectLabel={`Collect from ${displayName(customer.customerName)}`}
                  onCollect={() => customer.debtIds.length === 1
                    ? onCollect({ id: customer.representativeDebtId, customerId: customer.customerId, customerName: customer.customerName, amountPesewas: customer.balancePesewas, phone: customer.phone })
                    : openDetails(customer)}
                  onWhatsApp={(event) => onWhatsApp(event, customer, reminderText)}
                  onAddContact={() => openDetails(customer, true)}
                  tagsBelow
                  levelTag={levelTagOf(customer.customerId)}
                />
              </article>
            );
          })}
          </div>
          )}</LimitedList>
        </section>
      )}
      {reminders.sheet}
    </PosPage>
  );
}

// Only a person who has the Add debt button is told to tap it.
function NoDebtsYet() {
  const adds = useCan("add_manual_debt");
  return <p data-empty-hint="" className="text-[17px] font-body">{posText("owed.empty")}{adds && ` ${posText("owed.emptyAdd")}`}</p>;
}

// The border and the corner of the cards of this screen that are not tappable: the empty card and the card on the right.
const CARD = "rounded-card border border-edge bg-white";

// Nobody in this filter, or no match: one sentence, the one of what is chosen (owner 25 Dec 2026).
const EMPTY_WORDS = { all: posText("owed.noOneOwes"), late: "No late debts right now.", soon: "No debts are due soon." };
function EmptyCard({ filter, searching }) {
  return (
    <section data-owed-empty="" className={`${CARD} p-6 text-center`}>
      <UserRound className="mx-auto text-slate-400" size={34} aria-hidden="true" />
      <p className="mt-3 font-body">{searching ? posText("owed.noSearchMatches") : EMPTY_WORDS[filter]}</p>
    </section>
  );
}

const FILTERS = [["all", "All"], ["late", "Late"], ["soon", "Due soon"]];
// The wide focus ring is one rule in styles.css (.pos-app:not([data-layout="phone"])).

// rules_global.owed_redesign 1 (phone and wide): the summary card at the top, the existing label and total
// (the large amount style, Late · or Due soon · before it while filtered, phone review item 6) and Add debt
// INSIDE it. The total shows while people are listed, as before; Add debt is always in the card (salesperson
// without add_manual_debt and nobody listed: no card). Read-only, so the soft tile (rules_global.soft_tiles).
function OwedSummary({ filter, searching, totalPesewas, showTotal, addDebtButton, wide = false }) {
  if (!showTotal && !addDebtButton) return null;
  const label = filterTileLabel(filter, searching);
  return (
    <div data-owed-summary="" className={`box-border flex min-w-0 w-full flex-col gap-3 ${SOFT_TILE} px-4 py-4`}>
      {showTotal && (
        <div data-owed-figure="" className="amount-fit-container">
          <CardTitle as={wide ? "h1" : "h2"} tight tone="text-slate-600" data-owed-tile-label="" className={label ? "inline" : ""}>{label ? `${label} · ` : posText("owed.stillOwedNow")}</CardTitle>
          <p data-owed-total="" className={`${wide ? "whitespace-nowrap text-[40px]" : "break-words"} font-amount-big leading-tight text-[#0F172A]${label ? " inline" : ""}`} style={wide ? undefined : { fontSize: phoneHeroSize(totalPesewas) }}>
            {formatGhs(totalPesewas)}
          </p>
        </div>
      )}
      {addDebtButton && <div data-owed-add="" className="min-w-0">{addDebtButton}</div>}
    </div>
  );
}

// rules_global.owed_redesign 2: three count tiles in place of the chips, the same state, filter and default (All).
function OwedFilterTiles({ filter, setFilter, counts, wide = false }) {
  return <CountTiles filters={FILTERS} counts={counts} selected={filter} onChoose={setFilter} mark="data-owed-filter" label="Debt filters" tabs wide={wide} groupMark="data-owed-tiles" />;
}

// D3 on wide layouts. Left (about 400px): the summary card with Add debt, search, the count tiles, the
// people cards (name, tag and amount only: Collect, WhatsApp and Call are in the detail, same_as_phone (c))
// and Show more. Right: the selected person (29/43).
function WideOwed({ layout, onBack, addDebtButton, filter, setFilter, counts, query, setQuery, isLoading, hasFailed, onRetry, customers, nobodyOwes,searching, totalPesewas, listProps, levelTagOf, selected, onSelect, renderDetail }) {
  const listed = !isLoading && !hasFailed && customers.length > 0;
  return (
    <PosPage wide rail={layout.mode !== "sidebar"} className="flex flex-col gap-5 tabular-nums">
      <div data-owed-top="" className="flex min-w-0 flex-col gap-3">
        <ScreenHeader wide title={posText("nav.owed")} onBack={onBack} />
        {/* Everybody who owes and everybody who is late, whichever filter is on: the counts of the chips. */}
        {counts && <p data-owed-count="" className="text-helper text-slate-600">{counts.all} {counts.all === 1 ? "person" : "people"} · {counts.late} late</p>}
      </div>
      <div data-owed-columns="" className="grid min-w-0 items-start gap-5" style={{ gridTemplateColumns: "min(400px, 44%) minmax(0, 1fr)" }}>
        <section data-owed-list="" aria-label={posText("owed.stillOwedNow")} className="flex min-w-0 flex-col gap-4">
          <OwedSummary wide filter={filter} searching={searching} totalPesewas={totalPesewas} showTotal={listed} addDebtButton={addDebtButton} />
          <OwedFilterTiles wide filter={filter} setFilter={setFilter} counts={counts} />
          <SearchField value={query} onChange={setQuery} wide />
          {isLoading ? (
            <section role="status" aria-label="Loading outstanding balances" className="flex flex-col gap-3">
              {[1, 2].map((row) => <div key={row} className="h-20 animate-pulse rounded-card border border-edge bg-white" />)}
            </section>
          ) : hasFailed ? (
            <section role="alert" className="flex flex-col items-center gap-3 rounded-card border-2 border-status-red-300 bg-status-red-50 p-5 text-center">
              <p className="font-name text-status-red-950">Outstanding balances could not be loaded. Try again.</p>
              <PosSecondaryButton type="button" onClick={onRetry}>Retry</PosSecondaryButton>
            </section>
          ) : nobodyOwes ? <NoDebtsYet /> : customers.length === 0 ? (
            <EmptyCard filter={filter} searching={searching} />
          ) : (
            <>
              <LimitedList rows={customers} {...listProps}>{(shownRows) => (
              <div className="flex flex-col gap-3" role="list">
                {shownRows.map((customer) => {
                  const current = customer.id === selected?.id;
                  const shown = displayName(customer.customerName);
                  const dueDate = getDebtDueDate(customer.debt);
                  const levelTag = levelTagOf(customer.customerId);
                  const openName = posText("person.openDetails", { name: shown });
                  return (
                    <article key={customer.id} role="listitem" data-owed-person={customer.id} className="min-w-0">
                      {/* rules_global.person_row: the same accessible name as the phone row's tap-through.
                          Selecting stays on this page; the chosen row has a light green fill AND a green
                          border (never colour alone) and aria-current. */}
                      <button
                        type="button"
                        data-owed-row={customer.id}
                        aria-label={levelTag ? `${openName}, ${levelTag.names.join(", ")}` : openName}
                        aria-current={current ? "true" : undefined}
                        onClick={() => onSelect(customer)}
                        className={`grid min-h-[64px] w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 rounded-card p-4 text-left ${current ? "border-2 border-primary bg-light-row shadow-[inset_0_0_0_2px_var(--color-primary-ink)]" : "border border-edge bg-white hover:border-edge-dim"}`}
                      >
                        <span data-party-name="" className="col-start-1 row-start-1 min-w-0 truncate text-[19px] font-name leading-tight">{shown}</span>
                        <span data-party-amount="" className="col-start-2 row-start-1 whitespace-nowrap text-[22px] font-amount leading-tight">{formatGhs(customer.balancePesewas)}</span>
                        {/* As the phone card: the due tag, then the price level tag, both at the left. */}
                        {(dueDate || levelTag) && <span data-party-line="" className="col-span-full row-start-2 mt-1.5 flex min-w-0 items-stretch gap-2">
                          {dueDate && <span data-party-tag="" className="flex shrink-0 whitespace-nowrap"><DueTag dueDate={dueDate} /></span>}
                          {levelTag && <PriceLevelTag name={levelTag.name} more={levelTag.more} className="h-auto! min-h-8 max-w-full!" />}
                        </span>}
                      </button>
                    </article>
                  );
                })}
              </div>
              )}</LimitedList>
            </>
          )}
        </section>
        {/* wide_v2 G: nobody owes, one hint: the list's. The pane stays for a person just paid in full. A failed load has
            no pane: the card on the left says what failed and has Retry (owner, 25 Dec 2026). */}
        {(selected || (!nobodyOwes && !hasFailed)) && <section data-owed-detail="" aria-label={selected ? displayName(selected.customerName) : "Selected person"} className={`min-w-0 ${CARD} p-5`}>
          {selected ? renderDetail({ customerId: selected.customerId, customerName: selected.customerName, debtId: selected.representativeDebtId })
            : !isLoading && <p data-owed-pick="" className="text-[17px] font-body text-[#475569]">{posText("owed.pickPerson")}</p>}
        </section>}
      </div>
    </PosPage>
  );
}
