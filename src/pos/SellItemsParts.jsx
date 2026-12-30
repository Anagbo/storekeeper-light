import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, ChevronUp, Minus, Search, Trash2 } from "lucide-react";
import { db } from "../db/db.js";
import { isSellableProduct } from "../db/products.js";
import { currentShopId } from "../db/shops.js";
import { isRecordId } from "../lib/ids.js";
import { formatGhs } from "../lib/money.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../lib/saleItems.js";
import { QUANTITY_SCALE, formatQuantity, isTooSmallToSell, quantityText } from "../lib/quantity.js";
import { DEFAULT_UNIT, normalizeUnit, unitAllowsFraction } from "../lib/units.js";
import { mostSold } from "../utils/mostSold.js";
import { AddButton, PosSecondaryButton } from "./PosComponents.jsx";
import { bestSellerSince, orderByBestSellers, soldInWindow, soldLinesInWindow } from "./bestSellers.js";

// Less and More (and a tap on a tile already in the sale) move a line by one whole unit (data
// model 1E: 1000 thousandths): 1, 2, 3, or 0.5, 1.5, 2.5. Less is off at 1 or less.
function stepLine(line, steps) {
  return { ...line, quantityMilli: line.quantityMilli + steps * QUANTITY_SCALE };
}
import { SearchInput } from "./fields.jsx";
import { FOOT_BUTTON, FootRow, ListFoot } from "./ListFoot.jsx";
import StockChip, { stockText } from "./StockChip.jsx";
import { AVATAR_TINT, DISABLED_ROW, SECONDARY_DISABLED, SECONDARY_FILL, SECONDARY_TINT } from "./softTile.js";
import { patchSaleDraft, setLineLevels } from "./saleDraft.js";
import { overStockLine } from "./useStockOf.js";
import { useLinePricing } from "./priceBook.js";
import { useLineLevels } from "./lineLevelTag.jsx";
import { posText as t } from "./startTexts.js";
import { useCan } from "../sync/role.js";

// The parts of Sell with items (20) shared by the phone screen and the wide D9 screen: the cart, the
// item tiles with Find item, and the sale lines. Same markup, labels and handlers on every width.

// The − + keys are the secondary look (white, 1px #94A3B8 line); the bin keeps its red icon on the
// same white and hairline. No dark outline, same 48px.
const STEP_CLASS = `grid h-12 w-12 shrink-0 place-items-center rounded-[12px] ${SECONDARY_TINT} ${SECONDARY_DISABLED} text-xl font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring`;
const BIN_CLASS = `grid h-12 w-12 shrink-0 place-items-center rounded-[12px] ${SECONDARY_FILL} text-status-red-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring`;

export function useSellableProducts() {
  return useLiveQuery(async () => {
    try {
      const products = await db.products.toArray();
      return {
        products: products
          // Removed (deletedAt) or hidden from Sell (active false): not offered.
          .filter(isSellableProduct)
          .sort((left, right) => left.name.localeCompare(right.name)),
        error: ""
      };
    } catch (error) {
      console.error("Could not load items for a sale.", error);
      return { products: [], error: t("sellItems.loadFailed") };
    }
  }, [], undefined);
}

const isOtherAmount = (line) => line.productId === null;

export function getCart(params) {
  const items = normalizeSaleItems(params.saleItems ?? []);
  if (items.length > 0 || !Number.isSafeInteger(params.amountPesewas) || params.amountPesewas <= 0) {
    return items;
  }
  return normalizeSaleItems([{
    productId: null,
    name: "Other amount",
    subtitle: "From Sell",
    quantityMilli: QUANTITY_SCALE,
    unit: DEFAULT_UNIT,
    unitPricePesewas: params.amountPesewas
  }, ...items]);
}

// sell_tiles_four points 6 and 10: the sales behind the order of the tiles, kept per shop in memory only (ids and
// quantities, no money). latest: the last read. shown: what was last drawn, which a sale in progress keeps.
const keptRankings = new Map();
const RANKING_KEPT_MS = 60_000;
const NO_SALES = { lines: [], sold: new Map() };

function keptRankingOf(shopId) {
  if (!keptRankings.has(shopId)) keptRankings.set(shopId, { readAt: null, reading: null, latest: undefined, shown: NO_SALES });
  return keptRankings.get(shopId);
}

