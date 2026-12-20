import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Search, Trash2, X } from "lucide-react";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { createProduct, normalizeProductInput, removeProduct, updateProduct, addStarterProducts } from "../db/products.js";
import { getAllStarterItems, groupCoreItemsByCategory, mergeStarterItems, starterChipCategories, starterItemsForChip } from "../db/starterItems.js";
import { loadStarterCategories } from "../db/preferences.js";
import { formatGhs } from "../lib/money.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { amountTextPesewas, costNotBelowPrice } from "../utils/costNotBelowPrice.js";
import { isRecordId } from "../lib/ids.js";
import { formatPesewasText } from "../lib/parsePesewas.js";
import { SearchInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { shortSaveName } from "./saveLabel.js";
import { AddButton, BOTTOM_ROW_PAGE, ChoiceChip, LeaveButton, PosBackButton, PosPage, PosPinnedBar, PosPrimaryButton, PosSecondaryButton, TickBadge, VIEW_SELECTED_LOOK } from "./PosComponents.jsx";
import { useBackBlock } from "./browserBack.js";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import MoneyField from "./MoneyField.jsx";
import WideDialog from "./WideDialog.jsx";
import StockChip from "./StockChip.jsx";
import StockUndoStrip from "./StockUndoStrip.jsx";
import { SECONDARY_TINT, SOFT_TILE } from "./softTile.js";
import CostPriceWarning from "./CostPriceWarning.jsx";
import { DeliveriesRow } from "./ItemDeliveries.jsx";
import ItemStockFields, { itemStockInput, itemStockProblems, itemStockValues, sameStockValues } from "./ItemStockFields.jsx";
import { countStockLevels, stockLevel } from "../lib/stockLevel.js";
import { useLeaveGuard } from "./leaveGuard.js";
import { useLayoutContext } from "./layout.js";
import { useKeyboardInset } from "./useShowAboveKeyboard.js";
import { useCan } from "../sync/role.js";
import { useOtherSellerChosen } from "./otherSeller.js";

// What normalizeProductInput (the save's own check) says is wrong, or "".
function productInputProblem(input) {
  try {
    normalizeProductInput(input);
    return "";
  } catch (validationError) {
    return validationError.message;
  }
}

// action (39): a compact button at the right end of the title row; the row's gap is then 8px so Back,
// the title and the button stay on one line at 340px.
function ScreenHeader({ title, onBack, action }) {
  return (
    <div data-screen-header="" className={`flex items-center ${action ? "gap-2" : "gap-3"}`}>
      <PosBackButton onClick={onBack} />
      <h1 className={`line-clamp-2 min-w-0 break-words text-2xl font-title leading-tight${action ? " flex-1" : ""}`}>{title}</h1>
      {action}
    </div>
  );
}

function useActiveProducts() {
  return useLiveQuery(async () => {
    try {
      const products = await db.products.toArray();
      return { products: products.filter((product) => !isDeleted(product)).sort((a, b) => a.name.localeCompare(b.name)), error: "" };
    } catch (error) {
      console.error("Could not load items.", error);
      return { products: [], error: t("items.loadFailed") };
    }
  }, [], undefined);
}

// 39 stock filters: All, Low stock and None left, together with Find item. The choice is kept in the
// route's params (itemsFilter), so Home can open 39 on one and a trip away and Back keeps it.
const ITEM_FILTERS = [["all", "stock.filterAll"], ["low", "stock.filterLow"], ["none", "stock.filterNone"]];

function useItemFilter(products, query, params, onUpdateParams) {
  const [filter, setFilter] = useState(() => (params.itemsFilter === "low" || params.itemsFilter === "none" ? params.itemsFilter : "all"));
  const items = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return products.filter((item) => item.name.toLowerCase().includes(normalizedQuery) && (filter === "all" || stockLevel(item) === filter));
  }, [products, query, filter]);
  const choose = (next) => {
    setFilter(next);
    onUpdateParams?.({ itemsFilter: next });
  };
  return { filter, choose, items };
}

// A filter that counts 0 is dimmed, on the phone and wide.
function ItemFilterChips({ products, filter, onChoose }) {
  const levels = countStockLevels(products);
  const counts = { all: products.length, low: levels.low, none: levels.none };
  return (
    <div role="group" data-item-filters="" aria-label={t("stock.filters")} className="flex shrink-0 flex-wrap gap-2">
      {ITEM_FILTERS.map(([id, key]) => (
        <ChoiceChip key={id} kind="view" data-item-filter={id} dimmed={counts[id] === 0} selected={filter === id} onClick={() => onChoose(id)} className="px-2.5 text-[17px]">
          {t(key, { count: counts[id] })}
        </ChoiceChip>
      ))}
    </div>
  );
}

// Nothing to show: a search that matches nothing, or an empty Low stock or None left.
function noItemsText(query, filter) {
  return t(query.trim() || filter === "all" ? "items.noMatches" : "stock.noneInFilter");
}

const NO_PRODUCTS = [];

// Under 39's title, for a salesperson only: the soft grey note.
function ViewOnlyNote({ className = "" }) {
  return <p data-view-only="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569] ${className}`}>{t("items.viewOnly")}</p>;
}

// A row of 39: with edit_items (the owner) it opens the item; otherwise it is plain text (view only).
function ItemRow({ edits, onOpen, className, ...props }) {
  return edits ? <button type="button" onClick={onOpen} className={className} {...props} /> : <div className={className} {...props} />;
}

// Not priced yet (null, or 0 in older data) reads "Set price" / "No price yet".
function itemPriceText(item, edits) {
  const price = itemPricePesewas(item);
  return price !== null ? formatGhs(price) : t(edits ? "items.setPrice" : "items.noPrice");
}

