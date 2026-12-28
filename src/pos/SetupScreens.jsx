import { useContext, useState } from "react";
import { updateProduct } from "../db/products.js";
import { useLazyPart } from "./lazyScreens.jsx";
import { formatGhs } from "../lib/money.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { linePricing } from "../lib/salePricing.js";
import { loadPriceBook, PriceBookContext } from "./priceBook.js";
import { saleCustomerOf } from "./saleDraft.js";
import { isRecordId } from "../lib/ids.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../lib/saleItems.js";
import { QUANTITY_SCALE, isQuantityMilli, isTooSmallToSell, quantityMilliFromPad, quantityText } from "../lib/quantity.js";
import StockChip from "./StockChip.jsx";
import OverStockNotice from "./OverStockNotice.jsx";
import { useStockOf } from "./useStockOf.js";
import { DEFAULT_UNIT, normalizeUnit, unitAllowsFraction, unitLabel } from "../lib/units.js";
import { amountTextToPesewas, COUNT_KEYPAD, MONEY_KEYPAD, pressAmountKey, QUANTITY_KEYPAD } from "./amountKeypad.js";
import { posText as t } from "./i18n.js";
import AmountKeypad from "./AmountKeypad.jsx";
import { PosCard, PosPage, PosPrimaryButton, PosBottomRow, BOTTOM_ROW_PAGE } from "./PosComponents.jsx";
import { useLayoutContext } from "./layout.js";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { useBackBlock } from "./browserBack.js";
import { useFormErrors } from "./formErrors.js";

// 37 How much is one? and 38 How many?, opened by a tile of Sell. The first-run screens are in FirstRunScreens.jsx.

// Wide D9 (wiring 20 "Wide keyboard"): 37 and 38 are drawn inside a WideDialog over D9; the same
// content without the page around it. The phone keeps PosPage.
function DialogBody({ children }) {
  return <div className="flex flex-col gap-3">{children}</div>;
}