// The sales of the last 30 days this phone holds (bestSellers.js): the lines, for the 4 most sold items, and what
// each item sold, for the order of phone 20 (layout_v2 point 7). Undefined until the first read. Only read as Sell
// opens with an empty cart, at most once a minute, so a sale saved or pulled while Sell is open moves no tile; with
// something in the cart the answer is what was last drawn.
function useRankingSales(kept, cartEmpty) {
  const [due] = useState(() => cartEmpty && (kept.readAt === null || Date.now() - kept.readAt >= RANKING_KEPT_MS));
  const started = useRef(false);
  // The live query is only here to draw again when the read comes back; the value is the kept one.
  useLiveQuery(async () => {
    if (due && !started.current) {
      started.current = true;
      const now = Date.now();
      kept.readAt = now;
      kept.reading = (async () => {
        try {
          const records = await db.transactions.where("createdAt").aboveOrEqual(bestSellerSince(now)).toArray();
          kept.latest = { lines: soldLinesInWindow(records, now), sold: soldInWindow(records, now) };
        } catch (error) {
          console.error("Could not read the sales for the order of the tiles.", error);
        }
      })();
    }
    await kept.reading;
    return kept.latest;
  }, [], undefined);
  return cartEmpty ? kept.latest : kept.shown;
}

// After a finger lifts, the click comes a moment later; only then may the tiles move.
const PRESS_OVER_MS = 400;
const isPressKey = (event) => event.key === "Enter" || event.key === " ";

// sell_tiles_four point 6: `value` as it was when a press on the tiles began, until the press is over. Returns the
// value to draw and the handlers for the element around the tiles. The finger may lift anywhere, so that is heard on
// the window.
function useHeldWhilePressed(value) {
  const shown = useRef(value);
  const pressed = useRef(false);
  const timer = useRef(null);
  const [, redraw] = useState(0);
  if (!pressed.current) shown.current = value;
  useEffect(() => () => clearTimeout(timer.current), []);

  function over() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pressed.current = false;
      redraw((count) => count + 1);
    }, PRESS_OVER_MS);
  }
  function press() {
    clearTimeout(timer.current);
    pressed.current = true;
  }
  return [shown.current, {
    onPointerDownCapture() {
      press();
      for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, over, { once: true });
    },
    onKeyDownCapture: (event) => { if (isPressKey(event)) press(); },
    onKeyUpCapture: (event) => { if (isPressKey(event)) over(); }
  }];
}

// sell_tiles_four point 1.
const MOST_SOLD_TILES = 4;