function MyItems({ params = {}, onBack, onNavigate, onUpdateParams }) {
  const edits = useCan("edit_items");
  const seesCost = useSeesRowCosts();
  const counts = useCan("count_stock");
  const [query, setQuery] = useState("");
  const result = useActiveProducts();
  const products = result?.products ?? NO_PRODUCTS;
  const { filter, choose: chooseFilter, items: filteredItems } = useItemFilter(products, query, params, onUpdateParams);

  // PHONE LAYOUT (39, 2 Dec 2026): with items, "+ New item" is a compact button in the title row ("+ New"
  // below 400px), then Find item, the filters, the list, "+ Add from starter list".
  // Empty list on 39 (17 Nov 2026): with no items the hint is plain text (17px, no box) right under the title
  // row, then Find item, a full-width "+ New item" and "+ Add from starter list"; the title row has no button.
  const { narrow } = useLayoutContext();
  // rules_global.button_system.open_text_sweep: "+ New item" is the add look (was solid green).
  const newItemButton = (
    <AddButton size="title" className={narrow ? "px-1.5" : "px-3"} aria-label={t("items.new")} onClick={() => onNavigate("NewItem")}>{narrow ? t("items.newShort") : t("items.new")}</AddButton>
  );
  const empty = Boolean(result) && !result.error && result.products.length === 0;
  const starterButton = (
    // rules_global.button_system.open_text_sweep: "+ Add from starter list" is the add look.
    <AddButton onClick={() => onNavigate("YourStarterList", { returnRoute: "MyItems" })}>{t("items.starterList")}</AddButton>
  );
  const emptyAddButtons = (
    <>
      <AddButton onClick={() => onNavigate("NewItem")}>{t("items.new")}</AddButton>
      {starterButton}
    </>
  );

  return (
    <PosPage className={`flex flex-col gap-3 ${products.length > 0 ? BOTTOM_ROW_PAGE : ""}`}>
      <ScreenHeader title={t("items.title")} onBack={onBack} action={empty || !edits ? null : newItemButton} />
      {!edits && <ViewOnlyNote />}
      {empty && <p data-empty-hint="" className="text-[17px] font-body">{t(edits ? "items.empty" : "items.emptyForSalesperson")}</p>}
      {/* Find item and the filters are one group: nothing sits between them. */}
      <div data-find-group="" className="flex flex-col gap-2">
        <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
          <Search size={24} aria-hidden="true" />
          <span className="sr-only">{t("items.find")}</span>
          <SearchInput thing="item" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
        </label>
        {products.length > 0 && <ItemFilterChips products={products} filter={filter} onChoose={chooseFilter} />}
      </div>
      {empty ? (edits && emptyAddButtons) : result === undefined ? (
        <p role="status" className="rounded-xl bg-slate-100 p-3 font-body">{t("items.loading")}</p>
      ) : result.error ? (
        <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{result.error}</p>
      ) : filteredItems.length ? (
        <div className="flex flex-col gap-2">
          {filteredItems.map((item) => {
            const warns = seesCost && warnsOfCost(item);
            return (
              // rules_global.visual_system point 4 (run 3): an Items row is a card, a 1px #E2E8F0 hairline (no 2px outline).
              <ItemRow key={item.id} edits={edits} onOpen={() => onNavigate("EditItem", { itemId: item.id })} className={`flex min-h-[60px] items-center gap-x-3 rounded-2xl border border-[#E2E8F0] bg-white px-3 text-left ${warns ? "flex-wrap" : ""}`}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <strong className="truncate text-lg font-name">{item.name}</strong>
                  {seesCost && hasNoCost(item) && <CostNotSetLine />}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 py-1.5">
                  <span className={`font-amount ${itemPricePesewas(item) !== null ? "text-emerald-900" : "text-[#0F172A]"}`}>
                    {itemPriceText(item, edits)}
                  </span>
                  <StockChip product={item} showUncounted />
                </span>
                {warns && <CostPriceWarning plain className="basis-full pb-2" />}
              </ItemRow>
            );
          })}
        </div>
      ) : (
        <p className="rounded-xl border-2 border-slate-300 bg-white p-4 font-body">{noItemsText(query, filter)}</p>
      )}
      {!empty && edits && starterButton}
      {/* The phone bottom bar (as 56 and 63), in the page column (PosPinnedBar): it sticks to the bottom of the
          page area, directly above the tab bar, and the list's end scrolls clear above it. */}
      {products.length > 0 && (
        <PosPinnedBar aboveTabBar data-stock-buttons="" className="border-t border-[#E2E8F0] pt-3">
          <StockUndoStrip className="-mx-4 -mt-3 mb-3 border-b border-[#E2E8F0] px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8" />
          <div className={`mx-auto grid max-w-3xl ${counts ? "grid-cols-2" : ""} gap-2`}>
            <PosSecondaryButton type="button" onClick={() => onNavigate("StockArrived")} className="h-12 min-h-12! whitespace-nowrap px-2!">{t("stock.arrived")}</PosSecondaryButton>
            {counts && <PosSecondaryButton type="button" onClick={() => onNavigate("CountStock")} className="h-12 min-h-12! whitespace-nowrap px-2!">{t("stock.count")}</PosSecondaryButton>}
          </div>
        </PosPinnedBar>
      )}
    </PosPage>
  );
}

// wide_layout.keyboard_and_mouse: Enter in a text field of the wide pane does not save (no Enter shortcut on
// D8); Save is pressed with the mouse, or with Enter or Space once it has focus.
function keepEnterInField(event) {
  if (event.key === "Enter" && event.target?.matches?.("input, textarea")) event.preventDefault();
}

// The Price field's text for a saved item ("" when it has no price yet).
function priceText(item) {
  const price = itemPricePesewas(item);
  return price !== null ? formatPesewasText(price) : "";
}

// The cost field's text for a saved item ("" when no cost is set; "0.00" for a real cost of 0).
function costText(item) {
  return formatPesewasText(item?.cost_price_pesewas);
}

// Wiring 39 COST NOT SET: the small grey line under the name when the item has no cost (0 is a cost).
function hasNoCost(item) {
  return !Number.isSafeInteger(item?.cost_price_pesewas);
}

// rules_global.stock_leftovers point 3: the cost lines under a row's name (Cost not set, and the warning when
// the item's current cost is at or above its price) are for set_costs with nobody else chosen on 87.
function useSeesRowCosts() {
  const seesCost = useCan("set_costs");
  return useOtherSellerChosen() === false && seesCost;
}

function CostNotSetLine() {
  return <span data-cost-not-set="" className="text-[15px] font-body leading-snug text-[#475569]">{t("items.costNotSet")}</span>;
}

// The warning has its own full-width line under the name and the price (the row wraps): beside them, in the
// rail's 260px list, it broke into a word a line.
function warnsOfCost(item) {
  return costNotBelowPrice(item.cost_price_pesewas, itemPricePesewas(item));
}

function itemValues(item) {
  return { name: item?.name ?? "", price: priceText(item), cost: costText(item), stock: itemStockValues(item) };
}

