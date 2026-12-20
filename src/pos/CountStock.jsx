import { useState } from "react";
import { recordStockCounts } from "../db/stock.js";
import { cleanQuantityText, formatQuantity, parseQuantityMilli } from "../lib/quantity.js";
import { onHandOf } from "../lib/stockLevel.js";
import { DEFAULT_UNIT, unitAllowsFraction, unitLabel } from "../lib/units.js";
import { FieldHint } from "./AuthForm.jsx";
import { useBackBlock } from "./browserBack.js";
import { QuantityInput } from "./fields.jsx";
import { useFormErrors } from "./formErrors.js";
import { posText as t } from "./i18n.js";
import { useLeaveGuard } from "./leaveGuard.js";
import { ChoiceChip, PosBackButton, PosPage, PosPrimaryButton } from "./PosComponents.jsx";
import { ItemSearch, useSellableProducts } from "./SellItemsParts.jsx";

// Wiring 81 Count stock: one number field per counted item. A different number shows as an amber chip;
// a lower one needs a reason. Empty means not counted now. A reason is STOCK_ADJUST_REASONS's own value.
const REASONS = ["damaged", "lost", "expired", "own_use", "other"];

// The word in the number box. "Other" has no word of its own.
function countUnit(unit) {
  return (unit ?? DEFAULT_UNIT) === DEFAULT_UNIT ? t("stock.pieces") : unitLabel(unit, false);
}

// One item's entry: { text, reason }. difference is null while empty, not valid or the same.
function readEntry(product, entry) {
  const countedMilli = parseQuantityMilli(entry?.text, product.unit);
  const invalid = Number.isNaN(countedMilli);
  const difference = countedMilli === null || invalid ? 0 : countedMilli - onHandOf(product);
  return { countedMilli, invalid, difference, needsReason: difference < 0 && !entry.reason };
}

