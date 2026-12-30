import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Search, Trash2, Upload } from "lucide-react";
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
import { CountTiles } from "./CountTiles.jsx";
import { LIST_STEP, LimitedList, ListButtons, listButtonSize, useLimit } from "./LimitedList.jsx";
import { FOOT_BUTTON, FootRow, ListFoot, PHONE_STUCK, useNarrowerThan } from "./ListFoot.jsx";
import { keepTileClear } from "./SellItemsParts.jsx";
import { shortSaveName } from "./saveLabel.js";
import { AddButton, BOTTOM_ROW_PAGE, ChoiceChip, LeaveButton, PosActionBar, PosPage, PosPinnedBar, PosPrimaryButton, PosSecondaryButton, WIDE_LIST_PANEL_PX, useTaskColumn } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading, SheetHeader } from "./ScreenHeader.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import MoneyField from "./MoneyField.jsx";
import WideDialog from "./WideDialog.jsx";
import StockChip from "./StockChip.jsx";
import TickBox from "./TickBox.jsx";
import StockUndoStrip from "./StockUndoStrip.jsx";
import { SECONDARY_DISABLED, SECONDARY_FILL, SECONDARY_TINT, SOFT_TILE } from "./softTile.js";
import CostPriceWarning from "./CostPriceWarning.jsx";
import { DeliveriesRow } from "./ItemDeliveries.jsx";
import ItemStockFields, { itemStockInput, itemStockProblems, itemStockValues, sameStockValues } from "./ItemStockFields.jsx";
import { countStockLevels, stockLevel } from "../lib/stockLevel.js";
import { useLeaveGuard } from "./leaveGuard.js";
import { useLayoutContext } from "./layout.js";
import { useKeyboardInset } from "./useShowAboveKeyboard.js";
import { useCan } from "../sync/role.js";
import { useOtherSellerChosen } from "./otherSeller.js";
import OtherPrices, { useItemLevelPrices } from "./ItemLevelPrices.jsx";