// The cart of 20 in its route params, the item list and Find item. Every change goes through
// onUpdateParams (amountPesewas is the cart total), as on the phone.
// bestSellersFirst (phone 20): the tiles, and Find item's results, in the best-seller order (layout_v2 point 7);
// useSellableProducts stays A to Z for Stock arrived and Count stock. The sales never hold the list back
// (sell_tiles_four point 6): until they are read it is A to Z, then the order and the 4 change together, once.
// fewTiles: what the closed grid shows (points 1 and 3), the 4 most sold, then the other items in the sale.
export function useSellCart({ params = {}, onNavigate, onUpdateParams, bestSellersFirst = false }) {
  const result = useSellableProducts();
  const cart = getCart(params);
  const kept = keptRankingOf(currentShopId());
  const [recent, pressHandlers] = useHeldWhilePressed(useRankingSales(kept, !cart.length));
  kept.shown = recent ?? NO_SALES;
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [tappedId, setTappedId] = useState(null);
  const total = totalSaleItemsPesewas(cart);
  // Price levels: the one price of an item here, on its tile and on its line.
  const linePrice = useLinePricing();
  const priceOf = (product) => linePrice(product, cart.some((line) => line.productId === product.id));
  const normalizedQuery = query.trim().toLowerCase();
  const ordered = useMemo(() => {
    const list = result?.products ?? [];
    return bestSellersFirst && recent ? orderByBestSellers(list, recent.sold) : list;
  }, [bestSellersFirst, result, recent]);
  const products = useMemo(() => ordered.filter((product) =>
    product.name.toLowerCase().includes(normalizedQuery)
  ), [normalizedQuery, ordered]);
  const mostSoldTiles = useMemo(() => {
    const byId = new Map(ordered.map((product) => [product.id, product]));
    return mostSold(ordered, recent?.lines).slice(0, MOST_SOLD_TILES).map((id) => byId.get(id));
  }, [ordered, recent]);
  const fewTiles = [...mostSoldTiles, ...ordered.filter((product) =>
    !mostSoldTiles.includes(product) && cart.some((line) => line.productId === product.id)
  )];

  function updateCart(nextCart) {
    try {
      const normalized = normalizeSaleItems(nextCart);
      if (normalized.some(isTooSmallToSell)) {
        setError(t("sellItems.tooSmall"));
        return;
      }
      const nextTotal = totalSaleItemsPesewas(normalized);
      onUpdateParams({ amountPesewas: nextTotal, saleItems: normalized });
      // A line taken out takes its own price level with it: added again, it follows the sale.
      setLineLevels(cart.filter((line) => line.productId && !normalized.some((kept) => kept.productId === line.productId)).map((line) => line.productId), undefined);
      // The Other amount line is the amount typed on the keypad (15): taken out here, it is gone there too, or it would
      // be in the sale again after Amount.
      if (cart.some(isOtherAmount) && !normalized.some(isOtherAmount)) patchSaleDraft("Sell", { amountText: "", amountPesewas: 0 });
      setError("");
    } catch (cartError) {
      setError(cartError instanceof RangeError ? t("sellItems.totalTooLarge") : t("sellItems.updateFailed"));
    }
  }

  // pricing: linePricing of the item (unitPricePesewas and, with price levels, priceLevelId and priceSource).
  function addProduct(product, pricing) {
    const existing = cart.find((line) => line.productId === product.id);
    let nextCart;
    try {
      nextCart = existing
        ? cart.map((line) => line.productId === product.id ? stepLine(line, 1) : line)
        : [...cart, { productId: product.id, name: product.name, quantityMilli: QUANTITY_SCALE, unit: normalizeUnit(product.unit), ...pricing }];
    } catch {
      setError(t("sellItems.updateFailed"));
      return;
    }
    updateCart(nextCart);
  }

  // Wiring 20 TAP ADDS ONE: a tap on a tile of a whole-number unit adds one at once, with the checks and the words of
  // Add on How many? (38). Kg and litre items open 38 first: one whole unit is the wrong start for them.
  function chooseProduct(product) {
    const wholeUnit = !unitAllowsFraction(product.unit);
    setTappedId(wholeUnit ? product.id : null);
    // Not priced yet (null, or 0 in older data): the owner types the price on 37 first.
    const pricing = priceOf(product);
    if (cart.some((line) => line.productId === product.id)) {
      addProduct(product, pricing);
      return;
    }
    if (pricing.unitPricePesewas === null) {
      onNavigate("HowMuchIsItem", { product, saleItems: cart });
      return;
    }
    if (!wholeUnit) {
      onNavigate("HowManyItem", { product, saleItems: cart, ...pricing });
      return;
    }
    if (!isRecordId(product.id)) {
      setError(t("sellItems.updateFailed"));
      return;
    }
    addProduct(product, pricing);
  }

  function openQuantity(line) {
    onNavigate("HowManyItem", {
      product: { id: line.productId, name: line.name, unit: line.unit, defaultPricePesewas: line.unitPricePesewas },
      quantityMilli: line.quantityMilli,
      saleItems: cart,
      mode: "edit"
    });
  }

  // Wiring 20 LESS ON THE TILE: the cart's Less, and at 1 or less its bin. A minus raises no stock notice.
  function lessProduct(product) {
    const line = cart.find((item) => item.productId === product.id);
    if (!line) return;
    setTappedId(null);
    updateCart(line.quantityMilli <= QUANTITY_SCALE
      ? cart.filter((item) => item !== line)
      : cart.map((item) => item === line ? stepLine(item, -1) : item));
  }

  // The item last tapped and what the sale has of it, for the notice that there is less than that (OverStockNotice).
  const tapped = {
    product: result?.products.find((product) => product.id === tappedId),
    sellingMilli: cart.find((line) => line.productId === tappedId)?.quantityMilli ?? 0
  };

  return { result, query, setQuery, normalizedQuery, products, fewTiles, pressHandlers, cart, total, error, tapped, updateCart, chooseProduct, lessProduct, openQuantity, priceOf };
}

// rules_global.sell_items_first 4: the quiet tile a salesperson sees above the tiles when the owner
// needs items on every sale (no colour block, no button: it only says why there is no Amount).
export function OwnerNeedsItems() {
  return (
    <p data-owner-needs-items="" className="w-full max-w-[480px] rounded-xl border-2 border-edge-mid bg-light-page px-3 py-2 text-[17px] text-[#0F172A]">
      {t("sellItems.ownerNeedsItems")}
    </p>
  );
}

// onFocusChange (phone 20): told when Find item gains or loses focus, so the Next bar hides while the
// keyboard is open.
export function ItemSearch({ query, onChange, onFocusChange }) {
  return (
    <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
      <Search size={24} aria-hidden="true" />
      <span className="sr-only">{t("sellItems.find")}</span>
      <SearchInput thing="item" value={query} onChange={(event) => onChange(event.target.value)} onFocus={onFocusChange && (() => onFocusChange(true))} onBlur={onFocusChange && (() => onFocusChange(false))} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
    </label>
  );
}