export function HowMuchIsItem({ params, onBack, onReturnTo, dialog = false }) {
  const Page = dialog ? DialogBody : PosPage;
  const product = params.product;
  // The shared amount keypad (wiring rules_global.amount_entry): 4 . 5 is GH₵4.50, read by integer math.
  const [priceText, setPriceText] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  const pricePesewas = amountTextToPesewas(priceText);
  // rules_global.form_errors: shown after Save price with no price, gone once the price is above zero.
  const priceErrors = useFormErrors([["price", Number.isSafeInteger(pricePesewas) && pricePesewas > 0 ? "" : t("sellItems.invalidPrice", { zero: formatGhs(0) })]]);

  async function savePrice() {
    if (!product || saving) return;
    setError("");
    if (!priceErrors.check()) return;
    setSaving(true);
    setError("");
    try {
      const updatedProduct = await updateProduct(product.id, { name: product.name, pricePesewas });
      // Save price returns to 20 (contract 37) with the item in the sale, as a tap on a
      // priced tile does: one more of it.
      const currentItems = normalizeSaleItems(params.saleItems ?? []);
      // The price saved is the item's own; the line takes it as the sale's level takes it (a level with no price of its
      // own for the item: the base price, "fallback").
      const pricing = linePricing({ ...product, defaultPricePesewas: pricePesewas }, saleCustomerOf().priceLevelId, await loadPriceBook());
      const saleItems = currentItems.some((item) => item.productId === product.id)
        ? currentItems.map((item) => item.productId === product.id ? { ...item, quantityMilli: item.quantityMilli + QUANTITY_SCALE } : item)
        : [...currentItems, {
          productId: product.id, name: updatedProduct?.name ?? product.name, quantityMilli: QUANTITY_SCALE,
          unit: normalizeUnit(updatedProduct?.unit ?? product.unit), ...pricing
        }];
      onReturnTo("SellWithItems", { saleItems, amountPesewas: totalSaleItemsPesewas(saleItems) });
    } catch (saveError) {
      console.error("Could not save this item's price.", saveError);
      setError(saveError instanceof TypeError ? saveError.message : t("sellItems.priceSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  // rules_global.back_button.bottom_rule: on the phone Back is in the bottom row beside Save price; wide and the
  // dialog over D9 keep Back beside the title.
  const { wide } = useLayoutContext();
  const bottomRow = !dialog && !wide;
  const title = t("setup.priceTitle", { name: product?.name ?? "" });
  const saveButton = (
    <PosPrimaryButton type="button" disabled={saving || !product} onClick={() => void savePrice()} className={bottomRow ? "h-14 min-h-0" : "mt-auto"}>{saving ? t("items.saving") : t("sellItems.savePrice")}</PosPrimaryButton>
  );

  return (
    <Page className={`flex flex-col gap-3 ${bottomRow ? BOTTOM_ROW_PAGE : ""}`}>
      <ScreenHeader title={title} onBack={bottomRow ? undefined : onBack} />
      <PosCard className="rounded-[20px] px-4 py-2.5 text-right">
        <p className="text-[17px] font-name text-slate-800">{t("setup.priceFor")}</p>
        <output aria-live="polite" className="block text-5xl font-amount-big">{formatGhs(pricePesewas)}</output>
      </PosCard>
      <AmountKeypad disabled={saving} onKey={(key) => { setPriceText((current) => pressAmountKey(current, key, MONEY_KEYPAD)); setError(""); }} />
      {(priceErrors.message || error) && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{priceErrors.message || error}</p>}
      {bottomRow ? <PosBottomRow onBack={onBack}>{saveButton}</PosBottomRow> : saveButton}
    </Page>
  );
}

// 38's title, also its dialog's name on wide: kg and litre ask how much, the others how many.
export function quantityTitleKey(product) {
  return unitAllowsFraction(product?.unit) ? "setup.amountTitle" : "setup.quantityTitle";
}

export function HowManyItem({ params, onBack, onReturnTo, dialog = false }) {
  const Page = dialog ? DialogBody : PosPage;
  const product = params.product;
  const isEditingExisting = params.mode === "edit" || params.setQuantity === true;
  // Price levels: opened from a line of the cart, the line's price is shown as it is now (its level may be changed
  // here), and its level choice is fetched; only in a shop with two or more levels.
  const cartLine = isEditingExisting ? (params.saleItems ?? []).find((item) => item.productId === product?.id) : undefined;
  const book = useContext(PriceBookContext);
  const LineLevelChoice = useLazyPart("credit", "LineLevelChoice", params.mode === "edit" && Boolean(book?.levels.some((level) => level.isBase !== true)));
  const unitPricePesewas = cartLine?.unitPricePesewas ?? params.unitPricePesewas ??
    // Not priced yet (null, or 0 in older data) reads as 0 here, as before: Add to sale refuses it.
    (product ? itemPricePesewas(product) ?? 0 : null);
  const unit = product?.unit ?? DEFAULT_UNIT;
  const decimals = unitAllowsFraction(unit);
  // Typed on the shared keypad: whole numbers ("." is off), or up to 3 decimals for kg and litre. The
  // first digit (or ".") replaces the starting number, Delete edits it.
  const [pad, setPad] = useState(() => ({
    text: quantityText(isQuantityMilli(params.quantityMilli) ? params.quantityMilli : QUANTITY_SCALE),
    fresh: true
  }));
  const [error, setError] = useState("");
  const quantityMilli = quantityMilliFromPad(pad.text, unit);
  // Kg and litre show their unit ("2.5 kg"); the others show the number alone.
  const typedUnit = decimals ? ` ${unitLabel(unit, quantityMilli === QUANTITY_SCALE)}` : "";
  // What is left now, and what this would sell in all (Add to an item already in the sale adds to it).
  const stockProduct = useStockOf([product?.id]).find((row) => row.id === product?.id);
  const alreadyMilli = isEditingExisting ? 0 : (params.saleItems ?? []).find((item) => item.productId === product?.id)?.quantityMilli ?? 0;
  const sellingMilli = quantityMilli + alreadyMilli;
  const pressCount = (key) => setPad((current) => {
    if (key === "." && !decimals) return current;
    return { text: pressAmountKey(current.fresh && key !== "Delete" ? "" : current.text, key, decimals ? QUANTITY_KEYPAD : COUNT_KEYPAD), fresh: false };
  });

  function addToSale() {
    if (!product || !isRecordId(product.id) ||
      !Number.isSafeInteger(unitPricePesewas) || unitPricePesewas <= 0) {
      setError(t("sellItems.updateFailed"));
      return;
    }
    if (!isQuantityMilli(quantityMilli)) {
      setError(t("sellItems.aboveZero"));
      return;
    }
    try {
      const currentItems = normalizeSaleItems(params.saleItems ?? []);
      const existing = currentItems.find((item) => item.productId === product.id);
      const nextItems = existing
        ? currentItems.map((item) => item.productId === product.id
          ? { ...item, quantityMilli: isEditingExisting ? quantityMilli : item.quantityMilli + quantityMilli }
          : item)
        : [...currentItems, {
          productId: product.id,
          name: product.name,
          quantityMilli,
          unit: normalizeUnit(product.unit),
          unitPricePesewas,
          // The level and source of that price, as the tile handed them over.
          ...(params.priceLevelId && { priceLevelId: params.priceLevelId, priceSource: params.priceSource })
        }];
      if (nextItems.some(isTooSmallToSell)) {
        setError(t("sellItems.tooSmall"));
        return;
      }
      totalSaleItemsPesewas(nextItems);
      // Back to the 20 that opened 38 (pop to it), never a second 20 on top of it.
      onReturnTo("SellWithItems", { saleItems: nextItems, amountPesewas: totalSaleItemsPesewas(nextItems) });
    } catch (addError) {
      setError(addError instanceof RangeError ? t("sellItems.totalTooLarge") : t("sellItems.updateFailed"));
    }
  }

  // ITEM 36, rules_global.back_button.bottom_rule (screen 38): on the phone Back sits in the bottom row to the
  // left of “Add {n}” (PosBottomRow, both 56px, pinned, the BOTTOM GAP of ITEM 35); wide and the dialog over D9
  // keep Back beside the title.
  const { wide } = useLayoutContext();
  const bottomRow = !dialog && !wide;
  const title = t(quantityTitleKey(product), { name: product?.name ?? "" });
  const addButton = (
    <PosPrimaryButton type="button" disabled={!product} onClick={addToSale} className={bottomRow ? "h-14 min-h-0" : "mt-auto"}>{t("setup.addQuantity", { quantity: `${quantityText(quantityMilli)}${typedUnit}` })}</PosPrimaryButton>
  );

  return (
    <Page className={`flex flex-col gap-3 ${bottomRow ? BOTTOM_ROW_PAGE : ""}`}>
      <ScreenHeader title={title} onBack={bottomRow ? undefined : onBack} />
      {product && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-lg font-amount">{decimals
            ? t("sellItems.forOne", { amount: formatGhs(unitPricePesewas), unit: unitLabel(unit, true) })
            : t("sellItems.each", { amount: formatGhs(unitPricePesewas) })}</p>
          <StockChip product={stockProduct} />
        </div>
      )}
      {LineLevelChoice && <LineLevelChoice productId={product?.id} lines={params.saleItems ?? []} onError={setError} />}
      <PosCard className="rounded-[20px] px-4 py-2.5 text-right">
        <p className="text-[17px] font-name text-slate-800">{t(decimals ? "setup.amountFor" : "setup.quantityFor", { name: product?.name ?? "" })}</p>
        <output aria-live="polite" className="block break-words text-5xl font-amount-big">{`${pad.text || "0"}${typedUnit}`}</output>
      </PosCard>
      {/* Never blocks: Add stays as it is whatever is left. */}
      <OverStockNotice product={stockProduct} name={product?.name} sellingMilli={sellingMilli} />
      <AmountKeypad decimalDisabled={!decimals} onKey={(key) => { pressCount(key); setError(""); }} />
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {bottomRow ? <PosBottomRow onBack={onBack}>{addButton}</PosBottomRow> : addButton}
    </Page>
  );
}