// What normalizeProductInput (the save's own check) says is wrong, or "".
function productInputProblem(input) {
  try {
    normalizeProductInput(input);
    return "";
  } catch (validationError) {
    return validationError.message;
  }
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

// rules_global.count_tiles: the Owed list's three count tiles, on the phone and wide. narrow (the rail's 260px list):
// three equal tiles whose labels wrap.
function ItemFilterTiles({ products, filter, onChoose, wide = false }) {
  const levels = countStockLevels(products);
  const counts = { all: products.length, low: levels.low, none: levels.none };
  const filters = ITEM_FILTERS.map(([id, key]) => [id, t(key)]);
  return <CountTiles filters={filters} counts={counts} selected={filter} onChoose={onChoose} mark="data-item-filter" label={t("stock.filters")} wide={wide} groupMark="data-item-filters" />;
}

// Nothing to show: a search that matches nothing, or an empty Low stock or None left.
function noItemsText(query, filter) {
  return t(query.trim() || filter === "all" ? "items.noMatches" : "stock.noneInFilter");
}

const NO_PRODUCTS = [];

// rules_global.items_page point 3: a shop with no items has this one centred panel and nothing else to press. Three
// buttons of one width: beside each other from 1280px (sidebar), stacked below it, 340px wide at most on the rail.
// Without edit_items only the words.
function NoItemsPanel({ edits, wide = false, rail = false, inert, onStarterList, onUpload, onNewItem }) {
  const buttons = !wide ? "gap-3" : rail ? "mx-auto w-full max-w-[340px] gap-3" : "grid-cols-3 gap-3";
  return (
    <div data-items-none="" inert={inert || undefined} aria-hidden={inert || undefined} className="flex flex-1 flex-col justify-center">
      <div data-items-none-panel="" className={`mx-auto flex w-full max-w-[700px] flex-col rounded-[20px] border border-edge bg-white text-center ${wide ? "gap-6 p-8" : "gap-4 p-4"}`}>
        <p data-empty-hint="" className="text-[17px] font-body">{t(edits ? "items.empty" : "items.emptyForSalesperson")}</p>
        {edits && (
          <div data-items-none-buttons="" className={`grid ${buttons}`}>
            <PosSecondaryButton type="button" onClick={onStarterList} className="min-h-14! whitespace-nowrap px-2!">{t("items.starterList")}</PosSecondaryButton>
            <PosSecondaryButton type="button" data-upload-items="" onClick={onUpload} className="min-h-14! whitespace-nowrap px-2!"><Upload size={22} aria-hidden="true" className="shrink-0" />{t("upload.title")}</PosSecondaryButton>
            <PosPrimaryButton type="button" onClick={onNewItem}><span aria-hidden="true">+</span> {t("items.new")}</PosPrimaryButton>
          </div>
        )}
      </div>
    </div>
  );
}

// The three ways to add an item on the phone, one row under the title (rules_global.items_page point 4, 30 Dec 2026): each
// as wide as its words need, together the full width. Where one would have less than 8px free at a side: three equal
// buttons with short words and no icon. Read aloud with the full words in both. ADD_ROW_PX: the words, the icon, the
// borders, 8px at each side and the two gaps.
const ADD_ROW_PX = 337;
const ADD_ROW_BUTTON = "h-12 min-h-12! whitespace-nowrap px-2! text-[17px]!";
function AddItemRow({ onNewItem, onStarterList, onUpload }) {
  const [row, setRow] = useState(null);
  const short = useNarrowerThan(row, ADD_ROW_PX);
  const button = `${ADD_ROW_BUTTON} ${short ? "" : "w-auto! flex-auto"}`;
  return (
    <div ref={setRow} data-add-row={short ? "short" : "long"} className={short ? "grid grid-cols-3 gap-2" : "flex gap-2"}>
      <AddButton data-new-item="" aria-label={t("items.new")} onClick={onNewItem} className={button}>{t(short ? "items.newShort" : "items.new")}</AddButton>
      <AddButton plus={false} data-starter-list="" aria-label={t("items.starterList")} onClick={onStarterList} className={button}>{t(short ? "items.starterShortest" : "items.starterShort")}</AddButton>
      <AddButton plus={false} data-upload-items="" aria-label={t("upload.title")} onClick={onUpload} className={button}>{!short && <Upload size={22} aria-hidden="true" className="shrink-0" />}{t("items.uploadShort")}</AddButton>
    </div>
  );
}

// That row and Find item stay in view under the shop bar while the items scroll, with the means of the top rows of Sell
// (SellWithItems.jsx); the title and the count tiles scroll away. While Find item is typed in, or in a window less than
// 500px high, Find item alone. The 8px of white under them lie in the page's gap, so they move nothing.
const UNDER_ROWS = "-mb-2 pb-2";
const TOP_ROWS = `contents [@media(min-height:500px)]:sticky [@media(min-height:500px)]:flex [@media(min-height:500px)]:flex-col [@media(min-height:500px)]:gap-3 ${UNDER_ROWS} ${PHONE_STUCK}`;
const FIND_ROW = `[@media(max-height:499px)]:sticky ${PHONE_STUCK} [@media(max-height:499px)]:-mb-2 [@media(max-height:499px)]:pb-2`;
const FIND_ROW_TYPING = `sticky ${UNDER_ROWS} ${PHONE_STUCK}`;

// Is Find item being typed in? The end is told a moment later: the tap that takes the focus away lands on what it was
// aimed at, before the row comes back over it.
const ROW_BACK_MS = 300;
function useTypingInFind() {
  const [typing, setTyping] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const report = (next, wait) => {
    clearTimeout(timer.current);
    if (wait) timer.current = setTimeout(() => setTyping(next), wait);
    else setTyping(next);
  };
  return [typing, { onFocus: () => report(true), onBlur: () => report(false, ROW_BACK_MS) }];
}

// The same on wide (point 4, 29 Dec 2026): a foot under the rows that never scrolls away, like the bar of the form beside
// it. Show more and Show less, one alone as wide as the row; then the two buttons (edits). On the rail without the icon.
// The starter list has its short words where the long ones would have less than 12px free at each side: the width of the
// foot decides, not the window's (point 4). No ResizeObserver (tests): the short ones on the rail.
const STARTER_WORDS_PX = 164;
const STARTER_FOOT_PX = 2 * (STARTER_WORDS_PX + 2 * 12) + 8;
function ItemsFoot({ limit, edits, rail, onStarterList, onUpload }) {
  const [foot, setFoot] = useState(null);
  const short = useNarrowerThan(foot, STARTER_FOOT_PX, rail);
  if (!limit.more && !limit.less && !edits) return null;
  return (
    <ListFoot boxRef={setFoot} data-items-foot="">
      {(limit.more || limit.less) && (
        <FootRow data-list-buttons="">
          {limit.more && <PosSecondaryButton type="button" data-show-more="" onClick={limit.showMore} className={FOOT_BUTTON}>{t("whatSells.showMore")}</PosSecondaryButton>}
          {limit.less && <PosSecondaryButton type="button" data-show-less="" onClick={limit.showLess} className={FOOT_BUTTON}>{t("sellItems.showLess")}</PosSecondaryButton>}
        </FootRow>
      )}
      {edits && (
        <FootRow data-list-end="">
          <AddButton dashed plus={false} data-starter-list="" aria-label={t("items.starterList")} onClick={onStarterList} className={FOOT_BUTTON}>{t(short ? "items.starterShort" : "items.starterList")}</AddButton>
          <AddButton dashed plus={false} data-upload-items="" onClick={onUpload} className={FOOT_BUTTON}>{!rail && <Upload size={22} aria-hidden="true" className="shrink-0" />}{t("upload.title")}</AddButton>
        </FootRow>
      )}
    </ListFoot>
  );
}

// Under 39's title, for a salesperson only: the soft grey note.
function ViewOnlyNote({ className = "" }) {
  return <p data-view-only="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569] ${className}`}>{t("items.viewOnly")}</p>;
}

// A row of 39: with edit_items (the owner) it opens the item; otherwise it is plain text (view only).
function ItemRow({ edits, onOpen, className, ...props }) {
  return edits ? <button type="button" onClick={onOpen} className={className} {...props} /> : <div className={className} {...props} />;
}

// An item's name in the list takes two lines before it is cut (sweep_30b point 32).
const ITEM_NAME = "line-clamp-2 break-words font-name leading-snug";

// The rows of wide Items fill the height of the window (sweep_30b point U30(6)): how many fit in `box`, the element
// that scrolls, above ListFoot; 5 at least (rules_global.list_limit). No ResizeObserver (tests): 5.
const ITEM_ROW_PX = 82;
function useRowsThatFit(box) {
  const [rows, setRows] = useState(LIST_STEP);
  useLayoutEffect(() => {
    if (!box || typeof ResizeObserver !== "function") return undefined;
    const read = () => setRows(Math.max(LIST_STEP, Math.floor(box.clientHeight / ITEM_ROW_PX)));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  return rows;
}

// Not priced yet (null, or 0 in older data) reads "Set price" / "No price yet".
function itemPriceText(item, edits) {
  const price = itemPricePesewas(item);
  return price !== null ? formatGhs(price) : t(edits ? "items.setPrice" : "items.noPrice");
}

// The phone's Items is a tab, like Sell: no Back (sweep_30b point 22). onBack comes only when the setup card on Home
// opened it (routes.js phoneItemsBackShown).
function MyItems({ params = {}, onBack, onNavigate, onUpdateParams }) {
  const edits = useCan("edit_items");
  const seesCost = useSeesRowCosts();
  const counts = useCan("count_stock");
  // Where the list was when an item was opened: what was searched, how many rows showed and how far it was scrolled. Back
  // (and Save) opens it there again, one time (as Today's transactions).
  const [place] = useState(() => params.itemsPlace ?? null);
  const [query, setQuery] = useState(place?.query ?? "");
  const [typing, typingHandlers] = useTypingInFind();
  const result = useActiveProducts();
  const products = result?.products ?? NO_PRODUCTS;
  const { filter, choose: chooseFilter, items: filteredItems } = useItemFilter(products, query, params, onUpdateParams);
  const openItem = (itemId, shown) => {
    const scrollTop = globalThis.document?.querySelector?.("[data-page-area]")?.scrollTop ?? 0;
    onUpdateParams?.({ itemsPlace: { query, shown, scrollTop } });
    onNavigate("EditItem", { itemId });
  };
  const ready = Boolean(result);
  useEffect(() => {
    if (!place || !ready || typeof globalThis.requestAnimationFrame !== "function") return undefined;
    const frame = globalThis.requestAnimationFrame(() => {
      const area = globalThis.document?.querySelector?.("[data-page-area]");
      if (area) area.scrollTop = place.scrollTop;
      onUpdateParams?.({ itemsPlace: undefined });
    });
    return () => globalThis.cancelAnimationFrame?.(frame);
  }, [ready]);

  // PHONE LAYOUT (39): with items, the row of the three ways to add one, then Find item, the filters and the list
  // (AddItemRow). With no items there is only NoItemsPanel (rules_global.items_page point 3).
  const { wide } = useLayoutContext();
  const empty = Boolean(result) && !result.error && result.products.length === 0;

  if (empty) {
    return (
      <PosPage className="flex flex-col gap-3">
        <ScreenHeader title={t("items.title")} onBack={onBack} wide={wide} />
        {!edits && <ViewOnlyNote />}
        <NoItemsPanel edits={edits} wide={wide} onStarterList={() => onNavigate("YourStarterList", { returnRoute: "MyItems" })} onUpload={() => onNavigate("UploadItems")} onNewItem={() => onNavigate("NewItem")} />
      </PosPage>
    );
  }

  return (
    <PosPage className={`flex flex-col gap-3 ${products.length > 0 ? BOTTOM_ROW_PAGE : ""}`}>
      <ScreenHeader title={t("items.title")} onBack={onBack} wide={wide} />
      {!edits && <ViewOnlyNote />}
      {/* Not before the items are read: a shop without any has neither the row nor Find item. */}
      {result && <div data-sell-stuck="" className={typing ? "contents" : TOP_ROWS}>
        {edits && <AddItemRow onNewItem={() => onNavigate("NewItem")} onStarterList={() => onNavigate("YourStarterList", { returnRoute: "MyItems" })} onUpload={() => onNavigate("UploadItems")} />}
        <div data-sell-stuck="" data-find-row="" className={typing ? FIND_ROW_TYPING : FIND_ROW} {...typingHandlers}>
          <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
            <Search size={24} aria-hidden="true" />
            <span className="sr-only">{t("items.find")}</span>
            <SearchInput thing="item" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
          </label>
        </div>
      </div>}
      <div className="flex flex-col gap-3" onFocus={keepTileClear}>
      {products.length > 0 && <ItemFilterTiles products={products} filter={filter} onChoose={chooseFilter} wide={wide} />}
      {result === undefined ? (
        <p role="status" className="rounded-xl bg-light-press p-3 font-body">{t("items.loading")}</p>
      ) : result.error ? (
        <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{result.error}</p>
      ) : filteredItems.length ? (
        <div className="flex flex-col gap-2">
          <LimitedList rows={filteredItems} resetKey={`${filter}|${query}`} start={place?.shown ?? null} rowSelector="button">{(shownRows, shown) => (
          shownRows.map((item) => {
            const warns = seesCost && warnsOfCost(item);
            return (
              // rules_global.visual_system point 4 (run 3): an Items row is a card, a 1px #E2E8F0 hairline (no 2px outline).
              <ItemRow key={item.id} edits={edits} onOpen={() => openItem(item.id, shown)} className={`flex min-h-[60px] items-center gap-x-3 rounded-2xl border border-edge bg-white px-3 text-left ${warns ? "flex-wrap" : ""}`}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <strong data-item-name="" className={`${ITEM_NAME} text-lg`}>{item.name}</strong>
                  {seesCost && hasNoCost(item) && <CostNotSetLine />}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 py-1.5">
                  <span className="font-amount text-[#0F172A]">
                    {itemPriceText(item, edits)}
                  </span>
                  <StockChip product={item} showUncounted />
                </span>
                {warns && <CostPriceWarning plain className="basis-full pb-2" />}
              </ItemRow>
            );
          })
)}</LimitedList>
        </div>
      ) : (
        <p className="rounded-xl border-2 border-edge-mid bg-white p-4 font-body">{noItemsText(query, filter)}</p>
      )}
      </div>
      {/* The phone bottom bar (as 56 and 63), in the page column (PosPinnedBar): it sticks to the bottom of the
          page area, directly above the tab bar, and the list's end scrolls clear above it. */}
      {products.length > 0 && (
        <PosPinnedBar aboveTabBar data-stock-buttons="" className="border-t border-edge pt-3">
          <StockUndoStrip className="-mx-4 -mt-3 mb-3 border-b border-edge px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8" />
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
  return <span data-cost-not-set="" className="text-helper font-body leading-snug text-[#475569]">{t("items.costNotSet")}</span>;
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
// onClose: Cancel of a New item, always active: the page asks the leave question first and closes the form.
function ItemEditor({ item, onBack, onNavigate, onSave, setupFlow = false, onCompleteSetup, pane = false, onSaved, onDelete, onDeliveries, onDirtyChange, onClose, savedNotice = false }) {
  const taskColumn = useTaskColumn();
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
  // Other prices (price levels): nothing in a shop with one level, or for who may not manage them.
  const levelPrices = useItemLevelPrices(item?.id);
  // The saved values (what the owner would lose); typing a value back to them is not a change.
  const [baseline, setBaseline] = useState(() => itemValues(item));
  const dirty = name !== baseline.name || price !== baseline.price || cost !== baseline.cost || !sameStockValues(stock, baseline.stock) || levelPrices.dirty;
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
      const changedLevels = levelPrices.changes();
      const saved = await onSave({ name, price, ...(seesCost && { cost }), ...(stockInput && { stock: stockInput }), ...(changedLevels.length > 0 && { levelPrices: changedLevels }) });
      if (pane) {
        // The pane stays on the saved item showing what was saved; the values are the new baseline.
        const next = saved ? itemValues(saved) : { name, price, cost, stock };
        showValues(next);
        setBaseline(next);
        levelPrices.saved();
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

  function showValues(values) {
    setName(values.name);
    setPrice(values.price);
    setCost(values.cost);
    setStock(values.stock);
  }

  // The wide pane's Cancel: every field back to its saved value, and no message about the typed one.
  function cancelChanges() {
    showValues(baseline);
    levelPrices.reset();
    setError("");
    formErrors.clear();
    setShowSaved(false);
  }

  const errorId = `item-error${pane ? "-pane" : ""}`;
  // With Other prices shown, the form's own Price is the base level's, and its label says which level that is.
  const baseMark = levelPrices.levels.length > 0 ? t("items.baseDefault", { base: levelPrices.baseName }) : "";
  const fields = (
    <>
      <label className="block">
        <span className="mb-1 block text-lg font-name">{t("items.name")}</span>
        <TextInput fieldType="itemName" maxLength="80" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} {...fieldErrorProps(formErrors.field === "name", errorId)} className="h-14 w-full rounded-2xl border border-slate-500 px-3 text-lg" />
      </label>
      <label className="block">
        <span data-price-title="" className="mb-1 block text-lg font-name">{t("items.price")}{baseMark && <> <span className="text-[17px] font-body text-[#475569]">{baseMark}</span></>}</span>
        <MoneyField label={baseMark ? `${t("items.price")} ${baseMark}` : t("items.price")} value={price} onValue={(value) => { setPrice(value); setError(""); }} {...fieldErrorProps(formErrors.field === "price", errorId)} boxClassName="h-14 rounded-2xl border border-slate-500 px-3" textClassName="text-lg font-input" />
      </label>
      <OtherPrices prices={levelPrices} basePesewas={amountTextPesewas(price)} headingAs={pane ? "h3" : "h2"} onType={() => setError("")} />
      {/* Wiring 40/41 COST PRICE: optional, under the price and as wide as it (rules_global.items_page point 11). */}
      {seesCost && (() => {
        const costWarns = costNotBelowPrice(amountTextPesewas(cost), amountTextPesewas(price));
        const hintId = `${costWarns ? "cost-warning" : "cost-helper"}${pane ? "-pane" : ""}`;
        return <label data-cost-field="" className="block min-w-0">
        <span data-cost-title="" className="mb-1 block text-lg font-name">{t("items.cost")} <span className="text-[17px] font-body text-[#475569]">{t("items.optional")}</span></span>
        <MoneyField label={t("items.cost")} value={cost} onValue={(value) => { setCost(value); setError(""); }} {...fieldErrorProps(formErrors.field === "cost", errorId, hintId)} boxClassName="h-14 rounded-2xl border border-slate-500 px-3" textClassName="text-lg font-input" />
        {/* The warning REPLACES the helper line: one line under the field, never both (not in the DOM). */}
        {costWarns
          ? <CostPriceWarning id={hintId} className="mt-2" />
          : <span id={hintId} data-cost-helper="" className="mt-1 block text-helper font-body leading-snug text-[#475569]">{t("items.costHelper")}</span>}
      </label>;
      })()}
      <ItemStockFields values={stock} onChange={(next) => { setStock(next); setError(""); }} pane={pane} errorField={formErrors.field} errorId={errorId} />
      <DeliveriesRow item={item} pane={pane} disabled={saving} onOpen={pane ? onDeliveries : () => leaveGuard.askFirst(() => onNavigate("ItemDeliveries", { itemId: item.id }))} />
      {(formErrors.message || error) && <p id={formErrors.message ? errorId : undefined} role="alert" className={`rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950${pane ? " text-[17px]" : ""}`}>{formErrors.message || error}</p>}
    </>
  );

  const saveButton = (
    <PosPrimaryButton type="submit" disabled={saving}>
      <Check size={24} aria-hidden="true" />{saving ? t("items.saving") : t("items.save")}
    </PosPrimaryButton>
  );

  // Wide D8 pane: title, then the phone's fields (Price full width: the wide form has exactly the phone's
  // fields), the fields scroll by themselves and the buttons stay at the bottom of the pane, in the shared action
  // bar: Delete item outlined red at the left, Cancel and Save at the right (rules_global.items_page point 2); New item
  // has Cancel and Save (point 6).
  if (pane) {
    return (
      <form data-items-pane="" aria-labelledby="item-pane-title" onSubmit={(event) => void submit(event)} onKeyDown={keepEnterInField} className="@container flex min-h-0 min-w-0 flex-col rounded-[20px] border-2 border-edge-mid bg-white">
        {/* The title stays above the fields, with the quiet Saved line (no toast) beside it: under the buttons it took 60px
            that the fields need on a 720px window (sweep_30b point 49). */}
        <div className="flex shrink-0 items-baseline justify-between gap-3 px-4 pb-2 pt-4">
          <CardTitle as="h2" id="item-pane-title" className="line-clamp-2 min-w-0 flex-1 break-words">{item ? t("items.editTitle", { name: item.name }) : t("items.new")}</CardTitle>
          <p role="status" data-items-saved="" className="shrink-0 text-[17px] font-button text-slate-600">{showSaved && !dirty ? t("items.saved") : ""}</p>
        </div>
        <div data-items-pane-fields="" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
          {fields}
        </div>
        <div data-items-pane-actions="" className="border-t-2 border-edge-soft px-3 py-3">
          <PosActionBar pane secondary={<>
            {item && deletes && <PosSecondaryButton type="button" data-delete-item="" disabled={saving} onClick={onDelete} tone="danger" className="whitespace-nowrap">
              <Trash2 size={20} aria-hidden="true" />{t("items.delete")}
            </PosSecondaryButton>}
            {(item || onClose) && <PosSecondaryButton type="button" data-cancel-item="" disabled={saving || Boolean(item && !dirty)} onClick={item ? cancelChanges : onClose}>{t("staff.cancel")}</PosSecondaryButton>}
          </>}>
            {saveButton}
          </PosActionBar>
        </div>
      </form>
    );
  }

  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={item ? item.name : t("items.new")} onBack={onBack} />
      <form onSubmit={(event) => void submit(event)} className="flex flex-1 flex-col gap-3">
        {fields}
        {/* Wide (first-run 41): Save alone in the panel's action bar. */}
        {taskColumn ? <PosActionBar>{saveButton}</PosActionBar> : <div className="mt-auto flex flex-col gap-4">
          {saveButton}
          {item && deletes && (
            <PosSecondaryButton type="button" disabled={saving} onClick={() => onNavigate("DeleteItem", { itemId: item.id, itemName: item.name })} tone="danger">
              <Trash2 size={20} aria-hidden="true" />{t("items.delete")}
            </PosSecondaryButton>
          )}
        </div>}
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
        <CardTitle as="h2" id="delete-item-title" className="[overflow-wrap:anywhere]">{t("items.deleteConfirm", { name: itemName })}</CardTitle>
        <p className="text-[17px] text-slate-800">{t("items.deleteExplanation")}</p>
        {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void confirmDelete()} className={`min-h-14 rounded-2xl border-[3px] border-status-red-900 bg-white px-4 text-lg font-button text-status-red-900 ${SECONDARY_DISABLED}`}>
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
      <section role="alertdialog" aria-modal="true" aria-labelledby="delete-item-title" data-delete-item-block="" className="mt-auto flex flex-col gap-4 rounded-3xl border border-edge bg-white p-5 text-center">
        {body}
      </section>
    </PosPage>
  );
}

const GROUP_PREVIEW_COUNT = 3;

function StarterList({ grouped = false, params, onBack, onAdd, onCompleteSetup }) {
  const result = useActiveProducts();
  const { wide } = useLayoutContext();
  const taskColumn = Boolean(useTaskColumn());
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
        <TickBox checked={checked} />{name}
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

  // Wide (rules_global.wide_v2 D): the rows two or three beside each other in a wider panel, never as wide as the page.
  const rows = (items) => (taskColumn ? <div data-starter-rows="" className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">{items}</div> : items);
  const listButton = listButtonSize(wide);
  const nothingTicked = !saving && result !== undefined && selectedCount === 0;
  const continueButton = (
    <PosPrimaryButton type="button" disabled={saving || result === undefined || selectedCount === 0} aria-describedby={nothingTicked ? "starter-continue-why" : undefined} onClick={() => void addSelected()} className="mt-auto">
      {saving ? t("items.saving") : t("setup.continueCount", { count: selectedCount })}
    </PosPrimaryButton>
  );
  const reasonLine = nothingTicked && <p id="starter-continue-why" data-field-reason="" className="text-center text-helper font-body text-[#475569]">{t("items.tickToAdd")}</p>;
  const finishButton = params.setupFlow && <LeaveButton disabled={saving} onClick={() => void finishSetup()}>{t("setup.finish")}</LeaveButton>;

  return (
    <PosPage taskWidth={WIDE_LIST_PANEL_PX} className="flex flex-col gap-3">
      <ScreenHeader title={t("items.starterTitle")} onBack={onBack} wide={wide} />
      <p className="text-[17px] text-slate-800">{t("items.starterHint")}</p>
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
                  <SectionHeading className="min-w-0">{category}</SectionHeading>
                  <span className="text-[17px] text-slate-700">{t("items.groupCount", { count: items.length })}</span>
                </div>
                {rows((expanded ? items : items.slice(0, GROUP_PREVIEW_COUNT)).map(renderItem))}
                {items.length > GROUP_PREVIEW_COUNT && <ListButtons>{expanded ? (
                  <PosSecondaryButton
                    type="button"
                    aria-expanded
                    className={listButton}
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
                    className={listButton}
                    onClick={() => setExpandedGroups((current) => new Set(current).add(category))}
                  >
                    {t("items.showAll", { count: items.length })}
                  </PosSecondaryButton>
                )}</ListButtons>}
              </section>
            );
          }) : (
            <>
              {rows(<>{visibleCore.map(renderItem)}{visibleMore.map(renderItem)}</>)}
              {isSetup && !showMore && hiddenMore.length > 0 && (
                <ListButtons><PosSecondaryButton type="button" className={listButton} onClick={() => setShowMore(true)}>{t("items.showMore", { count: hiddenMore.length })}</PosSecondaryButton></ListButtons>
              )}
            </>
          )}
          {!availableItems.length && <p className="rounded-xl border-2 border-edge-mid bg-white p-4 font-body">{t("items.starterEmpty")}</p>}
          {availableItems.length > 0 && !visibleCore.length && !visibleMore.length && searchText && (
            <p className="rounded-xl border-2 border-edge-mid bg-white p-4 font-body">{t("items.starterNoMatch")}</p>
          )}
        </div>
      )}
      <p className="text-helper text-slate-700">{t("items.priceLater")}</p>
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {taskColumn ? <PosActionBar secondary={finishButton} reason={reasonLine}>{continueButton}</PosActionBar> : <>{continueButton}{reasonLine}{finishButton}</>}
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
    <ChoiceChip key={id} pill selected={chip === id} onClick={() => pickChip(id)} className="px-4 text-[17px]">{name}</ChoiceChip>
  );

  const body = (
    <>
      <p className={dialog ? "text-[17px] text-slate-800" : "text-[17px] text-slate-800"}>{t("items.starterBrowseHint")}</p>
      {result === undefined || setup === undefined ? <p role="status">{t("items.loading")}</p> : (
        <div className={dialog ? "-m-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-1" : "flex flex-col gap-2"}>
          <div role="group" aria-label={t("items.starterCategories")} className="flex flex-wrap gap-2">
            {chipButton({ id: "all", name: t("items.starterAll") })}
            {chips.chosen.map(chipButton)}
            <ChoiceChip pill selected={chip === "more"} aria-expanded={moreOpen} onClick={() => pickChip("more")} className="px-4 text-[17px]">{t("setup.moreCategories")}</ChoiceChip>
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
                <div key={item.name} data-added="" className="flex min-h-14 items-center gap-3 rounded-2xl border border-edge bg-light-page px-3 text-lg font-name text-slate-700">
                  <span className="min-w-0 flex-1 break-words">{item.name}</span>
                  <span className="shrink-0 rounded-full bg-slate-200 px-3 py-0.5 text-[17px] font-button text-slate-800">{t("items.added")}</span>
                </div>
              );
            }
            const checked = selected.has(item.name.toLowerCase());
            return (
              <button key={item.name} type="button" aria-pressed={checked} onClick={() => toggle(item)} className={`flex min-h-14 items-center gap-3 rounded-2xl ${STARTER_ROW} px-3 text-left text-lg font-name`}>
                <TickBox checked={checked} />
                <span className="min-w-0 flex-1 break-words">{item.name}</span>
              </button>
            );
          })}
          {!items.length && searchText && <p className="rounded-xl border-2 border-edge-mid bg-white p-4 font-body">{t("items.starterNoMatch")}</p>}
        </div>
      )}
      <p className="text-helper text-slate-700">{t("items.priceLater")}</p>
      {/* The pinned bar. On a page it is sticky inside the page area, so it stays inside the pane and takes
          its own room after the list; with the keyboard up it moves above it, and the margin keeps the
          list's end reachable. In the dialog the list scrolls by itself above it. */}
      <div
        data-pinned-add=""
        style={!dialog && keyboard ? { bottom: keyboard, marginBottom: keyboard } : undefined}
        className={`flex shrink-0 flex-col gap-1 border-t border-edge bg-white pt-2 ${dialog ? "" : "safe-bottom sticky bottom-0 z-10 -mx-4 mt-auto px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"}`}
      >
        {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
        {needsTick && <p id="starter-add-reason" className={`text-helper font-body text-[#475569] ${wide ? "text-right" : "text-center"}`}>{t("items.tickToAdd")}</p>}
        <PosPrimaryButton type="button" disabled={saving || result === undefined || selectedCount === 0} aria-describedby={needsTick ? "starter-add-reason" : undefined} onClick={() => void addSelected()} className={`h-12 min-h-12! ${wide && !dialog ? "max-w-[240px] self-end" : ""}`}>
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
          <SheetHeader title={t("items.starterBrowseTitle")} titleId="starter-browse-title" onClose={onBack} closeLabel={t("collect.close")} closeProps={{ disabled: saving }} className="shrink-0" />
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

// The columns of wide Items on the rail: a list of 260px, and of 340px from a window of 1000px (rules_global.items_page), so
// that Low stock and None left stand on one line.
const RAIL_COLUMNS = "grid-cols-[260px_minmax(0,1fr)] min-[1000px]:grid-cols-[340px_minmax(0,1fr)]";

// Wide D8 (wide_layout.screens "39, 40, 41 Items", list_with_detail): one page on the 39 route when the
// layout mode is not phone. Left: Find item and the rows (the list scrolls by itself). Right: Edit item
// or New item, the phone's own form (ItemEditor pane). The selection is this route's own params
// (itemsSelected: an item id or "new"), changed by replacing the current entry like Owed's, so it
// survives a trip away and Back. With nothing selected, or the selected item no longer in the list, the first item of the
// list as shown opens by itself (rules_global.items_page point 1); a list with no rows has an empty pane.
// Add from starter list (36) and Delete item (42) are WideDialogs over this page.
// Unsaved changes: another row, New item, Back or another page (useLeaveGuard) with values that
// differ from the saved ones asks the leave question first; with nothing changed it just goes.
// Without edit_items (a salesperson) the list is view only: no pane, no New item, no starter list.
function ItemsWide({ mode, params, onBack, onNavigate, onUpdateParams }) {
  const edits = useCan("edit_items");
  const seesCost = useSeesRowCosts();
  const counts = useCan("count_stock");
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState(null);
  // The item just removed by 42: left out of the rows in the same render that closes the dialog, so its
  // return focus does not land on the old row before the live query drops it (focus then goes to the heading).
  const [removedId, setRemovedId] = useState(null);
  const [starterOpen, setStarterOpen] = useState(false);
  useBackHandler(Boolean(deleting), () => setDeleting(null));
  useBackHandler(starterOpen, () => setStarterOpen(false));
  // The item whose Save just finished: its pane shows the quiet Saved line.
  const [justSaved, setJustSaved] = useState(null);
  // rules_global.leave_question: the pane's unsaved values, asked about by the one dialog in PosApp
  // (a device Back with it open is Stay there).
  const [dirty, setDirty] = useState(false);
  const { askFirst, release, asking } = useLeaveGuard(dirty, t("items.leaveQuestion"));
  const blocked = Boolean(deleting || asking || starterOpen);
  const result = useActiveProducts();
  const products = useMemo(() => (result?.products ?? []).filter((item) => item.id !== removedId), [result, removedId]);
  const { filter, choose: chooseFilter, items: filteredItems } = useItemFilter(products, query, params, onUpdateParams);
  const rail = mode !== "sidebar";
  const [rowsBox, setRowsBox] = useState(null);
  const limit = useLimit(filteredItems.length, { first: useRowsThatFit(rowsBox), resetKey: `${filter}|${query}`, rowSelector: "[data-item-row]" });
  const ready = Boolean(result) && !result.error;
  const count = ready ? products.length : null;
  const noItems = count === 0;
  // What the pane shows. The chosen item stays while it is in the list; also with typed values in it (another item never
  // replaces them without the question) and right after its Save, when it may no longer match the search or the filter.
  const chosen = params.itemsSelected;
  const stays = chosen === "new" || (isRecordId(chosen) && (!ready || dirty || justSaved === chosen || filteredItems.some((item) => item.id === chosen)));
  const selected = !edits ? undefined : stays ? chosen : ready ? filteredItems[0]?.id : undefined;
  const formOpen = selected !== undefined;
  // Kept as the chosen one, so a new item above it in the list, or a trip away and Back, does not change the pane.
  useEffect(() => {
    if (selected !== undefined && selected !== chosen) onUpdateParams?.({ itemsSelected: selected });
  }, [selected, chosen]);
  // New item keeps the item that was open before it (itemsBefore), for its Cancel.
  const select = (next) => { setJustSaved(null); onUpdateParams?.({ itemsSelected: next, ...(next === "new" && { itemsBefore: selected }) }); };
  // A row or New item: the one already shown does nothing; another asks first when there are changes.
  const choose = (next) => { if (next !== selected) askFirst(() => select(next)); };
  // Cancel of a New item (rules_global.items_page point 6): back to that item, or to the first of the list as shown when
  // it was none or is no longer in the list; in a shop with no items to the panel.
  const cancelNew = () => askFirst(() => select(noItems ? undefined : params.itemsBefore));
  const onDirtyChange = setDirty;
  // After Save the saved item stays selected (a new item becomes its own Edit item) with the Saved line.
  // The pane is clean from the moment its Saved line shows: set here, with the save, not by the pane's effect a step
  // later, so a row tapped right after Saved does not meet the leave question.
  const onSaved = (saved) => {
    release();
    setDirty(false);
    if (!saved) return;
    onUpdateParams?.({ itemsSelected: saved.id });
    setJustSaved(saved.id);
  };
  // After Undo of a Stock arrived the pane reads its item again: the form copies the cost and price when it
  // opens, and its next Save would write the undone ones back.
  const [paneVersion, setPaneVersion] = useState(0);
  const reopenPane = () => { setJustSaved(null); setPaneVersion((version) => version + 1); };

  return (
    <PosPage wide rail={rail} style={{ height: "100dvh" }} className="flex flex-col gap-5 pb-5! tabular-nums">
      <div data-items-top="" inert={blocked || undefined} aria-hidden={blocked || undefined} className="flex min-w-0 flex-col gap-3">
        <ScreenHeader wide title={t("items.title")} onBack={onBack} />
        {!noItems && <div className={`flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 ${edits ? "" : "mx-auto w-full max-w-[640px]"}`}>
        {count !== null ? (
          <p data-items-count="" className="whitespace-nowrap text-helper text-slate-600">
            {rail ? <>{count}<span className="sr-only"> {t(count === 1 ? "items.countOne" : "items.countMany", { count }).replace(/^\d+ /, "")}</span></> : t(count === 1 ? "items.countOne" : "items.countMany", { count })}
          </p>
        ) : <span />}
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {products.length > 0 && (
            <>
              <PosSecondaryButton type="button" onClick={() => askFirst(() => onNavigate("StockArrived"))} className="whitespace-nowrap">{t("stock.arrived")}</PosSecondaryButton>
              {counts && <PosSecondaryButton type="button" onClick={() => askFirst(() => onNavigate("CountStock"))} className="whitespace-nowrap">{t("stock.count")}</PosSecondaryButton>}
            </>
          )}
          {/* Wide: + New item is the one solid green primary button; while a form is open Save is, and New item is a
              secondary one (rules_global.wide_v2 J). Called, not a tag: the same button stays, with its focus. */}
          {edits && result && (formOpen ? PosSecondaryButton : PosPrimaryButton)({
            type: "button", "aria-pressed": selected === "new", onClick: () => choose("new"), className: "min-h-[52px]! w-auto! max-w-60 whitespace-nowrap",
            children: <><span aria-hidden="true">+</span> {t("items.new")}</>
          })}
        </div>
        </div>}
      </div>
      {!edits && <ViewOnlyNote className="mx-auto w-full max-w-[640px] shrink-0" />}
      {noItems && !formOpen ? (
        <NoItemsPanel wide rail={rail} edits={edits} inert={blocked} onStarterList={() => setStarterOpen(true)} onUpload={() => onNavigate("UploadItems")} onNewItem={() => select("new")} />
      ) : (
      // wide_v2 G: view only is one 640px list, centred in the content area. The first item of a shop is typed in the
      // form alone, as wide as the panel it was opened from.
      <div data-items-columns="" inert={blocked || undefined} aria-hidden={blocked || undefined} className={`grid min-h-0 min-w-0 flex-1 ${rail ? "gap-6" : "gap-4"} ${edits && !noItems ? (rail ? RAIL_COLUMNS : "") : "justify-center"}`} style={{ gridTemplateColumns: !edits ? "minmax(0, 640px)" : noItems ? "minmax(0, 700px)" : rail ? undefined : "clamp(355px, 36%, 400px) minmax(0, 1fr)" }}>
        {!noItems && <section data-items-list="" aria-label={t("items.title")} className="flex min-h-0 min-w-0 flex-col gap-3">
          {result && <label className="flex min-h-14 shrink-0 items-center gap-2 rounded-2xl border border-slate-500 bg-white px-3">
            <Search size={24} aria-hidden="true" />
            <span className="sr-only">{t("items.find")}</span>
            <SearchInput thing="item" value={query} onChange={(event) => { setJustSaved(null); setQuery(event.target.value); }} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
          </label>}
          {products.length > 0 && <ItemFilterTiles products={products} filter={filter} onChoose={(next) => { setJustSaved(null); chooseFilter(next); }} wide={!rail} />}
          {result === undefined ? (
            <p role="status" className="rounded-xl bg-light-press p-3 text-[17px] font-body">{t("items.loading")}</p>
          ) : result.error ? (
            <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{result.error}</p>
          ) : filteredItems.length ? (
            // The focus also comes from Show more, which asks for no scrolling (useLimit).
            <div ref={setRowsBox} data-items-rows="" onFocus={(event) => event.target.scrollIntoView?.({ block: "nearest" })} className="-m-1 scroll-py-1 min-h-0 flex-1 overflow-y-auto p-1">
              <div ref={limit.listRef} className="flex flex-col gap-2">
              {filteredItems.slice(0, limit.shown).map((item) => {
                const current = selected === item.id;
                const warns = seesCost && warnsOfCost(item);
                const name = <strong data-item-name="" className={`${ITEM_NAME} text-[18px] text-[#0F172A]`}>{item.name}</strong>;
                const price = <span className="shrink-0 text-[17px] font-amount text-[#0F172A]">{itemPriceText(item, edits)}</span>;
                return (
                  <ItemRow
                    key={item.id}
                    edits={edits}
                    data-item-row={item.id}
                    aria-current={current ? "true" : undefined}
                    onOpen={() => choose(item.id)}
                    className={`flex min-h-[60px] shrink-0 items-center gap-x-3 rounded-2xl text-left ${current ? "px-2.5" : "px-3"} ${warns ? "flex-wrap" : ""} ${current ? "border-[3px] border-primary bg-light-row" : edits ? `${SECONDARY_FILL} hover:bg-light-page` : "border-2 border-edge-mid bg-white"}`}
                  >
                    {rail ? (
                      // The rail's 260px list: only the price is beside the name; the stock has its own line, or "159
                      // bottles left" leaves the name 65px.
                      <span className="flex min-w-0 flex-1 flex-col gap-1 py-1.5">
                        <span className="flex min-w-0 items-baseline justify-between gap-2">{name}{price}</span>
                        <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
                          {seesCost && hasNoCost(item) && <CostNotSetLine />}
                          <StockChip product={item} showUncounted className="ml-auto" />
                        </span>
                      </span>
                    ) : (
                      <>
                        <span className="flex min-w-0 flex-1 flex-col">
                          {name}
                          {seesCost && hasNoCost(item) && <CostNotSetLine />}
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1 py-1.5">
                          {price}
                          <StockChip product={item} showUncounted />
                        </span>
                      </>
                    )}
                    {warns && <CostPriceWarning plain className="basis-full pb-2" />}
                  </ItemRow>
                );
              })}
              </div>
            </div>
          ) : (
            <p className="rounded-xl border-2 border-edge-mid bg-white p-4 text-[17px] font-body">{noItemsText(query, filter)}</p>
          )}
          {/* An open item may hold typed values, which the Undo's cost and price would make out of date. */}
          <StockUndoStrip className="shrink-0 rounded-2xl border border-edge px-3" askFirst={isRecordId(selected) ? askFirst : undefined} onSettled={reopenPane} />
          {ready && filteredItems.length > 0 && <ItemsFoot limit={limit} edits={edits} rail={rail} onStarterList={() => setStarterOpen(true)} onUpload={() => askFirst(() => onNavigate("UploadItems"))} />}
        </section>}
        {edits && <div data-items-detail="" className="flex min-h-0 min-w-0 flex-col">
          {selected === "new" ? (
            <ItemEditor key="new" pane onSave={createProduct} onSaved={onSaved} onDirtyChange={onDirtyChange} onClose={cancelNew} />
          ) : isRecordId(selected) && (
            <EditItem key={`${selected}:${paneVersion}`} pane itemId={selected} savedNotice={justSaved === selected} onSaved={onSaved} onDirtyChange={onDirtyChange} onDelete={(item) => setDeleting({ id: item.id, name: item.name })} onDeliveries={() => askFirst(() => onNavigate("ItemDeliveries", { itemId: selected }))} />
          )}
        </div>}
      </div>
      )}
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

export default function ItemScreens({ route, params = {}, onBack, phoneListBack = false, onNavigate, onReturnToItems, onCompleteSetup, onUpdateParams, wide = false, layoutMode = "phone" }) {
  if (wide && route === "MyItems") return <ItemsWide mode={layoutMode} params={params} onBack={onBack} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />;
  if (route === "MyItems") return <MyItems params={params} onBack={phoneListBack ? onBack : undefined} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />;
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