// The tiles, + New item and the empty and search states (wiring 20 "Item tiles", "Empty and search
// states"). gridClassName, newItemClassName and emptyClassName let D9 set its own columns; children
// come after + New item (the wide Other amount tile). Stock arrived (80) has no + New item (no onNewItem)
// and its badge reads +n (badgeSign).
// Without edit_items (a salesperson) nobody sets a price or adds an item: on Sell a tile without a price
// is off ("No price yet") and there is no + New item. On Stock arrived no price is needed, so its tiles
// stay on.
// The colours of a tile in the sale (fill and border). The summary button of 20 has the same ones.
export const SELECTED_TILE_COLOURS = "border-primary bg-light-tab";
// The count of the Less pill as room with no words of its own, so it is as wide as the pill whatever the count.
const PILL_ROOM = "invisible overflow-hidden whitespace-nowrap text-[17px] font-button tabular-nums before:content-[attr(data-room)]";
// The tap area is the pill's width (icon and padding, 48px at least). The name leaves that less the 14px of the pill
// that lie outside its box (the tile's border and padding, and the overhang), with 4px between them.
const PILL_TAP_ROOM = `block h-0 min-w-12 pl-6 pr-1.5 ${PILL_ROOM}`;
const PILL_NAME_ROOM = `float-right ml-1 h-[21px] min-w-[34px] pl-4 ${PILL_ROOM}`;

