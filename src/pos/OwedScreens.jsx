import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { UserRound } from "lucide-react";
import { db } from "../db/db.js";
import { formatGhs, getOutstandingDebtPesewas } from "../lib/money.js";
import { hasSearchText, squashSearchText } from "../lib/searchMatch.js";
import { posText } from "./i18n.js";
import { displayName } from "../lib/displayName.js";
import { getDebtDueDate, groupUnpaidDebts, isDebtDueSoon, isDebtLate, loadAllUnpaidDebts, loadUnpaidDebtPage, matchesOwedSearch, OWED_PAGE_SIZE, owedFilterCounts } from "./owed.js";
import SearchField from "./SearchField.jsx";
import { DueTag, hasSavedPhone, PersonRow } from "./PartyCard.jsx";
import { AddButton, ChoiceChip, PosPage, PosSecondaryButton, TickBadge } from "./PosComponents.jsx";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { buildWhatsAppReminderText } from "../utils/whatsapp.js";
import { latestReminderAt, loadReminderEvents } from "../db/reminders.js";
import { useReminderCheck } from "./ReminderCheck.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { PHONE_LAYOUT } from "./layout.js";
import { useCan } from "../sync/role.js";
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
  const [additionalDebts, setAdditionalDebts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const firstPage = useLiveQuery(async () => {
    try {
      return { status: "ready", ...(await loadUnpaidDebtPage()) };
    } catch (error) {
      console.error("Could not load outstanding debts.", error);
      return { status: "error", debts: [], nextCursor: null, hasMore: false };
    }
  }, [reloadKey], { status: "loading", debts: [], nextCursor: null, hasMore: false });
  const customerResult = useLiveQuery(async () => {
    try {
      const [customers, reminderEvents] = await Promise.all([db.customers.toArray(), loadReminderEvents()]);
      return { status: "ready", customers, reminderEvents };
    } catch (error) {
      console.error("Could not load customer details for outstanding debts.", error);
      return { status: "error", customers: [] };
    }
  }, [reloadKey], { status: "loading", customers: [] });

  useEffect(() => {
    if (firstPage.status !== "ready") return;
    setAdditionalDebts([]);
    setNextCursor(firstPage.nextCursor);
    setHasMore(firstPage.hasMore);
  }, [firstPage]);

  const data = useMemo(() => {
    if (firstPage.status !== "ready" || customerResult.status !== "ready") return undefined;
    return groupUnpaidDebts([...firstPage.debts, ...additionalDebts], customerResult.customers);
  }, [additionalDebts, customerResult, firstPage]);
  const matchesFilter = (customer) => filter === "all" ||
    (filter === "late" ? isDebtLate(customer.debt) : isDebtDueSoon(customer.debt));
  // With text in the search field every open debt is searched (the phone's own database, no
  // network), not only the pages loaded so far. The filter and the search work together; the
  // results are paged like the list. Clearing the field returns to the normal list.
  const searching = hasSearchText(query);
  const searchSource = useLiveQuery(async () => {
    if (!searching) return null;
    try {
      return { status: "ready", debts: await loadAllUnpaidDebts() };
    } catch (error) {
      console.error("Could not search outstanding debts.", error);
      return { status: "error", debts: [] };
    }
  }, [searching, reloadKey], null);
  const searchKey = `${filter}|${squashSearchText(query)}`;
  const [searchPaging, setSearchPaging] = useState({ key: "", extra: 0 });
  const searchLimit = OWED_PAGE_SIZE + (searchPaging.key === searchKey ? searchPaging.extra : 0);
  const searchAll = useMemo(() => {
    if (!searching || searchSource?.status !== "ready" || customerResult.status !== "ready") return [];
    return groupUnpaidDebts(searchSource.debts, customerResult.customers)
      .filter((customer) => matchesOwedSearch(customer, query));
  }, [searching, searchSource, customerResult, query]);
  const searchMatches = useMemo(() => searchAll.filter(matchesFilter), [searchAll, filter]);
  const searchLoading = searching && (!searchSource || customerResult.status === "loading");
  const searchFailed = searching && (searchSource?.status === "error" || customerResult.status === "error");
  const visibleCustomers = useMemo(() => {
    if (searching) return searchMatches.slice(0, searchLimit);
    if (!data) return [];
    return data.filter(matchesFilter);
  }, [searching, searchMatches, searchLimit, data, filter]);
  // money_rules.still_owed_now: with All and no search the tile is the sum of every open balance (the
  // same all-pages source as Home), not of the loaded page; Late and Due soon total their own people.
  const allOwed = useLiveQuery(async () => {
    try {
      return { status: "ready", pesewas: getOutstandingDebtPesewas(await loadAllUnpaidDebts()) };
    } catch (error) {
      console.error("Could not total all outstanding debts.", error);
      return { status: "error", pesewas: 0 };
    }
  }, [reloadKey], { status: "loading", pesewas: 0 });
  const listedPesewas = (searching ? searchMatches : visibleCustomers).reduce((total, customer) => total + customer.balancePesewas, 0);
  const totalPesewas = !searching && filter === "all" && allOwed.status === "ready" && Number.isSafeInteger(allOwed.pesewas) ? allOwed.pesewas : listedPesewas;
  const isLoading = searching ? searchLoading : firstPage.status === "loading" || customerResult.status === "loading";
  const hasFailed = searching ? searchFailed : firstPage.status === "error" || customerResult.status === "error";
  // owed_redesign 2: the tile counts come from the people already loaded (the search matches while searching).
  const counts = isLoading || hasFailed ? null : owedFilterCounts(searching ? searchAll : data ?? []);

  async function loadMore() {
    if (loadingMore || !hasMore || !nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await loadUnpaidDebtPage({ after: nextCursor });
      setAdditionalDebts((current) => [...current, ...page.debts]);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
      setLoadError("");
    } catch (error) {
      console.error("Could not load more outstanding debts.", error);
      setLoadError("More outstanding debts could not be loaded. Try again.");
    } finally {
      setLoadingMore(false);
    }
  }

  const showMoreControl = searching ? searchMatches.length > searchLimit && (
    <div className="mt-3 flex w-full flex-col gap-2">
      <PosSecondaryButton type="button" onClick={() => setSearchPaging({ key: searchKey, extra: (searchPaging.key === searchKey ? searchPaging.extra : 0) + OWED_PAGE_SIZE })} className="w-full">
        Show more
      </PosSecondaryButton>
    </div>
  ) : hasMore && (
    <div className="mt-3 flex w-full flex-col gap-2">
      {loadError && <p role="alert" className="text-sm font-name text-status-red-900">{loadError}</p>}
      <PosSecondaryButton type="button" onClick={loadMore} disabled={loadingMore} className="w-full">
        {loadingMore ? "Loading…" : loadError ? "Try again" : "Show more"}
      </PosSecondaryButton>
    </div>
  );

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
  // card, the card's full width and 56px (240px at most on wide, button_width_scope C).
  const addDebtButton = useCan("add_manual_debt") && (
    <AddButton onClick={openAddDebt} className={wide ? "min-h-14! max-w-[240px]" : "min-h-14!"}>Add debt</AddButton>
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
        addDebtButton={addDebtButton}
        filter={filter}
        setFilter={setFilter}
        counts={counts}
        query={query}
        setQuery={setQuery}
        isLoading={isLoading}
        hasFailed={hasFailed}
        onRetry={() => { setLoadError(""); setReloadKey((key) => key + 1); }}
        customers={visibleCustomers}
        searching={searching}
        totalPesewas={totalPesewas}
        showMoreControl={showMoreControl}
        selected={selected}
        onSelect={(customer) => onUpdateParams?.({ owedSelected: customer.id })}
        renderDetail={renderDetail}
      />
    );
  }

  return (
    <PosPage className="mx-auto flex max-w-2xl flex-col gap-4">
      <OwedSummary filter={filter} searching={searching} totalPesewas={totalPesewas} showTotal={listed.length > 0} addDebtButton={addDebtButton} />
      <OwedFilterTiles filter={filter} setFilter={setFilter} counts={counts} />
      <SearchField value={query} onChange={setQuery} />
      {isLoading ? (
        <section role="status" aria-label="Loading outstanding balances" className="flex flex-col gap-3">
          {[1, 2].map((customer) => <div key={customer} className="h-24 animate-pulse rounded-[20px] border border-edge bg-white" />)}
        </section>
      ) : hasFailed ? (
        <section role="alert" className="flex flex-col items-center gap-3 rounded-2xl border-2 border-status-red-300 bg-status-red-50 p-5 text-center">
          <p className="font-name text-status-red-950">Outstanding balances could not be loaded. Try again.</p>
          <PosSecondaryButton type="button" onClick={() => {
            setLoadError("");
            setReloadKey((key) => key + 1);
          }}>
            Retry
          </PosSecondaryButton>
        </section>
      ) : visibleCustomers.length === 0 ? (
        <section className="rounded-2xl border-2 border-edge-mid bg-white p-6 text-center">
          <UserRound className="mx-auto text-slate-400" size={34} aria-hidden="true" />
          {searching ? <p className="mt-3 font-body">{posText("owed.noSearchMatches")}</p> : (
            <>
              <p className="mt-3 font-body">{posText("owed.noOneOwes")}</p>
              <p className="mt-1 text-sm text-slate-700">{filter === "all" ? "Record a credit sale to see an outstanding balance here." : `No ${filter === "late" ? "late" : "due soon"} debts right now.`}</p>
            </>
          )}
          {showMoreControl}
        </section>
      ) : (
        <section className="box-border flex min-w-0 w-full flex-col gap-3" aria-label={owedTileName(filter, searching, totalPesewas)}>
          <div className="flex flex-col gap-3" role="list">
          {visibleCustomers.map((customer) => {
            const dueDate = getDebtDueDate(customer.debt);
            // rules_global.person_row: Home's row. WhatsApp and Call with any saved number; a number
            // that fails the WhatsApp check opens the share sheet through the opener.
            const reminderText = hasSavedPhone(customer.phone)
              ? buildWhatsAppReminderText(customer.customerName, customer.balancePesewas, shopName)
              : null;
            return (
              <article key={customer.id} role="listitem" data-owed-person={customer.id} className="min-w-0 w-full rounded-[20px] border border-edge bg-white p-4">
                <PersonRow
                  name={customer.customerName}
                  amountPesewas={customer.balancePesewas}
                  dueDate={dueDate}
                  wording="owed"
                  phone={customer.phone}
                  onOpen={() => openDetails(customer)}
                  collectLabel={`Collect from ${displayName(customer.customerName)}`}
                  onCollect={() => customer.debtIds.length === 1
                    ? onCollect({ id: customer.representativeDebtId, customerId: customer.customerId, customerName: customer.customerName, amountPesewas: customer.balancePesewas, phone: customer.phone })
                    : openDetails(customer)}
                  onWhatsApp={(event) => onWhatsApp(event, customer, reminderText)}
                  onAddContact={() => openDetails(customer, true)}
                />
              </article>
            );
          })}
          </div>
          {showMoreControl}
        </section>
      )}
      {reminders.sheet}
    </PosPage>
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

// rules_global.owed_redesign 2: three count tiles in place of the chips, the same state, filter and default
// (All). Each shows the count in the big number style and the existing label under it; the selected look of
// every chip (mint, 2px dark-green border, the tick top-right as on the payment tiles). The accessible name
// stays the label. 56px or taller, three across at 340 (labels wrap, never cut off).
// Wide: each tile sizes to its words and the three fill the row, so "Due soon" keeps one line in the 768 rail
// list column (equal thirds were too narrow for it, as with the chips before).
function OwedFilterTiles({ filter, setFilter, counts, wide = false }) {
  return (
    <div data-owed-tiles="" className={wide ? "flex gap-2" : "grid grid-cols-3 gap-2"} role="tablist" aria-label="Debt filters">
      {FILTERS.map(([value, label]) => {
        const selected = value === filter;
        return (
          <ChoiceChip
            kind="view"
            key={value}
            role="tab"
            aria-pressed={undefined}
            aria-selected={selected}
            aria-label={label}
            data-owed-filter={value}
            selected={selected}
            tick={false}
            onClick={() => setFilter(value)}
            className={`relative min-h-14 flex-col gap-0.5! py-2 text-[17px] ${wide ? "flex-auto px-3" : "px-1.5"}`}
          >
            {selected && <TickBadge data-chip-tick="" className="absolute right-1 top-1" />}
            {counts && <span data-owed-filter-count="" className="text-[28px] font-amount-big leading-none tabular-nums">{counts[value]}</span>}
            <span data-owed-filter-label="" className={`min-w-0 max-w-full text-center ${wide ? "whitespace-nowrap" : "[overflow-wrap:anywhere]"}`}>{label}</span>
          </ChoiceChip>
        );
      })}
    </div>
  );
}

// D3 on wide layouts. Left (about 400px): the summary card with Add debt, search, the count tiles, the
// people cards (name, tag and amount only: Collect, WhatsApp and Call are in the detail, same_as_phone (c))
// and Show more. Right: the selected person (29/43).
function WideOwed({ layout, addDebtButton, filter, setFilter, counts, query, setQuery, isLoading, hasFailed, onRetry, customers, searching, totalPesewas, showMoreControl, selected, onSelect, renderDetail }) {
  const listed = !isLoading && !hasFailed && customers.length > 0;
  return (
    <PosPage wide rail={layout.mode !== "sidebar"} className="flex flex-col gap-5 tabular-nums">
      <div data-owed-top="" className="flex min-w-0 flex-col gap-3">
        <ScreenHeader wide title="Owed" />
        {!isLoading && !hasFailed && <p data-owed-count="" className="text-[17px] text-slate-600">{customers.length} {customers.length === 1 ? "person" : "people"} · {customers.filter((customer) => isDebtLate(customer.debt)).length} late</p>}
      </div>
      <div data-owed-columns="" className="grid min-w-0 items-start gap-5" style={{ gridTemplateColumns: "min(400px, 44%) minmax(0, 1fr)" }}>
        <section data-owed-list="" aria-label={posText("owed.stillOwedNow")} className="flex min-w-0 flex-col gap-4">
          <OwedSummary wide filter={filter} searching={searching} totalPesewas={totalPesewas} showTotal={listed} addDebtButton={addDebtButton} />
          <OwedFilterTiles wide filter={filter} setFilter={setFilter} counts={counts} />
          <SearchField value={query} onChange={setQuery} wide />
          {isLoading ? (
            <section role="status" aria-label="Loading outstanding balances" className="flex flex-col gap-3">
              {[1, 2].map((row) => <div key={row} className="h-20 animate-pulse rounded-[20px] border border-edge bg-white" />)}
            </section>
          ) : hasFailed ? (
            <section role="alert" className="flex flex-col items-center gap-3 rounded-2xl border-2 border-status-red-300 bg-status-red-50 p-5 text-center">
              <p className="font-name text-status-red-950">Outstanding balances could not be loaded. Try again.</p>
              <PosSecondaryButton type="button" onClick={onRetry}>Retry</PosSecondaryButton>
            </section>
          ) : customers.length === 0 ? (
            <section data-owed-empty="" className="rounded-2xl border-2 border-edge-mid bg-white p-6 text-center">
              <UserRound className="mx-auto text-slate-400" size={34} aria-hidden="true" />
              {searching ? <p className="mt-3 font-body">{posText("owed.noSearchMatches")}</p> : (
                <>
                  <p className="mt-3 font-body">{posText("owed.noOneOwes")}</p>
                  <p className="mt-1 text-sm text-slate-700">{filter === "all" ? "Record a credit sale to see an outstanding balance here." : `No ${filter === "late" ? "late" : "due soon"} debts right now.`}</p>
                </>
              )}
              {showMoreControl}
            </section>
          ) : (
            <>
              <div className="flex flex-col gap-3" role="list">
                {customers.map((customer) => {
                  const current = customer.id === selected?.id;
                  const shown = displayName(customer.customerName);
                  const dueDate = getDebtDueDate(customer.debt);
                  return (
                    <article key={customer.id} role="listitem" data-owed-person={customer.id} className="min-w-0">
                      {/* rules_global.person_row: the same accessible name as the phone row's tap-through.
                          Selecting stays on this page; the chosen row has a light green fill AND a green
                          border (never colour alone) and aria-current. */}
                      <button
                        type="button"
                        data-owed-row={customer.id}
                        aria-label={posText("person.openDetails", { name: shown })}
                        aria-current={current ? "true" : undefined}
                        onClick={() => onSelect(customer)}
                        className={`grid min-h-[64px] w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 rounded-[20px] p-4 text-left ${current ? "border-2 border-primary bg-light-row shadow-[inset_0_0_0_2px_var(--color-primary-ink)]" : "border border-edge bg-white hover:border-edge-dim"}`}
                      >
                        <span data-party-name="" className="col-start-1 row-start-1 line-clamp-2 min-w-0 break-words text-[19px] font-name leading-tight">{shown}</span>
                        <span data-party-amount="" className={`col-start-2 row-start-1 ${dueDate ? "row-span-2" : ""} whitespace-nowrap text-[22px] font-amount leading-tight`}>{formatGhs(customer.balancePesewas)}</span>
                        {dueDate && <span data-party-tag="" className="col-span-full row-start-2 mt-1.5 whitespace-nowrap"><DueTag dueDate={dueDate} wording="owed" /></span>}
                      </button>
                    </article>
                  );
                })}
              </div>
              {showMoreControl}
            </>
          )}
        </section>
        <section data-owed-detail="" aria-label={selected ? displayName(selected.customerName) : "Selected person"} className="min-w-0 rounded-[20px] border border-edge bg-white p-5">
          {selected ? renderDetail({ customerId: selected.customerId, customerName: selected.customerName, debtId: selected.representativeDebtId })
            : !isLoading && !hasFailed && <p data-owed-pick="" className="text-[15px] font-body text-[#475569]">{posText("owed.pickPerson")}</p>}
        </section>
      </div>
    </PosPage>
  );
}
