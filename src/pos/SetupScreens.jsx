import { useEffect, useState } from "react";
import { Calculator, Check, List, Search } from "lucide-react";
import { getPreference, saveSellMode } from "../db/preferences.js";
import { updateProduct } from "../db/products.js";
import { getMoreCategoryGroups, getPopularCategories, isSomethingElseOnly, searchStarterCategories, shouldGroupStarterList, STARTER_CATEGORIES } from "../db/starterItems.js";
import { formatGhs } from "../lib/money.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { isRecordId } from "../lib/ids.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "../lib/saleItems.js";
import { QUANTITY_SCALE, formatQuantity, isQuantityMilli, isTooSmallToSell, quantityMilliFromPad, quantityText } from "../lib/quantity.js";
import { onHandOf } from "../lib/stockLevel.js";
import StockChip from "./StockChip.jsx";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT, SECONDARY_TINT } from "./softTile.js";
import { isOverStock, useStockOf } from "./useStockOf.js";
import { DEFAULT_UNIT, normalizeUnit, unitAllowsFraction, unitLabel } from "../lib/units.js";
import { amountTextToPesewas, COUNT_KEYPAD, MONEY_KEYPAD, pressAmountKey, QUANTITY_KEYPAD } from "./amountKeypad.js";
import { SearchInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import AmountKeypad from "./AmountKeypad.jsx";
import { LeaveButton, TickBadge, PosCard, PosPage, PosPrimaryButton, PosSecondaryButton, PosBackButton, PosBottomRow, BOTTOM_ROW_PAGE } from "./PosComponents.jsx";
import { useLayoutContext } from "./layout.js";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { useBackBlock } from "./browserBack.js";
import { useFormErrors } from "./formErrors.js";

// Soft look run 3 (rules_global.visual_system points 2 and 3): a sell-mode tile is the tint at rest; chosen it
// keeps its green fill with the 2px dark-green border and a tick. A 2px frame and 1px more padding keep the inside
// where it was with the old 3px border.
const MODE_TILE = "flex min-h-[110px] shrink-0 items-center gap-4 rounded-[22px] border-2 px-[17px] py-[13px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring";
const MODE_CHOSEN = "border-primary bg-light-strong";
const MODE_REST = `border-transparent ${SECONDARY_TINT}`;

export function HowDoYouWantToSell({ onNavigate, onCompleteSetup }) {
  const [sellMode, setSellMode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getPreference("sellMode", "numbers")
      .then((savedMode) => {
        if (savedMode !== "numbers" && savedMode !== "items") {
          throw new TypeError("The saved sell mode is invalid.");
        }
        if (active) setSellMode(savedMode);
      })
      .catch((loadError) => {
        console.error("Could not load the saved sell mode.", loadError);
        if (active) setError(t("setup.loadFailed"));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function continueSetup() {
    if (saving || loading || !sellMode) return;
    setSaving(true);
    setError("");
    try {
      await saveSellMode(sellMode);
      if (sellMode === "items") onNavigate("WhatDoYouSell");
      else await onCompleteSetup();
    } catch (saveError) {
      console.error("Could not save the selected sell mode.", saveError);
      setError(t("setup.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto flex flex-[1_0_auto] w-full max-w-[28rem] flex-col gap-3 px-5 py-4">
      <h1 className="text-[26px] font-title">{t("setup.sellTitle")}</h1>
      <button
        type="button"
        aria-pressed={sellMode === "numbers"}
        disabled={saving || loading || Boolean(error)}
        onClick={() => setSellMode("numbers")}
        className={`${MODE_TILE} ${sellMode === "numbers" ? MODE_CHOSEN : MODE_REST}`}
      >
        <Calculator size={36} className="shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <strong className="block text-[22px] font-button">{t("setup.amountMode")}</strong>
          <span className="text-[17px] text-slate-800">{t("setup.amountModeHint")}</span>
        </span>
        {sellMode === "numbers" && <TickBadge data-mode-tick="" />}
      </button>
      <button
        type="button"
        aria-pressed={sellMode === "items"}
        disabled={saving || loading || Boolean(error)}
        onClick={() => setSellMode("items")}
        className={`${MODE_TILE} ${sellMode === "items" ? MODE_CHOSEN : MODE_REST}`}
      >
        <List size={36} className="shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <strong className="block text-[22px] font-button">{t("setup.itemsMode")}</strong>
          <span className="text-[17px] text-slate-800">{t("setup.itemsModeHint")}</span>
        </span>
        {sellMode === "items" && <TickBadge data-mode-tick="" />}
      </button>
      <p className="text-[17px] text-slate-800">{t("setup.laterHint")}</p>
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {loading && <p role="status">{t("app.loadingScreen")}</p>}
      <PosPrimaryButton type="button" disabled={saving || loading || !sellMode || Boolean(error)} onClick={() => void continueSetup()} className="mt-auto h-[68px] rounded-[20px] text-2xl">
        {saving ? t("sell.saving") : t("setup.continue")}
      </PosPrimaryButton>
      {/* Wiring 21 (30 Nov 2026), B1 fresh phone (5 Dec 2026): an outlined button under Continue, so a
          salesperson an owner added finds Sign in at once, with one grey line under it. 21 shows only on
          first run with the local shop untouched; after a sign-in that shop is replaced by the server shop. */}
      <PosSecondaryButton type="button" data-setup-sign-in="" aria-describedby="setup-sign-in-helper" disabled={saving} onClick={() => onNavigate("SignIn")} className="w-full shrink-0">
        {/* A non-breaking space before the last word: "in" never wraps onto a line by itself. */}
        {t("setup.alreadyUseSignIn").replace(/ (?=\S+$)/, " ")}
      </PosSecondaryButton>
      <p id="setup-sign-in-helper" data-setup-sign-in-helper="" className="text-center text-[15px] font-body text-[#475569]">{t("setup.addedByOwnerHelper")}</p>
    </main>
  );
}

function CategoryTile({ category, checked, disabled, onToggle }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onToggle(category.id)}
      className={`flex min-h-[76px] items-center gap-2 rounded-2xl border-2 px-[13px] text-left text-base font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring ${checked ? "border-primary bg-light-strong" :`border-transparent ${SECONDARY_TINT}`}`}
    >
      <span data-tick-box="" className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 ${checked ? "border-primary bg-primary text-on-primary" : "border-slate-500"}`}>
        {checked && <Check size={19} aria-hidden="true" />}
      </span>
      {category.name}
    </button>
  );
}

function toggleId(ids, id) {
  return ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id];
}

export function WhatDoYouSell({ selected, onSelectedChange, onBack, onNavigate, onCompleteSetup }) {
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  const searchText = query.trim();
  const found = searchText ? searchStarterCategories(searchText) : [];

  async function skipSetup() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onCompleteSetup();
    } catch (saveError) {
      console.error("Could not finish POS setup.", saveError);
      setError(t("setup.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const toggleCategory = (id) => onSelectedChange(toggleId(selected, id));
  const tile = (category) => (
    <CategoryTile key={category.id} category={category} checked={selected.includes(category.id)} disabled={saving} onToggle={toggleCategory} />
  );

  function continueToItems() {
    if (isSomethingElseOnly(selected)) onNavigate("NewItem", { setupFlow: true });
    else onNavigate(shouldGroupStarterList(selected) ? "YourStarterListGrouped" : "YourStarterList", { setupFlow: true, starterCategories: [...selected] });
  }

  return (
    <PosPage className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="text-2xl font-title">{t("setup.itemsTitle")}</h1>
      </div>
      <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
        <Search size={24} aria-hidden="true" />
        <span className="sr-only">{t("setup.findBusiness")}</span>
        <SearchInput thing="business" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
      </label>
      <p className="text-base text-slate-700">{t("setup.itemsHint")}</p>
      {searchText ? (
        found.length
          ? <div className="grid grid-cols-2 gap-2">{found.map(tile)}</div>
          : <p className="rounded-xl border-2 border-edge-mid bg-white p-4 font-body">{t("setup.noCategoryMatch")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">{getPopularCategories().map(tile)}</div>
          <PosSecondaryButton type="button" disabled={saving} onClick={() => onNavigate("MoreCategories")}>{t("setup.moreCategoriesLink")}</PosSecondaryButton>
          {tile(STARTER_CATEGORIES.at(-1))}
        </>
      )}
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      <div className="mt-auto grid grid-cols-2 gap-2">
        {/* rules_global.button_system.leave: Skip for now is the grey leave look, in its place beside Continue. */}
        <LeaveButton disabled={saving} onClick={() => void skipSetup()}>{t("setup.skip")}</LeaveButton>
        <PosPrimaryButton type="button" disabled={saving || selected.length === 0} onClick={continueToItems}>
          {t("setup.continueItems")}
        </PosPrimaryButton>
      </div>
    </PosPage>
  );
}

export function MoreCategories({ selected, onSelectedChange, onBack, onDone }) {
  // rules_global.back_button.bottom_rule: on the phone Back is in the bottom row beside Done; wide as before.
  const { wide } = useLayoutContext();
  const doneButton = <PosPrimaryButton type="button" onClick={onDone} className={wide ? "mt-auto" : "h-14 min-h-0"}>{t("setup.done")}</PosPrimaryButton>;
  return (
    <PosPage className={`flex flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      {wide ? (
        <div className="flex items-center gap-3">
          <PosBackButton onClick={onBack} />
          <h1 className="text-2xl font-title">{t("setup.moreCategories")}</h1>
        </div>
      ) : <ScreenHeader title={t("setup.moreCategories")} />}
      <p className="text-base text-slate-700">{t("setup.tapAll")}</p>
      {getMoreCategoryGroups().map(({ group, categories }) => (
        <section key={group} aria-label={group} className="flex flex-col gap-2">
          <h2 className="text-sm font-name uppercase text-slate-700">{group}</h2>
          <div className="flex flex-wrap gap-2">
            {categories.map(({ id, name }) => {
              const checked = selected.includes(id);
              return (
                <button key={id} type="button" aria-pressed={checked} onClick={() => onSelectedChange(toggleId(selected, id))}
                  className={`min-h-12 rounded-full border-2 px-4 text-base font-button ${checked ? "border-primary bg-light-strong" : `border-transparent ${SECONDARY_TINT}`}`}>
            {checked && <TickBadge className="mr-1.5 inline-grid align-middle" />}{name}
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {wide ? doneButton : <PosBottomRow onBack={onBack}>{doneButton}</PosBottomRow>}
    </PosPage>
  );
}

// Wide D9 (wiring 20 "Wide keyboard"): 37 and 38 are drawn inside a WideDialog over D9; the same
// content without the page around it. The phone keeps PosPage.
function DialogBody({ children }) {
  return <div className="flex flex-col gap-3">{children}</div>;
}

// The dialogs over D9 keep a compact action. Standalone forms use the full column.
const ITEM_DIALOG_BUTTON = "max-w-[240px] self-center";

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
      const saleItems = currentItems.some((item) => item.productId === product.id)
        ? currentItems.map((item) => item.productId === product.id ? { ...item, quantityMilli: item.quantityMilli + QUANTITY_SCALE } : item)
        : [...currentItems, {
          productId: product.id, name: updatedProduct?.name ?? product.name, quantityMilli: QUANTITY_SCALE,
          unit: normalizeUnit(updatedProduct?.unit ?? product.unit), unitPricePesewas: pricePesewas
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
    <PosPrimaryButton type="button" disabled={saving || !product} onClick={() => void savePrice()} className={bottomRow ? "h-14 min-h-0" : `mt-auto ${dialog ? ITEM_DIALOG_BUTTON : ""}`}>{saving ? t("items.saving") : t("sellItems.savePrice")}</PosPrimaryButton>
  );

  return (
    <Page className={`flex flex-col gap-3 ${bottomRow ? BOTTOM_ROW_PAGE : ""}`}>
      {bottomRow ? <ScreenHeader title={title} /> : (
        <div className="flex items-center gap-3">
          <PosBackButton onClick={onBack} />
          <h1 className="text-2xl font-title">{title}</h1>
        </div>
      )}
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
  const unitPricePesewas = params.unitPricePesewas ??
    // Not priced yet (null, or 0 in older data) reads as 0 here, as before: Add to sale refuses it.
    (product ? itemPricePesewas(product) ?? 0 : null);
  const isEditingExisting = params.mode === "edit" || params.setQuantity === true;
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
  const overStock = isOverStock(stockProduct, sellingMilli);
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
          unitPricePesewas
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
  const title = <h1 className="text-2xl font-title">{t(quantityTitleKey(product), { name: product?.name ?? "" })}</h1>;
  const addButton = (
    <PosPrimaryButton type="button" disabled={!product} onClick={addToSale} className={bottomRow ? "h-14 min-h-0" : `mt-auto ${dialog ? ITEM_DIALOG_BUTTON : ""}`}>{t("setup.addQuantity", { quantity: `${quantityText(quantityMilli)}${typedUnit}` })}</PosPrimaryButton>
  );

  return (
    <Page className={`flex flex-col gap-3 ${bottomRow ? BOTTOM_ROW_PAGE : ""}`}>
      {bottomRow ? title : (
        <div className="flex items-center gap-3">
          <PosBackButton onClick={onBack} />
          {title}
        </div>
      )}
      {product && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-lg font-amount">{decimals
            ? t("sellItems.forOne", { amount: formatGhs(unitPricePesewas), unit: unitLabel(unit, true) })
            : t("sellItems.each", { amount: formatGhs(unitPricePesewas) })}</p>
          <StockChip product={stockProduct} />
        </div>
      )}
      <PosCard className="rounded-[20px] px-4 py-2.5 text-right">
        <p className="text-[17px] font-name text-slate-800">{t(decimals ? "setup.amountFor" : "setup.quantityFor", { name: product?.name ?? "" })}</p>
        <output aria-live="polite" className="block break-words text-5xl font-amount-big">{`${pad.text || "0"}${typedUnit}`}</output>
      </PosCard>
      {/* Never blocks: Add stays as it is whatever is left. */}
      {overStock && (
        <div role="status" data-over-stock-notice="" className={`${AMBER_NOTICE} px-4 py-3`}>
          <p className="text-[18px] font-name text-[#0F172A]">{onHandOf(stockProduct) > 0
            ? t("stock.overTitle", { quantity: formatQuantity(onHandOf(stockProduct), stockProduct.unit), name: product.name })
            : t("stock.overTitleNone", { name: product.name })}</p>
          <p className={`text-[17px] ${AMBER_NOTICE_TEXT}`}>{t("stock.overLine", { quantity: formatQuantity(sellingMilli, stockProduct.unit) })}</p>
        </div>
      )}
      <AmountKeypad decimalDisabled={!decimals} onKey={(key) => { pressCount(key); setError(""); }} />
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {bottomRow ? <PosBottomRow onBack={onBack}>{addButton}</PosBottomRow> : addButton}
    </Page>
  );
}