// unitPrice: the price to show (on Sell that of the sale's level; a fallback shows the base price with no mark).
const ItemTile = memo(function ItemTile({ product, unitPrice, inSaleLine, edits, onChoose, onLess, badgeSign, tight, className }) {
  const hasPrice = unitPrice !== null;
  const priceText = hasPrice ? formatGhs(unitPrice) : t(edits ? "items.setPrice" : "items.noPrice");
  // Kg and litre lines say their unit in the badge and in the tile's name.
  const withUnit = Boolean(inSaleLine) && unitAllowsFraction(inSaleLine.unit);
  const inSale = withUnit ? formatQuantity(inSaleLine.quantityMilli, inSaleLine.unit) : quantityText(inSaleLine?.quantityMilli);
  const tileName = inSaleLine
    ? t(badgeSign === "+" ? "stock.tileNameArrived" : "sellItems.tileNameInSale", { name: product.name, price: priceText, count: inSale })
    : t("sellItems.tileName", { name: product.name, price: priceText });
  const left = stockText(product);
  const off = !edits && !hasPrice && !inSaleLine && badgeSign === "×";
  // tight (the phone grids, Sell and Stock arrived): the price and the chip take the name's line height and no gap, so 17px text still
  // gives a tile of about 62px. No avatar at any phone width (owner, 22 Dec 2026): it only repeats the first letter
  // of the name and takes the room a price and its chip need to share one line.
  // Wide Sell and Stock arrived keep their spacing and the avatar.
  const priceClass = `block whitespace-nowrap text-[17px] font-amount ${tight ? "leading-tight " : ""}tabular-nums text-primary-ink`;
  // Sell only: a tile in the sale has Less on its badge (Stock arrived passes no onLess).
  const less = inSaleLine ? onLess : undefined;
  const badgeText = `${withUnit && badgeSign === "×" ? "" : badgeSign}${inSale}`;
  // The wrapper is always there, so the tile keeps its focus when Less comes and goes.
  return (
    <div className="relative flex">
    <button
      type="button"
      data-item-tile={product.name}
      aria-label={left ? `${tileName}, ${left}` : tileName}
      disabled={off}
      onClick={() => onChoose(product)}
      // Soft look (rules_global.visual_system point 7, 17 Dec 2026): a 1px #E2E8F0 hairline, about 62px high, a
      // 34px tinted avatar (not on the phone Sell grid). In the sale: the existing selected fill, a 2px dark-green border and the x-N badge.
      // The padding is one px larger unselected so the 1px/2px border never changes the tile's size.
      className={`relative ${DISABLED_ROW} flex min-h-[62px] min-w-0 flex-1 items-center gap-2 rounded-[18px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring ${inSaleLine ? `border-2 px-2 py-2 ${SELECTED_TILE_COLOURS}` : "border border-edge bg-white px-[9px] py-[9px]"} text-left ${className}`}
    >
      {!tight && (
        <span aria-hidden="true" data-tile-avatar="" className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-[17px] font-button ${AVATAR_TINT}`}>
          {product.name.charAt(0).toUpperCase()}
        </span>
      )}
      <span className={`flex min-w-0 flex-1 flex-col ${tight ? "" : "gap-0.5"}`}>
        {/* sweep_30b point 23: on Sell at most two lines, then …; the button's name says the whole name. Stock arrived the
            same on rail and wide (stock_arrived_layout point 2); on the phone (tight) it keeps the whole name. */}
        <strong data-tile-name="" className={`min-w-0 ${less && !/\S{12}/.test(product.name) ? "" : "break-words"} ${badgeSign === "×" || !tight ? "line-clamp-2" : ""} text-[17px] font-name leading-tight text-slate-900 ${inSaleLine && !less ? "mr-9" : ""}`}>
          {/* The pill reaches down only the first line: that line stops short of it, the next has the whole width.
              In a block of its own, so the float works inside the two-line clamp. A word too wide to stand beside the
              pill goes under it whole; only a name with a very long word may break inside it. */}
          {less ? <span className="block"><span aria-hidden="true" data-room={badgeText} className={PILL_NAME_ROOM} />{product.name}</span> : product.name}
        </strong>
        {left ? (
          <span className={`flex min-w-0 flex-wrap items-center gap-x-2 ${tight ? "" : "gap-y-0.5"}`}>
            <span data-tile-price="" className={priceClass}>{priceText}</span>
            <StockChip product={product} compact tight={tight} />
          </span>
        ) : <span data-tile-price="" className={priceClass}>{priceText}</span>}
      </span>
      {/* The badge hangs over the corner so it clears the name and price. The accessible name also says the count. */}
      {inSaleLine && (
        <span data-count-badge="" className={`absolute -right-1.5 -top-1.5 flex h-6 items-center justify-center gap-0.5 rounded-full bg-primary px-1.5 text-[17px] font-button leading-none tabular-nums text-on-primary ring-2 ring-white ${less ? "min-w-12" : "min-w-6"}`}>
          {less && <Minus size={16} strokeWidth={3} aria-hidden="true" />}
          {badgeText}
        </span>
      )}
    </button>
    {/* The pill's tap area, over the badge: 48px high, up into the gap, so it ends above the price. */}
    {less && (
      <button
        type="button"
        data-tile-less={product.name}
        aria-label={t("sellItems.less", { name: product.name })}
        onClick={(event) => {
          // The pill goes with the line: the focus goes back to its tile.
          if (inSaleLine.quantityMilli <= QUANTITY_SCALE) event?.currentTarget?.previousElementSibling?.focus?.({ preventScroll: true });
          less(product);
        }}
        className="absolute -right-1 -top-[18px] z-[1] flex h-12 flex-col rounded-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring"
      >
        <span aria-hidden="true" data-room={badgeText} className={PILL_TAP_ROOM} />
      </button>
    )}
    </div>
  );
});

const TILE_BATCH_SIZE = 24;
const LATER_BATCH_SIZE = 96;

// priceOf: Sell's price of an item at the sale's level; without it (Stock arrived) the item's own price.
export function ItemTiles({ cart, products, result, normalizedQuery, onChoose, onLess, onNewItem: onNewItemAsked, gridClassName, newItemClassName, emptyClassName, tileClassName = "", deferOffscreen = false, badgeSign = "×", tight = false, priceOf, children }) {
  const edits = useCan("edit_items");
  const onNewItem = edits ? onNewItemAsked : undefined;
  const [tileLimit, setTileLimit] = useState(TILE_BATCH_SIZE);
  const largeGrid = deferOffscreen && products.length > TILE_BATCH_SIZE;
  const allMounted = !largeGrid || tileLimit >= products.length;
  // Yield between batches so the first rows are usable while the rest of the catalog mounts.
  useEffect(() => {
    if (allMounted) return;
    // After the first rows a batch is larger: each one lays the whole grid out again, so 2,000 items in batches of 24
    // took 16 s on a slow phone.
    const timer = setTimeout(() => setTileLimit(tileLimit + (tileLimit < LATER_BATCH_SIZE ? TILE_BATCH_SIZE : LATER_BATCH_SIZE)), 0);
    return () => clearTimeout(timer);
  }, [allMounted, tileLimit]);
  // Leave room outside the paint containment for the cart badge on the tile's corner.
  const offscreenClass = largeGrid ? " [content-visibility:auto] [contain-intrinsic-block-size:auto_64px] [overflow-clip-margin:8px]" : "";
  const mountedProducts = allMounted ? products : products.slice(0, tileLimit);

  if (result === undefined) return <p role="status">{t("items.loading")}</p>;
  if (result.error) return <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{result.error}</p>;
  return (
    <div className={gridClassName ?? "grid grid-cols-2 gap-2 sm:grid-cols-3"}>
      {mountedProducts.map((product) => (
        <ItemTile
          key={product.id}
          product={product}
          unitPrice={priceOf ? priceOf(product).unitPricePesewas : itemPricePesewas(product)}
          inSaleLine={cart.find((line) => line.productId === product.id)}
          edits={edits}
          onChoose={onChoose}
          onLess={onLess}
          badgeSign={badgeSign}
          tight={tight}
          className={`${tileClassName}${offscreenClass}`}
        />
      ))}
      {/* "+ New item" never sits alone in a half-width row: with an even number of item tiles
          (zero included, and a search that matches nothing) it spans the whole row; with an odd
          number it is the last tile, beside the last item. One rule on the tile count. */}
      {/* rules_global.button_system.add: the shared AddButton as the 72px grid tile. */}
      {allMounted && onNewItem && (
        <AddButton size="tile" onClick={onNewItem} className={newItemClassName ?? (products.length % 2 === 0 ? "col-span-full" : "")}>
          {t("sellItems.newItem")}
        </AddButton>
      )}
      {allMounted && children}
      {/* Wiring 20 "Empty and search states": no items at all and nothing typed says how to add
          the first one; "No items match that search." only when something typed matches nothing.
          "+ New item" is a <strong> in the tile label's dark green; the rest is regular weight. */}
      {!products.length && (
        <p className={emptyClassName ?? "col-span-2 sm:col-span-3 rounded-xl border-2 border-edge-mid bg-white p-3"}>
          {normalizedQuery ? t("sellItems.noMatches") : !edits ? t("items.emptyForSalesperson") : (
            <>
              {t("sellItems.noItemsYetStart")}{" "}
              <strong className="font-button text-primary">+ {t("sellItems.newItem")}</strong>{" "}
              {t("sellItems.noItemsYetEnd")}
            </>
          )}
        </p>
      )}
    </div>
  );
}

// sell_tiles_four points 12 and 13: a tile that takes the keyboard's focus is never left behind the rows that stay at
// the top (data-sell-stuck, where they are sticky) or behind the foot. The rows of Items on the phone the same, over
// Stock arrived and Count stock (items_page point 4). Asked a frame later: the browser scrolls after the focus event.
const FEET = "[data-sell-foot], [data-stock-buttons]";
export function keepTileClear({ target }) {
  if (!target.matches?.(":focus-visible") || target.closest(FEET)) return;
  requestAnimationFrame(() => {
    const area = target.closest("[data-page-area]");
    if (!area) return;
    const { top, bottom } = target.getBoundingClientRect();
    const under = Math.max(0, ...[...area.querySelectorAll("[data-sell-stuck]")]
      .filter((row) => getComputedStyle(row).position === "sticky")
      .map((row) => row.getBoundingClientRect().bottom - top));
    const foot = area.querySelector(FEET);
    if (under > 0) area.scrollTop -= under + 8;
    else if (foot && bottom > foot.getBoundingClientRect().top) area.scrollTop += bottom - foot.getBoundingClientRect().top + 8;
  });
}

// sell_tiles_four point 2, and stock_arrived_layout point 3: what each Show more adds.
export const MORE_TILES = 8;
// The phone: side by side while they fit, else one under the other. Rail and wide have them in the foot.
const TILES_BUTTON = "grow basis-36 whitespace-nowrap px-2!";

// Show more and Show less of the tiles of Sell and of Stock arrived. onMore, onLess: false when it is not there.
export function MoreLess({ foot, onMore, onLess }) {
  return (
    <>
      {onMore && (
        <PosSecondaryButton type="button" data-sell-tiles-toggle="" onClick={onMore} className={foot ? FOOT_BUTTON : TILES_BUTTON}>
          {t("whatSells.showMore")}
          <ChevronDown size={24} aria-hidden="true" />
        </PosSecondaryButton>
      )}
      {onLess && (
        <PosSecondaryButton type="button" data-sell-tiles-less="" onClick={onLess} className={foot ? FOOT_BUTTON : TILES_BUTTON}>
          {t("sellItems.showLess")}
          <ChevronUp size={24} aria-hidden="true" />
        </PosSecondaryButton>
      )}
    </>
  );
}

// The tiles of Sell (rules_global.sell_tiles_four): the few of useSellCart, and under the whole grid (so + New item
// keeps its place) Show more for the next 8 and Show less to go back to the few. While something is typed in Find
// item every match shows and there is no button. Closed each time Sell opens: the state lives here only. `sale` is
// useSellCart's; the rest goes to ItemTiles.
// foot (rail and wide, point 13): these two, + New item and + Other amount (when it has onOtherAmount) stand in the
// pinned foot instead; `after` is the line between the last tile and the foot.
export function SellTiles({ sale, foot = null, after = null, ...tiles }) {
  const edits = useCan("edit_items");
  // The ids Show more has brought up, in the order they came, so no tile on screen moves; null while closed.
  const [openedIds, setOpenedIds] = useState(null);
  const { products, fewTiles, normalizedQuery } = sale;
  let shown = fewTiles;
  if (openedIds) {
    const byId = new Map(products.map((product) => [product.id, product]));
    const opened = openedIds.map((id) => byId.get(id)).filter(Boolean);
    // An item that joined the sale from further down (found by Find item) goes after them.
    shown = [...opened, ...fewTiles.filter((product) => !openedIds.includes(product.id))];
  }
  const more = !normalizedQuery && shown.length < products.length;
  const less = !normalizedQuery && openedIds !== null && shown.length > fewTiles.length;
  const showMore = () => setOpenedIds([...shown, ...products.filter((product) => !shown.includes(product)).slice(0, MORE_TILES)].map((product) => product.id));
  const moreLess = (more || less) && <MoreLess foot={Boolean(foot)} onMore={more && showMore} onLess={less && (() => setOpenedIds(null))} />;
  // As the tiles: nothing of the foot while the items load or cannot be read.
  const ready = sale.result !== undefined && !sale.result.error;
  const newItem = edits && foot?.onNewItem, otherAmount = foot?.onOtherAmount;
  return (
    <div className="flex flex-col gap-3" {...sale.pressHandlers}>
      <ItemTiles cart={sale.cart} products={normalizedQuery ? products : shown} result={sale.result} normalizedQuery={normalizedQuery} onChoose={sale.chooseProduct} onLess={sale.lessProduct} priceOf={sale.priceOf} deferOffscreen {...tiles} />
      {after}
      {!foot && moreLess && <div data-sell-tiles-buttons="" className="flex flex-wrap justify-center gap-3">{moreLess}</div>}
      {foot && ready && (newItem || otherAmount || moreLess) && (
        <ListFoot sticks data-sell-foot="">
          {(newItem || otherAmount) && (
            <FootRow stacks>
              {newItem && <AddButton onClick={newItem} className={`${FOOT_BUTTON} hover:bg-light-hover`}>{t("sellItems.newItem")}</AddButton>}
              {/* Wiring 20 "Wide Other amount tile": what Back does on phone 20 (opens 15, the cart is kept). */}
              {otherAmount && <AddButton data-other-amount="" aria-label={t("sellItems.otherAmount")} onClick={otherAmount} className={`${FOOT_BUTTON} hover:bg-light-hover`}>{t("sellItems.otherAmount")}</AddButton>}
            </FootRow>
          )}
          {moreLess && <FootRow stacks data-sell-tiles-buttons="">{moreLess}</FootRow>}
        </ListFoot>
      )}
    </div>
  );
}

// The lines of the sale with their controls (wiring 20 "Line controls and amounts"): below 640px an item
// line has two rows; from 640px (and so on every wide layout) one row: name, Less, quantity, More, the
// amount, the bin. The Other amount line has no stepper.
export function SaleLines({ cart, onUpdateCart, onQuantity, className = "space-y-2 rounded-[18px] border border-edge bg-white p-[13px]" }) {
  // With price levels a line carries its level under the name; a tap on it unfolds the levels inside the line.
  const levels = useLineLevels(cart);
  const titled = (line) => {
    const tag = levels.tag(line);
    const name = <strong className={`${tag ? "block" : "min-w-0 flex-1 sm:order-1"} break-words text-[17px] font-name leading-tight text-slate-900 sm:text-[19px]`}>{line.name}</strong>;
    return tag ? <div className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:order-1">{name}{tag}</div> : name;
  };
  return (
    <section className={className}>
      {levels.above}
      {cart.map((line) => line.productId === null ? (
        <div key="other-amount" className="flex min-h-12 items-center gap-2 border-b border-edge-soft pb-2 last:border-b-0 last:pb-0">
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-[17px] font-name text-slate-900 sm:text-[19px]">{line.name}</strong>
            <span className="block text-helper font-body text-[#475569]">{line.subtitle}</span>
          </span>
          <b className="ml-auto shrink-0 whitespace-nowrap text-right text-[17px] font-amount tabular-nums text-slate-900 sm:text-[19px]">
            {formatGhs(line.total_amount)}
          </b>
          <button
            type="button"
            aria-label={t("sellItems.remove", { name: line.name })}
            onClick={() => onUpdateCart(cart.filter((item) => item.productId !== null))}
            className={BIN_CLASS}
          >
            <Trash2 size={22} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div key={line.productId} data-cart-line="" className="flex flex-col gap-2 border-b border-edge-soft pb-2 last:border-b-0 last:pb-0 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex items-start justify-between gap-2 sm:contents">
            {titled(line)}
            <b className="shrink-0 whitespace-nowrap text-right text-[17px] font-amount tabular-nums text-slate-900 sm:order-5 sm:ml-auto sm:min-w-20 sm:text-[19px]">
              {formatGhs(line.total_amount)}
            </b>
          </div>
          {levels.choices(line)}
          <div className="flex items-center justify-between gap-2 sm:contents">
            <div className="flex items-center gap-1 sm:contents">
              <button
                type="button"
                aria-label={t("sellItems.less", { name: line.name })}
                disabled={line.quantityMilli <= QUANTITY_SCALE}
                onClick={() => onUpdateCart(cart.map((item) => item.productId === line.productId ? stepLine(item, -1) : item))}
                className={STEP_CLASS + " sm:order-2"}
              >
                −
              </button>
              <button
                type="button"
                aria-label={t("sellItems.quantity", { name: line.name })}
                onClick={() => onQuantity(line)}
                className={`flex min-h-12 w-28 shrink-0 items-center justify-center rounded-[12px] border-0 ${SECONDARY_TINT} px-1 text-center text-lg leading-tight font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring sm:order-3 sm:w-36 sm:text-[22px]`}
              >
                {formatQuantity(line.quantityMilli, line.unit)}
              </button>
              <button
                type="button"
                aria-label={t("sellItems.more", { name: line.name })}
                onClick={() => onUpdateCart(cart.map((item) => item.productId === line.productId ? stepLine(item, 1) : item))}
                className={STEP_CLASS + " sm:order-4"}
              >
                +
              </button>
            </div>
            <button
              type="button"
              aria-label={t("sellItems.remove", { name: line.name })}
              onClick={() => onUpdateCart(cart.filter((item) => item.productId !== line.productId))}
              className={BIN_CLASS + " sm:order-6"}
            >
              <Trash2 size={22} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

// Wide D9 "This sale": two rows per line at every wide width. Row 1: the item name (wraps between words
// only, at least 40% of the row) and the amount at the right (nowrap). Row 2: Less, quantity, More at the
// left and the bin at the right. The same controls, labels and accessible names as phone 20.
const LINE_NAME = "min-w-[40%] flex-1 [overflow-wrap:break-word] text-[19px] font-name leading-tight text-slate-900";
const LINE_AMOUNT = "shrink-0 whitespace-nowrap text-right text-[19px] font-amount tabular-nums text-slate-900";
const LINE_CLASS = "flex flex-col gap-2 border-b border-edge-soft pb-2 last:border-b-0 last:pb-0";

// products: the items on offer; D9 is also Review and pay, so a line shows the "Only 3 were in stock" line.
export function StackedSaleLines({ cart, onUpdateCart, onQuantity, products = [], className = "space-y-2" }) {
  const overStock = (line) => overStockLine(products.find((product) => product.id === line.productId), line.quantityMilli);
  const levels = useLineLevels(cart);
  const titled = (line) => {
    const tag = levels.tag(line);
    const name = <strong data-line-name="" className={tag ? LINE_NAME.replace("min-w-[40%] flex-1", "block") : LINE_NAME}>{line.name}</strong>;
    return tag ? <div className="flex min-w-[40%] flex-1 flex-col items-start gap-1">{name}{tag}</div> : name;
  };
  return (
    <section className={className}>
      {levels.above}
      {cart.map((line) => line.productId === null ? (
        <div key="other-amount" data-sale-line="" className={LINE_CLASS}>
          <div className="flex items-start justify-between gap-2">
            <span data-line-name="" className="min-w-[40%] flex-1">
              <strong className="block [overflow-wrap:break-word] text-[19px] font-name text-slate-900">{line.name}</strong>
              <span className="block text-helper text-slate-700">{line.subtitle}</span>
            </span>
            <b className={LINE_AMOUNT}>{formatGhs(line.total_amount)}</b>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              aria-label={t("sellItems.remove", { name: line.name })}
              onClick={() => onUpdateCart(cart.filter((item) => item.productId !== null))}
              className={BIN_CLASS}
            >
              <Trash2 size={22} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div key={line.productId} data-sale-line="" data-cart-line="" className={LINE_CLASS}>
          <div className="flex items-start justify-between gap-2">
            {titled(line)}
            <b className={LINE_AMOUNT}>{formatGhs(line.total_amount)}</b>
          </div>
          <div data-line-controls="" className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={t("sellItems.less", { name: line.name })}
                disabled={line.quantityMilli <= QUANTITY_SCALE}
                onClick={() => onUpdateCart(cart.map((item) => item.productId === line.productId ? stepLine(item, -1) : item))}
                className={STEP_CLASS}
              >
                −
              </button>
              <button
                type="button"
                aria-label={t("sellItems.quantity", { name: line.name })}
                onClick={() => onQuantity(line)}
                className={`flex min-h-12 w-36 shrink-0 items-center justify-center rounded-[12px] border-0 ${SECONDARY_TINT} px-1 text-center text-[22px] leading-tight font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring`}
              >
                {formatQuantity(line.quantityMilli, line.unit)}
              </button>
              <button
                type="button"
                aria-label={t("sellItems.more", { name: line.name })}
                onClick={() => onUpdateCart(cart.map((item) => item.productId === line.productId ? stepLine(item, 1) : item))}
                className={STEP_CLASS}
              >
                +
              </button>
            </div>
            <button
              type="button"
              aria-label={t("sellItems.remove", { name: line.name })}
              onClick={() => onUpdateCart(cart.filter((item) => item.productId !== line.productId))}
              className={BIN_CLASS}
            >
              <Trash2 size={22} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
          {/* Under the controls (as on Review and pay), so Less and More never move when it appears. */}
          {overStock(line) && <p data-over-stock="" className="text-[17px] font-body text-status-brown">{overStock(line)}</p>}
          {levels.choices(line)}
        </div>
      ))}
    </section>
  );
}