// pane (wide D8): the same form, fields, checks and save as 40 and 41, drawn inside the Items page's right
// pane instead of as its own page. onSaved(product) replaces Back; onDelete opens 42 over the page;
// onDeliveries opens the item's Deliveries (the page asks the leave question first).
// onDirtyChange(dirty) tells the page whether the values differ from the saved ones; savedNotice starts
// the pane with the quiet Saved line (a New item just saved, now shown as its Edit item).
function ItemEditor({ item, onBack, onNavigate, onSave, setupFlow = false, onCompleteSetup, pane = false, onSaved, onDelete, onDeliveries, onDirtyChange, savedNotice = false }) {
  // Delete is delete_records.
  const deletes = useCan("delete_records");
  // What you paid for one is set_costs: without it (the Free plan) the field is not drawn and the save
  // sends no cost, so the item keeps its saved cost exactly (never cleared, never queued).
  const seesCost = useCan("set_costs");
  const [name, setName] = useState(item?.name ?? "");
  const [price, setPrice] = useState(() => priceText(item));
  // Wiring 40/41 COST PRICE: part of the draft, so the leave question covers it too.
  const [cost, setCost] = useState(() => costText(item));
  const [stock, setStock] = useState(() => itemStockValues(item));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  // The saved values (what the owner would lose); typing a value back to them is not a change.
  const [baseline, setBaseline] = useState(() => itemValues(item));
  const dirty = name !== baseline.name || price !== baseline.price || cost !== baseline.cost || !sameStockValues(stock, baseline.stock);
  const [showSaved, setShowSaved] = useState(savedNotice);
  // rules_global.leave_question: the phone 40 and 41 ask before an exit drops the typed values (on wide
  // the Items page asks for its pane).
  const leaveGuard = useLeaveGuard(dirty, t("items.leaveQuestion"), { enabled: !pane });
  useEffect(() => {
    if (!pane) return undefined;
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [pane, dirty]);
  // rules_global.form_errors: the same checks as the save (normalizeProductInput), one per field, so
  // a name problem goes once the name is fixed and a price problem once the price is.
  const formErrors = useFormErrors([
    ["name", productInputProblem({ name, price: "" })],
    ["price", productInputProblem({ name: "x", price })],
    ["cost", seesCost ? productInputProblem({ name: "x", cost }) : ""],
    ...itemStockProblems(stock)
  ]);

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setError("");
    if (!formErrors.check()) return;
    setSaving(true);
    setError("");
    try {
      // An empty cost is sent as "" and saved as null (Cost not set), never as zero. A hidden cost is
      // not sent at all (the saved one stays).
      const stockInput = itemStockInput(stock, baseline.stock);
      const saved = await onSave({ name, price, ...(seesCost && { cost }), ...(stockInput && { stock: stockInput }) });
      if (pane) {
        // The pane stays on the saved item showing what was saved; the values are the new baseline.
        const next = saved ? itemValues(saved) : { name, price, cost, stock };
        setStock(next.stock);
        setName(next.name);
        setPrice(next.price);
        setCost(next.cost);
        setBaseline(next);
        setShowSaved(true);
        onSaved?.(saved);
      } else {
        // Saved: nothing is lost by leaving now.
        leaveGuard.release();
        if (setupFlow) await onCompleteSetup();
        else onBack();
      }
    } catch (saveError) {
      console.error("Could not save this item.", saveError);
      setError(saveError instanceof TypeError ? saveError.message : t("items.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const errorId = `item-error${pane ? "-pane" : ""}`;
  const fields = (
    <>
      <label className="block">
        <span className="mb-1 block text-lg font-name">{t("items.name")}</span>
        <TextInput fieldType="itemName" maxLength="80" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} {...fieldErrorProps(formErrors.field === "name", errorId)} className="h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg" />
      </label>
      <label className="block">
        <span className="mb-1 block text-lg font-name">{t("items.price")}</span>
        <MoneyField label={t("items.price")} value={price} onValue={(value) => { setPrice(value); setError(""); }} {...fieldErrorProps(formErrors.field === "price", errorId)} boxClassName="h-14 rounded-2xl border border-slate-500 px-3" textClassName="text-lg font-input" />
      </label>
      {/* Wiring 40/41 COST PRICE: optional, under Price; on the wide pane half the pane width. */}
      {seesCost && (() => {
        const costWarns = costNotBelowPrice(amountTextPesewas(cost), amountTextPesewas(price));
        const hintId = `${costWarns ? "cost-warning" : "cost-helper"}${pane ? "-pane" : ""}`;
        return <label data-cost-field="" className={`block min-w-0${pane ? " w-full @[440px]:w-1/2" : ""}`}>
        {/* On the wide pane the field is half the pane, but its label line may use the whole pane width, so
            "(optional)" stays on the line with Inter when it fits and wraps only when it does not. */}
        <span data-cost-title="" className={`mb-1 block text-lg font-name${pane ? " @[440px]:w-max @[440px]:max-w-[200%]" : ""}`}>{t("items.cost")} <span className="text-[15px] font-body text-[#475569]">{t("items.optional")}</span></span>
        <MoneyField label={t("items.cost")} value={cost} onValue={(value) => { setCost(value); setError(""); }} {...fieldErrorProps(formErrors.field === "cost", errorId, hintId)} boxClassName="h-14 rounded-2xl border border-slate-500 px-3" textClassName="text-lg font-input" />
        {/* The warning REPLACES the helper line: one line under the field, never both (not in the DOM). */}
        {costWarns
          ? <CostPriceWarning id={hintId} className="mt-2" />
          : <span id={hintId} data-cost-helper="" className="mt-1 block text-[15px] font-body leading-snug text-[#475569]">{t("items.costHelper")}</span>}
      </label>;
      })()}
      <ItemStockFields values={stock} onChange={(next) => { setStock(next); setError(""); }} pane={pane} errorField={formErrors.field} errorId={errorId} />
      <DeliveriesRow item={item} pane={pane} disabled={saving} onOpen={pane ? onDeliveries : () => leaveGuard.askFirst(() => onNavigate("ItemDeliveries", { itemId: item.id }))} />
      {(formErrors.message || error) && <p id={formErrors.message ? errorId : undefined} role="alert" className={`rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950${pane ? " text-[17px]" : ""}`}>{formErrors.message || error}</p>}
    </>
  );

  // Wide D8 pane: title, then the phone's fields (Price full width: the wide form has exactly the phone's
  // fields), the fields scroll by themselves and the buttons stay at the bottom of the pane: Delete item
  // outlined red at the left (not on New item), Save at the right. Save is first in the DOM, the row reverses.
  if (pane) {
    return (
      <form data-items-pane="" aria-labelledby="item-pane-title" onSubmit={(event) => void submit(event)} onKeyDown={keepEnterInField} className="@container flex min-h-0 min-w-0 flex-col rounded-[20px] border-2 border-slate-300 bg-white">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
          {/* shrink-0: line-clamp hides overflow, so without it the flex column squeezes the title away. */}
          <h2 id="item-pane-title" className="line-clamp-2 shrink-0 break-words text-[24px] font-title leading-tight text-[#0F172A]">{item ? t("items.editTitle", { name: item.name }) : t("items.new")}</h2>
          {fields}
        </div>
        <div data-items-pane-actions="" className="flex flex-col gap-2 border-t-2 border-slate-200 px-6 py-4">
          <div data-items-pane-buttons="" className="flex flex-col gap-4 @[440px]:flex-row-reverse @[440px]:items-center @[440px]:justify-between">
            <PosPrimaryButton type="submit" disabled={saving} className="w-full @[440px]:w-auto @[440px]:min-w-[160px] @[440px]:max-w-[240px]">
              <Check size={24} aria-hidden="true" />{saving ? t("items.saving") : t("items.save")}
            </PosPrimaryButton>
            {item && deletes ? (
              <PosSecondaryButton type="button" data-delete-item="" disabled={saving} onClick={onDelete} tone="danger" className="w-full whitespace-nowrap @[440px]:w-auto @[440px]:max-w-[240px]">
                <Trash2 size={20} aria-hidden="true" />{t("items.delete")}
              </PosSecondaryButton>
            ) : <span className="hidden @[440px]:block" />}
          </div>
          {/* The quiet Saved line (no toast); its space is kept so the buttons never move. */}
          <p role="status" data-items-saved="" className="min-h-[26px] text-right text-[17px] font-button text-slate-600">{showSaved && !dirty ? t("items.saved") : ""}</p>
        </div>
      </form>
    );
  }

  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={item ? item.name : t("items.new")} onBack={onBack} />
      <form onSubmit={(event) => void submit(event)} className="flex flex-1 flex-col gap-3">
        {fields}
        <div className="mt-auto flex flex-col gap-4">
          <PosPrimaryButton type="submit" disabled={saving}>
            <Check size={24} aria-hidden="true" />{saving ? t("items.saving") : t("items.save")}
          </PosPrimaryButton>
          {item && deletes && (
            <PosSecondaryButton type="button" disabled={saving} onClick={() => onNavigate("DeleteItem", { itemId: item.id, itemName: item.name })} tone="danger">
              <Trash2 size={20} aria-hidden="true" />{t("items.delete")}
            </PosSecondaryButton>
          )}
        </div>
      </form>
    </PosPage>
  );
}

function DeleteItem({ itemId, itemName, onBack, onReturnToItems, onDelete, dialog = false, returnFocus }) {
  const [busy, setBusy] = useState(false);
  useBackBlock(busy);
  const [error, setError] = useState("");

  async function confirmDelete() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onDelete(itemId);
      onReturnToItems();
    } catch (deleteError) {
      console.error("Could not remove this item.", deleteError);
      setError(deleteError instanceof TypeError ? deleteError.message : t("items.deleteFailed"));
    } finally {
      setBusy(false);
    }
  }

  const body = (
    <>
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-status-red-200 text-status-red-950"><Trash2 size={32} aria-hidden="true" /></div>
        <h2 id="delete-item-title" className="text-2xl font-title">{t("items.deleteConfirm", { name: itemName })}</h2>
        <p className="text-base text-slate-800">{t("items.deleteExplanation")}</p>
        {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void confirmDelete()} className="min-h-14 rounded-2xl border-[3px] border-status-red-900 bg-white px-4 text-lg font-button text-status-red-900 disabled:opacity-50">
          {busy ? t("items.deleting") : t("items.confirmDelete")}
        </button>
        <PosPrimaryButton type="button" disabled={busy} onClick={onBack} className="min-h-20 text-xl">{t("items.keep", { name: shortSaveName(itemName) })}</PosPrimaryButton>
    </>
  );
  // wide_layout.page_types.dialog: on wide 42 is the shared WideDialog over the item's page; Escape and
  // a scrim click are Keep (Back), not while the item is being removed.
  if (dialog) {
    return (
      <WideDialog role="alertdialog" labelledBy="delete-item-title" returnFocus={returnFocus} onClose={() => { if (!busy) onBack(); }}>
        <div className="flex flex-col gap-3 text-center">{body}</div>
      </WideDialog>
    );
  }
  // Wiring 42 LAYOUT (12 Dec 2026): on the phone the whole block sits at the bottom, in thumb reach, Yes,
  // delete above and Keep last, 16px apart, so a stray second tap where Delete item (now the last control
  // on 40) was lands on Keep, never on Yes, delete.
  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={itemName} onBack={onBack} />
      <section role="alertdialog" aria-modal="true" aria-labelledby="delete-item-title" data-delete-item-block="" className="mt-auto flex flex-col gap-4 rounded-3xl border border-[#E2E8F0] bg-white p-5 text-center">
        {body}
      </section>
    </PosPage>
  );
}

