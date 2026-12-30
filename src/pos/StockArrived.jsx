import { useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";
import { normalizeCostInput, normalizeProductInput } from "../db/products.js";
import { recordStockArrived } from "../db/stock.js";
import { arrivedAtOf, dateLimits } from "../lib/arrivedOn.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { amountTextPesewas, costNotBelowPrice } from "../utils/costNotBelowPrice.js";
import { QUANTITY_SCALE, cleanQuantityText, formatQuantity, parseQuantityMilli, quantityText } from "../lib/quantity.js";
import { onHandOf } from "../lib/stockLevel.js";
import { unitAllowsFraction } from "../lib/units.js";
import { useCan } from "../sync/role.js";
import ArrivedOnInput from "./ArrivedOnInput.jsx";
import { FieldHint } from "./AuthForm.jsx";
import { useBackBlock } from "./browserBack.js";
import { QuantityInput } from "./fields.jsx";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { posText as t } from "./i18n.js";
import CostPriceWarning from "./CostPriceWarning.jsx";
import { useLayoutContext } from "./layout.js";
import { FootRow, ListFoot, STUCK_ROWS } from "./ListFoot.jsx";
import MoneyField from "./MoneyField.jsx";
import { BOTTOM_ROW_PAGE, PosBottomRow, PosPage, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader } from "./ScreenHeader.jsx";
import { sellColumns } from "./SellModeSwitch.jsx";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";
import { ItemSearch, ItemTiles, keepTileClear, MORE_TILES, MoreLess, useSellableProducts } from "./SellItemsParts.jsx";
import { FIRST_STOCK_TILES, nextStockLimit, shownStockTiles } from "./stockTiles.js";
import { LINES_BOX, panelScrolls, SALE_LINES, SALE_PANEL, useLineInView, useSalePanelFit } from "./useSalePanel.js";

// Wiring 80 Stock arrived: tap what came, like Sell. Only counted items. The lines are in the route's
// params (stockLines, texts as typed), so Back keeps them by the same kept-draft rule as Sell's cart.
// rules_global.visual_system point 2 (run 3): the − + and remove keys are secondary buttons, the tint with no
// outline; disabled is the disabled grey (never a faded key).
export const STEP = `grid h-12 w-12 shrink-0 place-items-center rounded-[12px] ${SECONDARY_TINT} text-xl font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}`;

const milliOf =(line, product) => parseQuantityMilli(line.quantity, product?.unit);
// What a line adds; 0 while its number is empty or not valid.
const addedMilli = (line, product) => milliOf(line, product) || 0;

export function costProblem(text) {
  try {
    normalizeCostInput({ cost: text });
    return "";
  } catch (error) {
    return error.message;
  }
}

// “New selling price” text: "" and 0 mean the price is not changed; otherwise the item form's own price check.
function priceProblem(text) {
  if (!text.trim() || amountTextPesewas(text) === 0) return "";
  try {
    normalizeProductInput({ name: "x", price: text });
    return "";
  } catch (error) {
    return error.message;
  }
}

// The new price of a line in pesewas, or null when it is not changed (empty, 0 or not valid).
function newPriceOf(line) {
  const pesewas = amountTextPesewas(line.price ?? "");
  return pesewas !== null && pesewas > 0 && !priceProblem(line.price) ? pesewas : null;
}

// The delivery date: the browser's own date input, limits from src/lib/arrivedOn.js (Save checks them again).

// errorField: the problem the form's error box is showing ("quantity" or "cost"), if any.
export function StockLine({ line, product, showCost, showPrice = false, busy, onChange, onRemove, errorField }) {
  const currentPrice = itemPricePesewas(product);
  const added = addedMilli(line, product);
  const before = onHandOf(product);
  const step = (by) => onChange({ quantity: quantityText(added + by * QUANTITY_SCALE) });
  return (
    <div data-stock-line={product.name} className="flex flex-col gap-2 rounded-[14px] border border-edge bg-white p-3">
      <div className="flex items-start justify-between gap-2">
        <strong className="min-w-0 flex-1 break-words text-[17px] font-name leading-tight text-slate-900">{product.name}</strong>
        <b data-before-after="" className="shrink-0 whitespace-nowrap text-[17px] font-amount tabular-nums text-slate-900">
          {formatQuantity(before)} → {formatQuantity(before + added, product.unit)}
        </b>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <button type="button" aria-label={t("sellItems.less", { name: product.name })} disabled={busy || added <= QUANTITY_SCALE} onClick={() => step(-1)} className={STEP}>−</button>
          <QuantityInput
            aria-label={t("sellItems.quantity", { name: product.name })}
            inputMode={unitAllowsFraction(product.unit) ? "decimal" : "numeric"}
            disabled={busy}
            value={line.quantity}
            onChange={(event) => onChange({ quantity: cleanQuantityText(event.target.value, product.unit) })}
            {...fieldErrorProps(errorField === "quantity" && Number.isNaN(milliOf(line, product)), "stock-arrived-error")}
            className="h-12 w-16 min-w-0 rounded-[12px] border border-slate-500 bg-transparent px-1 text-center text-lg font-input tabular-nums outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring"
          />
          <button type="button" aria-label={t("sellItems.more", { name: product.name })} disabled={busy} onClick={() => step(1)} className={STEP}>+</button>
        </div>
        <button type="button" aria-label={t("sellItems.remove", { name: product.name })} disabled={busy} onClick={onRemove} className={`${STEP} text-status-red-900!`}>
          <Trash2 size={22} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      {showCost && (
        <label data-line-cost="" className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-[17px] font-name">{t("stock.paidForOne")} <span className="text-[17px] font-body text-[#475569]">{t("items.optional")}</span></span>
          <MoneyField label={`${t("stock.paidForOne")} ${product.name}`} value={line.cost} disabled={busy} onValue={(cost) => onChange({ cost })} {...fieldErrorProps(errorField === "cost" && Boolean(costProblem(line.cost)), "stock-arrived-error")} boxClassName="h-12 w-36 shrink-0 rounded-2xl border border-slate-500 px-3" textClassName="text-[17px] font-input" />
        </label>
      )}
      {showCost && showPrice && line.cost.trim() !== "" && (
        <label data-line-price="" className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-[17px] font-name">{t("stock.newPrice")}</span>
          <MoneyField
            label={`${t("stock.newPrice")} ${product.name}`}
            value={line.price ?? ""}
            disabled={busy}
            onValue={(price) => onChange({ price })}
            {...(currentPrice !== null && { placeholderException: "currentPrice", placeholderAmount: currentPrice })}
            {...fieldErrorProps(errorField === "price" && Boolean(priceProblem(line.price ?? "")), "stock-arrived-error")}
            boxClassName="h-12 w-36 shrink-0 rounded-2xl border border-slate-500 px-3"
            textClassName="text-[17px] font-input"
          />
        </label>
      )}
      {showCost && costNotBelowPrice(amountTextPesewas(line.cost), (showPrice ? newPriceOf(line) : null) ?? currentPrice) && (
        <CostPriceWarning />
      )}
    </div>
  );
}

// rules_global.stock_arrived_layout (29 Dec 2026). Rail and wide: two parts like Sell, the items at the left and at the
// right the delivery with a foot that is always in view (useSalePanel.js). onUpload opens Upload stock (96).
export default function StockArrived({ params = {}, onBack, onSaved, onUpload, onUpdateParams }) {
  const result = useSellableProducts();
  // What was paid for one is set_costs (the owner's).
  const showCost = useCan("set_costs");
  // A new selling price is an item edit (cost_price_check rule 1): edit_items too.
  const showPrice = useCan("edit_items");
  // Upload stock is a right of its own (upload_stock; capabilities.js has the rule for an older server). A locked phone
  // has it not.
  const uploads = useCan("upload_stock");
  const receives = useCan("receive_stock");
  const mayUpload = uploads && receives;
  const { mode, wide } = useLayoutContext();
  const first = wide ? FIRST_STOCK_TILES.wide : FIRST_STOCK_TILES.phone;
  const [limit, setLimit] = useState(first);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // With the lines in the route's params, so that Back from Upload stock finds the date too.
  const [today] = useState(() => dateLimits().max);
  const arrivedOn = params.stockArrivedOn ?? today;
  useBackBlock(saving);

  const counted = (result?.products ?? []).filter((product) => product.trackStock === true);
  const byId = new Map(counted.map((product) => [product.id, product]));
  // A line whose item was removed or is no longer counted is left out.
  const lines = (params.stockLines ?? []).filter((line) => byId.has(line.productId));
  const priceShown = showCost && showPrice;
  const hasCost = (line) => line.cost.trim() !== "";
  const normalizedQuery = query.trim().toLowerCase();
  const products = counted.filter((product) => product.name.toLowerCase().includes(normalizedQuery));
  const ready = lines.filter((line) => addedMilli(line, byId.get(line.productId)) > 0);
  const tileCart = ready.map((line) => ({ productId: line.productId, unit: byId.get(line.productId)?.unit, quantityMilli: addedMilli(line, byId.get(line.productId)) }));

  const panelRef = useRef(null);
  const linesRef = useRef(null);
  const fit = useSalePanelFit(panelRef, linesRef);
  const scrolls = panelScrolls(fit);
  useLineInView(linesRef, lines.map((line) => ({ productId: line.productId, quantityMilli: addedMilli(line, byId.get(line.productId)) })));

  const formErrors = useFormErrors([
    ["quantity", lines.some((line) => Number.isNaN(milliOf(line, byId.get(line.productId)))) ? t("stock.invalidQuantity") : ""],
    ["cost", showCost ? lines.map((line) => costProblem(line.cost)).find(Boolean) ?? "" : ""],
    ["price", priceShown ? lines.filter(hasCost).map((line) => priceProblem(line.price ?? "")).find(Boolean) ?? "" : ""]
  ]);

  // With nothing to save, Save cannot be pressed to show the form error, so a typed number that adds
  // nothing (0, or not valid) is said here. An empty box shows itself.
  const typed = !saving && !ready.length && !formErrors.message ? lines.find((line) => line.quantity !== "") : undefined;
  const quantityReason = !typed ? "" : t(Number.isNaN(milliOf(typed, byId.get(typed.productId))) ? "stock.invalidQuantity" : "sellItems.aboveZero");

  function setLines(next) {
    onUpdateParams({ stockLines: next });
    setError("");
  }
  const change = (productId, patch) => setLines(lines.map((line) => line.productId === productId ? { ...line, ...patch } : line));
  function tap(product) {
    if (saving) return;
    const line = lines.find((entry) => entry.productId === product.id);
    if (!line) setLines([...lines, { productId: product.id, quantity: "1", cost: "" }]);
    else change(product.id, { quantity: quantityText(addedMilli(line, product) + QUANTITY_SCALE) });
  }

  async function save() {
    if (saving || !ready.length || !formErrors.check()) return;
    setSaving(true);
    setError("");
    try {
      const saved = await recordStockArrived({
        arrivedAt: arrivedAtOf(arrivedOn),
        lines: ready.map((line) => ({
          productId: line.productId,
          quantityMilli: addedMilli(line, byId.get(line.productId)),
          unitCostPesewas: showCost ? normalizeCostInput({ cost: line.cost }) : null,
          newPricePesewas: priceShown && hasCost(line) ? newPriceOf(line) : null
        }))
      });
      onSaved(saved);
    } catch (saveError) {
      console.error("Could not save the stock that arrived.", saveError);
      // receive_stock is every role's, so a refusal here is the plan's.
      if (saveError?.name === "OwnerOnlyError") setError(t("plan.notInPlan"));
      else setError(saveError instanceof TypeError ? saveError.message : t("stock.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const hasLine = (product) => lines.some((line) => line.productId === product.id);
  const tiles = normalizedQuery ? products : shownStockTiles(products, limit, hasLine);
  const onMore = tiles.length < products.length && (() => setLimit(nextStockLimit(products, limit, hasLine, MORE_TILES)));
  const onLess = !normalizedQuery && limit > first && products.length > first && (() => setLimit(first));
  const moreLess = (onMore || onLess) && <MoreLess foot={wide} onMore={onMore} onLess={onLess} />;
  const search = <ItemSearch query={query} onChange={setQuery} />;

  const items = (
    <>
      {/* The button at the right of the line, or under it over the full width where the two do not fit. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p id="stock-arrived-why" className="flex-[999_1_auto] text-helper font-body text-[#475569]">{t("stock.arrivedHint")}</p>
        {mayUpload && counted.length > 0 && (
          <PosSecondaryButton type="button" data-upload-stock="" disabled={saving} onClick={onUpload} className="min-h-12! min-w-40 flex-[1_0_auto] gap-2! whitespace-nowrap px-4! py-0!">
            <Upload size={22} aria-hidden="true" className="shrink-0" />{t("upload.stockTitle")}
          </PosSecondaryButton>
        )}
      </div>
      {result !== undefined && !result.error && counted.length === 0 ? (
        <p data-nothing-counted="" className="text-[17px] font-body">{t("stock.nothingCounted")}</p>
      ) : (
        <>
          {wide ? <div data-sell-stuck="" className={STUCK_ROWS}>{search}</div> : search}
          <div className="flex flex-col gap-3" onFocus={wide ? keepTileClear : undefined}>
            {/* deferOffscreen: a search has no limit, and may match every item of the shop. */}
            <ItemTiles
              cart={tileCart}
              products={tiles}
              result={result}
              normalizedQuery={normalizedQuery}
              onChoose={tap}
              badgeSign="+"
              tight={!wide}
              deferOffscreen
              gridClassName={wide ? "grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3" : "grid grid-cols-2 gap-2"}
              emptyClassName="col-span-full rounded-xl border-2 border-edge-mid bg-white p-3 text-[17px]"
            />
            {moreLess && (wide
              ? <ListFoot sticks data-sell-foot=""><FootRow stacks data-sell-tiles-buttons="">{moreLess}</FootRow></ListFoot>
              : <div data-sell-tiles-buttons="" className="flex flex-wrap justify-center gap-3">{moreLess}</div>)}
          </div>
        </>
      )}
    </>
  );

  const lineList = lines.map((line) => (
    <StockLine
      key={line.productId}
      line={line}
      product={byId.get(line.productId)}
      showCost={showCost}
      showPrice={showPrice}
      busy={saving}
      errorField={formErrors.field}
      onChange={(patch) => change(line.productId, patch)}
      onRemove={() => setLines(lines.filter((entry) => entry.productId !== line.productId))}
    />
  ));
  const helper = lines.length > 0 && showCost && <p data-paid-helper="" className="text-[17px] font-body text-[#0F172A]">{t("stock.paidHelper")}</p>;
  const problem = (formErrors.message || error) && <p id={formErrors.message ? "stock-arrived-error" : undefined} role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{formErrors.message || error}</p>;
  // Rail and wide: from the start, and the day stays when the first item is tapped.
  const date = (wide || lines.length > 0) && (
    <label data-arrived-on="" className="flex flex-wrap items-center justify-between gap-3">
      <span className="min-w-0 text-[17px] font-name">{t("stock.arrivedOn")}</span>
      <ArrivedOnInput value={arrivedOn} disabled={saving} onDay={(day) => onUpdateParams({ stockArrivedOn: day })} />
    </label>
  );

  // rules_global.back_button.bottom_rule: on the phone Back is in the bottom row beside Save.
  const reason = quantityReason && <FieldHint id="stock-arrived-qty-why">{quantityReason}</FieldHint>;
  const saveButton = (
    <PosPrimaryButton type="button" disabled={saving || !ready.length} aria-describedby={!saving && !ready.length ? (quantityReason ? "stock-arrived-qty-why" : "stock-arrived-why") : undefined} onClick={() => void save()} className={wide ? "" : "h-14 min-h-0"}>
      {saving ? t("items.saving") : ready.length === 0 ? t("items.save") : t(ready.length === 1 ? "stock.saveOne" : "stock.saveMany", { count: ready.length })}
    </PosPrimaryButton>
  );

  if (!wide) {
    return (
      <PosPage className={`flex flex-col gap-3 ${BOTTOM_ROW_PAGE}`}>
        <ScreenHeader title={t("stock.arrived")} />
        {items}
        {lines.length > 0 && <section data-stock-lines="" className="space-y-2">{lineList}</section>}
        {helper}
        {problem}
        {date}
        <PosBottomRow onBack={onBack} backProps={{ disabled: saving }} reason={reason || null}>{saveButton}</PosBottomRow>
      </PosPage>
    );
  }
  return (
    // As Sell on wide: no scroll box of its own, or the delivery would stick to it instead of to the area that scrolls.
    <PosPage wide rail={mode === "rail"} className="flex flex-col gap-5 overflow-x-clip! overflow-y-visible! tabular-nums">
      <ScreenHeader wide title={t("stock.arrived")} onBack={onBack} backProps={{ disabled: saving }} />
      <div data-stock-parts="" className="grid min-h-0 flex-1 items-start gap-6" style={sellColumns(mode)}>
        <div className="flex min-w-0 flex-col gap-3">{items}</div>
        <section ref={panelRef} data-stock-panel="" aria-labelledby="this-delivery" style={{ maxHeight: fit.maxHeight, scrollPaddingBottom: fit.pinned }} className={`${SALE_PANEL} ${scrolls.panel}`}>
          <CardTitle as="h2" id="this-delivery">{t("stock.thisDelivery")}</CardTitle>
          <div ref={linesRef} data-stock-lines="" className={`${LINES_BOX} ${SALE_LINES} ${scrolls.lines}`}>
            {lines.length > 0 ? lineList : <p data-stock-empty="" className="text-[17px] text-slate-600">{t("stock.emptyDelivery")}</p>}
            {/* It scrolls with the lines: under them it would take the room of a line. */}
            {helper}
          </div>
          {/* The foot, always in view. The line over it is there both ways, so that it is as high (useSalePanel.js). */}
          <div data-stock-foot="" className={scrolls.button}>
            <div className={`flex flex-col gap-3 border-t pt-3 ${fit.whole ? "border-transparent" : "border-edge"}`}>
              {problem}
              {date}
              {saveButton}
              {reason}
            </div>
          </div>
        </section>
      </div>
    </PosPage>
  );
}