// errorShown: the form's error box is showing the bad-number problem.
function CountRow({ product, entry, busy, onChange, errorShown }) {
  const { difference, invalid } = readEntry(product, entry);
  const lower = difference < 0;
  return (
    <div data-count-row={product.name} className="flex flex-col gap-2 rounded-2xl border border-[#E2E8F0] bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className="min-w-0 flex-1 basis-28">
          <strong className="block break-words text-lg font-name leading-tight">{product.name}</strong>
          <span className="block text-[15px] font-body text-[#475569]">{t("stock.weHave", { quantity: formatQuantity(onHandOf(product), product.unit) })}</span>
        </span>
        {difference !== 0 && (
          <span data-difference="" className="shrink-0 whitespace-nowrap rounded-[10px] bg-status-amber-soft px-2 py-0.5 text-[15px] font-button tabular-nums text-status-brown ring-2 ring-inset ring-status-amber">
            {t(lower ? "stock.less" : "stock.more", { quantity: formatQuantity(Math.abs(difference), product.unit) })}
          </span>
        )}
        <label className="flex h-14 w-36 shrink-0 items-center gap-2 rounded-2xl border border-slate-500 px-3">
          <QuantityInput
            placeholderException="stockCount"
            aria-label={t("stock.counted", { name: product.name })}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid && errorShown ? "count-stock-error" : undefined}
            inputMode={unitAllowsFraction(product.unit) ? "decimal" : "numeric"}
            disabled={busy}
            value={entry?.text ?? ""}
            onChange={(event) => onChange({ text: cleanQuantityText(event.target.value, product.unit) })}
            className="h-full min-w-0 flex-1 bg-transparent text-right text-lg font-input tabular-nums outline-none"
          />
          <span data-count-unit="" className="shrink-0 text-[17px] font-body text-[#475569]">{countUnit(product.unit)}</span>
        </label>
      </div>
      {lower && (
        <div role="group" aria-label={t("stock.why", { name: product.name })} className="flex flex-wrap gap-2">
          {REASONS.map((reason) => (
            <ChoiceChip key={reason} data-reason={reason} selected={entry.reason === reason} disabled={busy} onClick={() => onChange({ reason })} className="px-3 text-[17px]">{t(`stock.reason.${reason}`)}</ChoiceChip>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CountStock({ onBack, onSaved }) {
  const result = useSellableProducts();
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useBackBlock(saving);

  const counted = (result?.products ?? []).filter((product) => product.trackStock === true);
  const normalizedQuery = query.trim().toLowerCase();
  const shown = counted.filter((product) => product.name.toLowerCase().includes(normalizedQuery));
  const read = counted.map((product) => ({ product, entry: entries[product.id], ...readEntry(product, entries[product.id]) }));
  const changes = read.filter(({ difference }) => difference !== 0);
  // The typed numbers are lost on leaving, so leaving asks first.
  const leaveGuard = useLeaveGuard(changes.length > 0, t("stock.leaveCount"));
  const missing = changes.find(({ needsReason }) => needsReason);
  const formErrors = useFormErrors([
    ["number", read.some(({ invalid }) => invalid) ? t("stock.invalidQuantity") : ""],
    ["reason", missing ? t("stock.reasonNeeded", { name: missing.product.name }) : ""]
  ]);

  function change(productId, patch) {
    setEntries((current) => ({ ...current, [productId]: { ...current[productId], ...patch } }));
    setError("");
  }

  // With nothing to save, Save cannot be pressed to show a form error, so the reason is said here: a bad
  // number first, else every typed number is what the app already has.
  const typed = read.filter(({ countedMilli }) => countedMilli !== null);
  const offReason = saving || changes.length || formErrors.message || !typed.length
    ? ""
    : t(typed.some(({ invalid }) => invalid) ? "stock.invalidQuantity" : "stock.countMatches");

  async function save() {
    if (saving || !changes.length || !formErrors.check()) return;
    setSaving(true);
    setError("");
    try {
      await recordStockCounts({
        counts: changes.map(({ product, entry, countedMilli, difference }) => ({
          productId: product.id,
          countedQuantityMilli: countedMilli,
          reason: difference < 0 ? entry.reason : null
        }))
      });
      leaveGuard.release();
      onSaved();
    } catch (saveError) {
      console.error("Could not save the stock count.", saveError);
      setError(saveError instanceof TypeError ? saveError.message : t("stock.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PosPage className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <PosBackButton onClick={onBack} disabled={saving} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("stock.count")}</h1>
      </div>
      <p id="count-stock-why" className="text-[17px] font-body text-[#475569]">{t("stock.countHint")}</p>
      {result === undefined ? (
        <p role="status">{t("items.loading")}</p>
      ) : result.error ? (
        <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{result.error}</p>
      ) : counted.length === 0 ? (
        <p data-nothing-counted="" className="text-[17px] font-body">{t("stock.nothingCounted")}</p>
      ) : (
        <>
          <ItemSearch query={query} onChange={setQuery} />
          <div className="flex flex-col gap-2">
            {shown.map((product) => <CountRow key={product.id} product={product} entry={entries[product.id]} busy={saving} errorShown={formErrors.field === "number"} onChange={(patch) => change(product.id, patch)} />)}
            {!shown.length && <p className="rounded-xl border-2 border-slate-300 bg-white p-4 font-body">{t("items.noMatches")}</p>}
          </div>
        </>
      )}
      {(formErrors.message || error) && <p id={formErrors.message ? "count-stock-error" : undefined} role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{formErrors.message || error}</p>}
      {offReason && <FieldHint id="count-stock-off-why">{offReason}</FieldHint>}
      <PosPrimaryButton type="button" disabled={saving || !changes.length} aria-describedby={!saving && !changes.length ? (offReason ? "count-stock-off-why" : "count-stock-why") : undefined} onClick={() => void save()} className="mt-auto">
        {saving ? t("items.saving") : changes.length === 0 ? t("stock.saveCount") : t(changes.length === 1 ? "stock.saveCountOne" : "stock.saveCountMany", { count: changes.length })}
      </PosPrimaryButton>
    </PosPage>
  );
}