const GROUP_PREVIEW_COUNT = 3;

function StarterList({ grouped = false, params, onBack, onAdd, onCompleteSetup }) {
  const result = useActiveProducts();
  const isSetup = params.setupFlow === true && params.starterCategories?.length > 0;
  const merged = useMemo(() => (isSetup
    ? mergeStarterItems(params.starterCategories)
    : { core: [], more: getAllStarterItems() }), [isSetup, params.starterCategories]);
  const [selected, setSelected] = useState(() => new Set(merged.core.map(({ name }) => name.toLowerCase())));
  const [showMore, setShowMore] = useState(!isSetup);
  // 52: categories whose full list is shown ("Show all {category}").
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const existingNames = new Set((result?.products ?? []).map((product) => product.name.trim().toLowerCase()));
  const isAvailable = ({ name }) => !existingNames.has(name.toLowerCase());
  const availableItems = [...merged.core, ...merged.more].filter(isAvailable);
  const searchText = query.trim().toLowerCase();
  const matches = ({ name }) => !searchText || name.toLowerCase().includes(searchText);
  const visibleCore = merged.core.filter(isAvailable).filter(matches);
  const hiddenMore = merged.more.filter(isAvailable);
  const visibleMore = (showMore ? hiddenMore : []).filter(matches);
  const groupedCore = grouped
    ? groupCoreItemsByCategory(params.starterCategories ?? []).map(({ category, items }) => ({ category, items: items.filter(isAvailable) })).filter(({ items }) => items.length)
    : [];
  const selectedItems = availableItems.filter(({ name }) => selected.has(name.toLowerCase()));
  const selectedCount = selectedItems.length;

  function toggle(name) {
    setSelected((current) => {
      const next = new Set(current);
      const itemKey = name.toLowerCase();
      if (next.has(itemKey)) next.delete(itemKey);
      else next.add(itemKey);
      return next;
    });
  }

  function renderItem({ name }) {
    const checked = selected.has(name.toLowerCase());
    return (
      <button key={name} type="button" aria-pressed={checked} onClick={() => toggle(name)} className={`flex min-h-14 items-center gap-3 rounded-2xl ${STARTER_ROW} px-3 text-left text-lg font-name`}>
        <span data-tick-box="" className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border-[3px] ${checked ? "border-emerald-900 bg-emerald-900 text-white" : "border-slate-500 bg-white"}`}>
          {checked && <Check size={21} aria-hidden="true" />}
        </span>{name}
      </button>
    );
  }

  async function addSelected() {
    if (saving || selectedCount === 0) return;
    setSaving(true);
    setError("");
    try {
      await onAdd(selectedItems);
      if (params.setupFlow) await onCompleteSetup({ starterCategories: params.starterCategories });
      else onBack();
    } catch (saveError) {
      console.error("Could not add starter items.", saveError);
      setError(params.setupFlow ? t("setup.saveFailed") : t("items.starterFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function finishSetup() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onCompleteSetup({ starterCategories: params.starterCategories });
    } catch (saveError) {
      console.error("Could not finish POS setup.", saveError);
      setError(t("setup.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={t("items.starterTitle")} onBack={onBack} />
      <p className="text-base text-slate-800">{t("items.starterHint")}</p>
      {result === undefined ? <p role="status">{t("items.loading")}</p> : (
        <div className="flex flex-col gap-2">
          {!isSetup && (
            <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
              <Search size={24} aria-hidden="true" />
              <span className="sr-only">{t("items.starterSearch")}</span>
              <SearchInput thing="starterItem" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
            </label>
          )}
          {grouped && isSetup ? groupedCore.map(({ category, items }) => {
            const expanded = expandedGroups.has(category);
            return (
              <section key={category} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-xl font-name">{category}</h2>
                  <span className="text-base text-slate-700">{t("items.groupCount", { count: items.length })}</span>
                </div>
                {(expanded ? items : items.slice(0, GROUP_PREVIEW_COUNT)).map(renderItem)}
                {items.length > GROUP_PREVIEW_COUNT && (expanded ? (
                  <PosSecondaryButton
                    type="button"
                    aria-expanded
                    onClick={() => setExpandedGroups((current) => {
                      const next = new Set(current);
                      next.delete(category);
                      return next;
                    })}
                  >
                    {t("items.showFewer")}
                  </PosSecondaryButton>
                ) : (
                  <PosSecondaryButton
                    type="button"
                    aria-label={t("items.showAllCategory", { category })}
                    aria-expanded={false}
                    onClick={() => setExpandedGroups((current) => new Set(current).add(category))}
                  >
                    {t("items.showAll", { count: items.length })}
                  </PosSecondaryButton>
                ))}
              </section>
            );
          }) : (
            <>
              {visibleCore.map(renderItem)}
              {visibleMore.map(renderItem)}
              {isSetup && !showMore && hiddenMore.length > 0 && (
                <PosSecondaryButton type="button" onClick={() => setShowMore(true)}>{t("items.showMore", { count: hiddenMore.length })}</PosSecondaryButton>
              )}
            </>
          )}
          {!availableItems.length && <p className="rounded-xl border-2 border-slate-300 bg-white p-4 font-body">{t("items.starterEmpty")}</p>}
          {availableItems.length > 0 && !visibleCore.length && !visibleMore.length && searchText && (
            <p className="rounded-xl border-2 border-slate-300 bg-white p-4 font-body">{t("items.starterNoMatch")}</p>
          )}
        </div>
      )}
      <p className="text-sm text-slate-700">{t("items.priceLater")}</p>
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      <PosPrimaryButton type="button" disabled={saving || result === undefined || selectedCount === 0} aria-describedby={!saving && result !== undefined && selectedCount === 0 ? "starter-continue-why" : undefined} onClick={() => void addSelected()} className="mt-auto">
        {saving ? t("items.saving") : t("setup.continueCount", { count: selectedCount })}
      </PosPrimaryButton>
      {!saving && result !== undefined && selectedCount === 0 && <p id="starter-continue-why" data-field-reason="" className="text-center text-[15px] font-body text-[#475569]">{t("items.tickToAdd")}</p>}
      {params.setupFlow && (
        <LeaveButton disabled={saving} onClick={() => void finishSetup()}>
          {t("setup.finish")}
        </LeaveButton>
      )}
    </PosPage>
  );
}

// The categories saved at setup (preferences.loadStarterCategories); undefined while loading.
function useSetupCategories() {
  return useLiveQuery(async () => {
    try {
      return { setupCategories: await loadStarterCategories() };
    } catch (error) {
      console.error("Could not load the setup categories.", error);
      return { setupCategories: [] };
    }
  }, ["starterCategories"], undefined);
}

// rules_global.visual_system points 2 and 14 (run 3): the starter category chips are chips like every other:
// the secondary tint when not chosen; chosen = the selected fill, the 2px dark-green border and the tick (the
// dark-green filled chip is gone: a filled dark-green button means the one primary action).
const chipClass = (pressed) => `inline-flex min-h-11 items-center gap-1 rounded-full border-2 px-4 text-base font-button ${pressed ? VIEW_SELECTED_LOOK : `border-transparent ${SECONDARY_TINT}`}`;
// A starter list row (a tappable choice with its tick box): the secondary tint, no outline (point 2).
const STARTER_ROW = SECONDARY_TINT;

// 36 opened from My items 39, the second mode of the starter list (decided 20 Nov 2026; setup 35/36/51/52
// unchanged): "Add from starter list", nothing ticked, category chips (All, the setup categories or the
// popular ones, More categories), search across every category, items already in My items shown as
// "Added" and not tickable (name, case ignored), "Add N items" disabled at 0, Back only, back to 39.
// "Add N items" is pinned (7 Dec 2026): a bar at the bottom of the screen, with the reason line at 0.
// dialog (wide D8): the same content as a WideDialog over the Items page; Back, Escape and the scrim close it.
function StarterBrowse({ onBack, onAdd, dialog = false }) {
  const result = useActiveProducts();
  const setup = useSetupCategories();
  const chips = useMemo(() => starterChipCategories(setup?.setupCategories), [setup]);
  const [chip, setChip] = useState("all");
  const [moreOpen, setMoreOpen] = useState(false);
  const [selected, setSelected] = useState(() => new Map());
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const { wide } = useLayoutContext();
  const keyboard = useKeyboardInset();
  const existingNames = new Set((result?.products ?? []).map((product) => product.name.trim().toLowerCase()));
  const isAdded =({ name }) => existingNames.has(name.trim().toLowerCase());
  const searchText = query.trim().toLowerCase();
  const items = searchText
    ? starterItemsForChip("all", chips).filter(({ name }) => name.toLowerCase().includes(searchText))
    : starterItemsForChip(chip, chips);
  // Ticks are kept by name; an item that is now in My items never counts.
  const selectedItems = [...selected.values()].filter((item) => !isAdded(item));
  const selectedCount = selectedItems.length;

  function toggle(item) {
    if (isAdded(item)) return;
    setSelected((current) => {
      const next = new Map(current);
      const itemKey = item.name.toLowerCase();
      if (next.has(itemKey)) next.delete(itemKey);
      else next.set(itemKey, { name: item.name, category: item.category });
      return next;
    });
  }

  function pickChip(id) {
    setChip(id);
    if (id === "more") setMoreOpen(true);
    else if (!chips.more.some((category) => category.id === id)) setMoreOpen(false);
  }

  async function addSelected() {
    if (saving || selectedCount === 0) return;
    setSaving(true);
    setError("");
    try {
      await onAdd(selectedItems);
      onBack();
    } catch (saveError) {
      console.error("Could not add starter items.", saveError);
      setError(t("items.starterFailed"));
    } finally {
      setSaving(false);
    }
  }

  const needsTick = result !== undefined && selectedCount === 0;

  const chipButton = ({ id, name }) => (
    <button key={id} type="button" aria-pressed={chip === id} onClick={() => pickChip(id)} className={chipClass(chip === id)}>{chip === id && <TickBadge data-chip-tick="" />}{name}</button>
  );

  const body = (
    <>
      <p className={dialog ? "text-[17px] text-slate-800" : "text-base text-slate-800"}>{t("items.starterBrowseHint")}</p>
      {result === undefined || setup === undefined ? <p role="status">{t("items.loading")}</p> : (
        <div className={dialog ? "-m-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-1" : "flex flex-col gap-2"}>
          <div role="group" aria-label={t("items.starterCategories")} className="flex flex-wrap gap-2">
            {chipButton({ id: "all", name: t("items.starterAll") })}
            {chips.chosen.map(chipButton)}
            <button type="button" aria-pressed={chip === "more"} aria-expanded={moreOpen} onClick={() => pickChip("more")} className={chipClass(chip === "more")}>{chip === "more" && <TickBadge data-chip-tick="" />}{t("setup.moreCategories")}</button>
          </div>
          {moreOpen && (
            <div role="group" aria-label={t("setup.moreCategories")} className="flex flex-wrap gap-2">
              {chips.more.map(chipButton)}
            </div>
          )}
          <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
            <Search size={24} aria-hidden="true" />
            <span className="sr-only">{t("items.starterSearch")}</span>
            <SearchInput thing="starterItem" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
          </label>
          {items.map((item) => {
            if (isAdded(item)) {
              return (
                // Not a control: already in My items, so it cannot be ticked again.
                <div key={item.name} data-added="" className="flex min-h-14 items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-slate-50 px-3 text-lg font-name text-slate-700">
                  <span className="min-w-0 flex-1 break-words">{item.name}</span>
                  <span className="shrink-0 rounded-full bg-slate-200 px-3 py-0.5 text-base font-button text-slate-800">{t("items.added")}</span>
                </div>
              );
            }
            const checked = selected.has(item.name.toLowerCase());
            return (
              <button key={item.name} type="button" aria-pressed={checked} onClick={() => toggle(item)} className={`flex min-h-14 items-center gap-3 rounded-2xl ${STARTER_ROW} px-3 text-left text-lg font-name`}>
                <span data-tick-box="" className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border-[3px] ${checked ? "border-emerald-900 bg-emerald-900 text-white" : "border-slate-500 bg-white"}`}>
                  {checked && <Check size={21} aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1 break-words">{item.name}</span>
              </button>
            );
          })}
          {!items.length && searchText && <p className="rounded-xl border-2 border-slate-300 bg-white p-4 font-body">{t("items.starterNoMatch")}</p>}
        </div>
      )}
      <p className="text-sm text-slate-700">{t("items.priceLater")}</p>
      {/* The pinned bar. On a page it is sticky inside the page area, so it stays inside the pane and takes
          its own room after the list; with the keyboard up it moves above it, and the margin keeps the
          list's end reachable. In the dialog the list scrolls by itself above it. */}
      <div
        data-pinned-add=""
        style={!dialog && keyboard ? { bottom: keyboard, marginBottom: keyboard } : undefined}
        className={`flex shrink-0 flex-col gap-1 border-t border-[#E2E8F0] bg-white pt-2 ${dialog ? "" : "safe-bottom sticky bottom-0 z-10 -mx-4 mt-auto px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"}`}
      >
        {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
        {needsTick && <p id="starter-add-reason" className={`text-[15px] font-body text-[#475569] ${wide ? "text-right" : "text-center"}`}>{t("items.tickToAdd")}</p>}
        <PosPrimaryButton type="button" disabled={saving || result === undefined || selectedCount === 0} aria-describedby={needsTick ? "starter-add-reason" : undefined} onClick={() => void addSelected()} className={`h-12 min-h-12! ${wide ? "max-w-[240px] self-end" : ""}`}>
          <span aria-live="polite" aria-atomic="true">{saving ? t("items.saving") : t(selectedCount === 1 ? "items.addOne" : "items.addCount", { count: selectedCount })}</span>
        </PosPrimaryButton>
      </div>
    </>
  );
  if (dialog) {
    return (
      <WideDialog labelledBy="starter-browse-title" onClose={() => { if (!saving) onBack(); }}>
        {/* Wide dialog: the header button is Close; the list scrolls by itself and the action stays in view. */}
        <div style={keyboard ? { maxHeight: `calc(100dvh - ${84 + keyboard}px)`, marginBottom: keyboard } : undefined} className="flex max-h-[calc(100dvh-84px)] min-h-0 min-w-0 flex-col gap-3">
          <div className="flex shrink-0 items-center gap-3">
            <PosSecondaryButton type="button" onClick={onBack} disabled={saving}><X size={22} aria-hidden="true" />{t("collect.close")}</PosSecondaryButton>
            <h2 id="starter-browse-title" className="line-clamp-2 min-w-0 break-words text-2xl font-title leading-tight">{t("items.starterBrowseTitle")}</h2>
          </div>
          {body}
        </div>
      </WideDialog>
    );
  }
  return (
    // The page must not be its own scroll box, or the bar would not stick to the page area; no bottom
    // padding, so the bar sits at the very bottom.
    <PosPage className="flex flex-col gap-3 overflow-x-clip! overflow-y-visible! pb-0! lg:pb-0!">
      <ScreenHeader title={t("items.starterBrowseTitle")} onBack={onBack} />
      {body}
    </PosPage>
  );
}

// Wide D8 (wide_layout.screens "39, 40, 41 Items", list_with_detail): one page on the 39 route when the
// layout mode is not phone. Left: Find item and the rows (the list scrolls by itself). Right: Edit item
// or New item, the phone's own form (ItemEditor pane). The selection is this route's own params
// (itemsSelected: an item id or "new"), changed by replacing the current entry like Owed's, so it
// survives a trip away and Back. Nothing is selected on first opening.
// Add from starter list (36) and Delete item (42) are WideDialogs over this page.
// Unsaved changes: another row, New item, Back or another page (useLeaveGuard) with values that
// differ from the saved ones asks the leave question first; with nothing changed it just goes.
// Without edit_items (a salesperson) the list is view only: no pane, no New item, no starter list.
function ItemsWide({ mode, params, onNavigate, onUpdateParams }) {
  const edits = useCan("edit_items");
  const seesCost = useSeesRowCosts();
  const counts = useCan("count_stock");
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState(null);
  // The item just removed by 42: left out of the rows in the same render that closes the dialog, so its
  // return focus does not land on the old row before the live query drops it (focus then goes to the heading).
  const [removedId, setRemovedId] = useState(null);
  const [starterOpen, setStarterOpen] = useState(false);
  // The item whose Save just finished: its pane shows the quiet Saved line.
  const [justSaved, setJustSaved] = useState(null);
  // rules_global.leave_question: the pane's unsaved values, asked about by the one dialog in PosApp
  // (a device Back with it open is Stay there).
  const [dirty, setDirty] = useState(false);
  const { askFirst, asking } = useLeaveGuard(dirty, t("items.leaveQuestion"));
  const blocked = Boolean(deleting || asking || starterOpen);
  const result = useActiveProducts();
  const products = useMemo(() => (result?.products ?? []).filter((item) => item.id !== removedId), [result, removedId]);
  const { filter, choose: chooseFilter, items: filteredItems } = useItemFilter(products, query, params, onUpdateParams);
  const rail = mode !== "sidebar";
  const selected = edits ? params.itemsSelected : undefined;
  const ready = Boolean(result) && !result.error;
  const count = ready ? products.length : null;
  const select = (next) => { setJustSaved(null); onUpdateParams?.({ itemsSelected: next }); };
  // A row or New item: the one already shown does nothing; another asks first when there are changes.
  const choose = (next) => { if (next !== selected) askFirst(() => select(next)); };
  const onDirtyChange = setDirty;
  // After Save the saved item stays selected (a new item becomes its own Edit item) with the Saved line.
  const onSaved = (saved) => {
    if (!saved) return;
    onUpdateParams?.({ itemsSelected: saved.id });
    setJustSaved(saved.id);
  };
  // After Undo of a Stock arrived the pane reads its item again: the form copies the cost and price when it
  // opens, and its next Save would write the undone ones back.
  const [paneVersion, setPaneVersion] = useState(0);
  const reopenPane = () => { setJustSaved(null); setPaneVersion((version) => version + 1); };

  return (
    <PosPage wide rail={rail} style={{ height: "100dvh" }} className="flex flex-col gap-5 tabular-nums">
      <div data-items-top="" inert={blocked || undefined} aria-hidden={blocked || undefined} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="text-[30px] font-title leading-tight text-[#0F172A]">{t("items.wideTitle")}</h1>
          {count !== null && (
            <p data-items-count="" className="whitespace-nowrap text-[17px] text-slate-600">
              {rail ? <>{count}<span className="sr-only"> {t(count === 1 ? "items.countOne" : "items.countMany", { count }).replace(/^\d+ /, "")}</span></> : t(count === 1 ? "items.countOne" : "items.countMany", { count })}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {products.length > 0 && (
            <>
              <PosSecondaryButton type="button" onClick={() => askFirst(() => onNavigate("StockArrived"))} className="whitespace-nowrap">{t("stock.arrived")}</PosSecondaryButton>
              {counts && <PosSecondaryButton type="button" onClick={() => askFirst(() => onNavigate("CountStock"))} className="whitespace-nowrap">{t("stock.count")}</PosSecondaryButton>}
            </>
          )}
          {edits && <PosSecondaryButton type="button" aria-label={t("items.starterList")} onClick={() => setStarterOpen(true)} className="whitespace-nowrap">
            {rail ? t("items.starterShort") : t("items.starterList")}
          </PosSecondaryButton>}
          {/* Wide: + New item is the one solid green primary button; while its form is open it keeps a darker, ringed pressed look. */}
          {edits && <PosPrimaryButton type="button" aria-pressed={selected === "new"} onClick={() => choose("new")} className={`min-h-[52px]! w-auto! max-w-60 whitespace-nowrap ${selected === "new" ? "bg-emerald-950! ring-4 ring-emerald-300" : ""}`}><span aria-hidden="true">+</span> {t("items.new")}</PosPrimaryButton>}
        </div>
      </div>
      {!edits && <ViewOnlyNote className="max-w-[640px] shrink-0" />}
      <div data-items-columns="" inert={blocked || undefined} aria-hidden={blocked || undefined} className="grid min-h-0 min-w-0 flex-1 gap-6" style={{ gridTemplateColumns: !edits ? "minmax(0, 640px)" : rail ? "260px minmax(0, 1fr)" : "clamp(340px, 36%, 400px) minmax(0, 1fr)" }}>
        <section data-items-list="" aria-label={t("items.wideTitle")} className="flex min-h-0 min-w-0 flex-col gap-3">
          <label className="flex min-h-14 shrink-0 items-center gap-2 rounded-2xl border-2 border-slate-500 bg-white px-3">
            <Search size={24} aria-hidden="true" />
            <span className="sr-only">{t("items.find")}</span>
            <SearchInput thing="item" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
          </label>
          {products.length > 0 && <ItemFilterChips products={products} filter={filter} onChoose={chooseFilter} />}
          {result === undefined ? (
            <p role="status" className="rounded-xl bg-slate-100 p-3 text-[17px] font-body">{t("items.loading")}</p>
          ) : result.error ? (
            <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{result.error}</p>
          ) : products.length === 0 ? (
            <p data-empty-hint="" className="text-[17px] font-body">{t(edits ? "items.empty" : "items.emptyForSalesperson")}</p>
          ) : filteredItems.length ? (
            <div data-items-rows="" className="-m-1 flex min-h-0 flex-col gap-2 overflow-y-auto p-1">
              {filteredItems.map((item) => {
                const current = selected === item.id;
                const warns = seesCost && warnsOfCost(item);
                return (
                  <ItemRow
                    key={item.id}
                    edits={edits}
                    data-item-row={item.id}
                    aria-current={current ? "true" : undefined}
                    onOpen={() => choose(item.id)}
                    className={`flex min-h-[60px] shrink-0 items-center gap-x-3 rounded-2xl px-3 text-left ${warns ? "flex-wrap" : ""} ${current ? "border-[3px] border-emerald-900 bg-green-50" : `border-2 border-slate-300 bg-white ${edits ? "hover:bg-slate-50" : ""}`}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <strong className="truncate text-[18px] font-name text-[#0F172A]">{item.name}</strong>
                      {seesCost && hasNoCost(item) && <CostNotSetLine />}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 py-1.5">
                      <span className="text-[17px] font-amount text-[#0F172A]">
                        {itemPriceText(item, edits)}
                      </span>
                      <StockChip product={item} showUncounted />
                    </span>
                    {warns && <CostPriceWarning plain className="basis-full pb-2" />}
                  </ItemRow>
                );
              })}
            </div>
          ) : (
            <p className="rounded-xl border-2 border-slate-300 bg-white p-4 text-[17px] font-body">{noItemsText(query, filter)}</p>
          )}
          {/* An open item may hold typed values, which the Undo's cost and price would make out of date. */}
          <StockUndoStrip className="shrink-0 rounded-2xl border border-[#E2E8F0] px-3" askFirst={isRecordId(selected) ? askFirst : undefined} onSettled={reopenPane} />
        </section>
        {edits && <div data-items-detail="" className="flex min-h-0 min-w-0 flex-col">
          {selected === "new" ? (
            <ItemEditor key="new" pane onSave={createProduct} onSaved={onSaved} onDirtyChange={onDirtyChange} />
          ) : isRecordId(selected) ? (
            <EditItem key={`${selected}:${paneVersion}`} pane itemId={selected} savedNotice={justSaved === selected} onSaved={onSaved} onDirtyChange={onDirtyChange} onDelete={(item) => setDeleting({ id: item.id, name: item.name })} onDeliveries={() => askFirst(() => onNavigate("ItemDeliveries", { itemId: selected }))} />
          ) : (
            // Nothing selected (first opening): only this plain text, no box; no item is chosen for the owner.
            <p data-items-choose="" className="px-2 py-6 text-[19px] font-body text-[#334155]">{t("items.choose")}</p>
          )}
        </div>}
      </div>
      {deleting && (
        <DeleteItem
          dialog
          itemId={deleting.id}
          itemName={deleting.name}
          onBack={() => setDeleting(null)}
          onReturnToItems={() => { setRemovedId(deleting.id); setDeleting(null); select(undefined); }}
          onDelete={removeProduct}
          returnFocus={`[data-item-row="${deleting.id}"]`}
        />
      )}
      {/* Add from starter list over the same page: the pane and any unsaved edit in it stay as they are. */}
      {starterOpen && <StarterBrowse dialog onBack={() => setStarterOpen(false)} onAdd={addStarterProducts} />}
    </PosPage>
  );
}

export default function ItemScreens({ route, params = {}, onBack, onNavigate, onReturnToItems, onCompleteSetup, onUpdateParams, wide = false, layoutMode = "phone" }) {
  if (wide && route === "MyItems") return <ItemsWide mode={layoutMode} params={params} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />;
  if (route === "MyItems") return <MyItems params={params} onBack={onBack} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />;
  if (route === "NewItem") return <ItemEditor onBack={onBack} onSave={createProduct} onNavigate={onNavigate} setupFlow={params.setupFlow === true} onCompleteSetup={onCompleteSetup} />;
  // Wide: 40 and 42 become 39 with the item selected (PosApp); nothing is drawn for the moment between.
  if (wide && (route === "EditItem" || route === "DeleteItem")) return null;
  if (route === "EditItem") {
    return <EditItem itemId={params.itemId} onBack={onBack} onNavigate={onNavigate} />;
  }
  if (route === "DeleteItem") {
    return <DeleteItem itemId={params.itemId} itemName={params.itemName ?? t("items.nameFallback")} onBack={onBack} onReturnToItems={onReturnToItems} onDelete={removeProduct} />;
  }
  if (route === "YourStarterListGrouped") return <StarterList grouped params={params} onBack={onBack} onAdd={addStarterProducts} onCompleteSetup={onCompleteSetup} />;
  if (route === "YourStarterList" && params.setupFlow !== true) return <StarterBrowse onBack={onBack} onAdd={addStarterProducts} />;
  if (route === "YourStarterList") return <StarterList params={params} onBack={onBack} onAdd={addStarterProducts} onCompleteSetup={onCompleteSetup} />;
  return null;
}

function EditItem({ itemId, onBack, onNavigate, pane = false, onSaved, onDelete, onDeliveries, onDirtyChange, savedNotice = false }) {
  const item = useLiveQuery(() => isRecordId(itemId) ? db.products.get(itemId) : null, [itemId], undefined);
  if (pane) {
    if (item === undefined) return <p role="status" className="text-[17px]">{t("items.loading")}</p>;
    if (!item || isDeleted(item)) return <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("items.notFound")}</p>;
    return <ItemEditor key={item.id} pane item={item} savedNotice={savedNotice} onSave={(input) => updateProduct(item.id, input)} onSaved={onSaved} onDirtyChange={onDirtyChange} onDelete={() => onDelete?.(item)} onDeliveries={onDeliveries} />;
  }
  if (item === undefined) return <PosPage><p role="status">{t("items.loading")}</p></PosPage>;
  if (!item || isDeleted(item)) {
    return <PosPage className="flex flex-col gap-3"><ScreenHeader title={t("items.title")} onBack={onBack} /><p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{t("items.notFound")}</p></PosPage>;
  }
  return <ItemEditor key={item.id} item={item} onBack={onBack} onNavigate={onNavigate} onSave={(input) => updateProduct(item.id, input)} />;
}
