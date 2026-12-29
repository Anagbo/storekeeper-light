import { useState } from "react";
import { cleanQuantityText, parseQuantityMilli, quantityText } from "../lib/quantity.js";
import { DEFAULT_UNIT, unitAllowsFraction } from "../lib/units.js";
import { QuantityInput } from "./fields.jsx";
import { fieldErrorProps } from "./formErrors.js";
import { posText as t } from "./i18n.js";
import { ChoiceChip } from "./PosComponents.jsx";
import SwitchRow from "./SwitchRow.jsx";

// The stock part of Edit item (40) and New item (41): the switch, how many, the unit and the warning
// level. The values are part of the item's draft (texts, as typed).
export function itemStockValues(item) {
  return {
    counting: item?.trackStock === true,
    unit: item?.unit ?? DEFAULT_UNIT,
    count: item?.trackStock === true ? quantityText(item.onHandMilli ?? 0) : "",
    lowAt: quantityText(item?.lowStockAtMilli)
  };
}

export function sameStockValues(left, right) {
  return Object.keys(left).every((key) => left[key] === right[key]);
}

function quantityProblem(text, unit) {
  if (!Number.isNaN(parseQuantityMilli(text, unit))) return "";
  return t(unitAllowsFraction(unit) ? "stock.invalidQuantity" : "stock.wholeOnly");
}

// For useFormErrors: nothing is checked while counting is off.
export function itemStockProblems(values) {
  return [
    ["count", values.counting ? quantityProblem(values.count, values.unit) : ""],
    ["lowAt", values.counting ? quantityProblem(values.lowAt, values.unit) : ""]
  ];
}

// What the save gets (products.js normalizeStockInput); undefined when counting was off and stays off.
// The number is sent only when it is new or changed, so saving a price never writes a count.
export function itemStockInput(values, baseline) {
  if (!values.counting) return baseline.counting ? { trackStock: false } : undefined;
  const changed = !baseline.counting || values.count !== baseline.count;
  return {
    trackStock: true,
    unit: values.unit,
    lowStockAtMilli: parseQuantityMilli(values.lowAt, values.unit),
    countedQuantityMilli: changed ? parseQuantityMilli(values.count, values.unit) : null
  };
}

const UNIT_CHIPS = ["piece", "kg", "litre", "pack", "bag"];
const MORE_UNIT_CHIPS = ["dozen", "bottle", "other"];
const BOX = "flex h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3";
const INPUT = "h-full min-w-0 flex-1 bg-transparent text-lg font-input outline-none";

// errorField and errorId: the form's shown problem (useFormErrors) and the id of its error box.
export default function ItemStockFields({ values, onChange, pane = false, errorField, errorId }) {
  const [moreOpen, setMoreOpen] = useState(() => MORE_UNIT_CHIPS.includes(values.unit));
  const set = (patch) => onChange({ ...values, ...patch });
  const inputMode = unitAllowsFraction(values.unit) ? "decimal" : "numeric";
  const units = moreOpen ? [...UNIT_CHIPS, ...MORE_UNIT_CHIPS] : UNIT_CHIPS;
  return (
    <>
      <div className={`rounded-[20px] bg-light-tile${pane ? " px-4" : ""}`}>
        <SwitchRow id={`item-counting${pane ? "-pane" : ""}`} wide={pane} label={t("stock.countSwitch")} helper={t("stock.countSwitchHelp")} checked={values.counting} onChange={(event) => set({ counting: event.target.checked })} />
      </div>
      {values.counting && (
        <>
          <label className="block">
            <span className="mb-1 block text-lg font-name">{t("stock.haveNow")}</span>
            <span className={BOX}>
              <QuantityInput placeholderException="countNow" inputMode={inputMode} data-stock-count=""value={values.count} onChange={(event) => set({ count: cleanQuantityText(event.target.value, values.unit) })} {...fieldErrorProps(errorField === "count", errorId)} className={INPUT} />
              <span className="shrink-0 text-[17px] font-body text-[#475569]">{t(`stock.unit.${values.unit}`).toLowerCase()}</span>
            </span>
          </label>
          <div role="group" aria-label={t("stock.unit")} className="flex flex-wrap gap-2">
            {units.map((unit) => (
              <ChoiceChip key={unit} data-unit={unit} selected={values.unit === unit} onClick={() => set({ unit })} className="px-3 text-[17px]">{t(`stock.unit.${unit}`)}</ChoiceChip>
            ))}
            {!moreOpen && <ChoiceChip aria-pressed={undefined} aria-expanded={false} onClick={() => setMoreOpen(true)} className="px-3 text-[17px]">{t("stock.moreUnits")}</ChoiceChip>}
          </div>
          <label className="block">
            <span className="mb-1 block text-lg font-name">{t("stock.lowAt")} <span className="text-[17px] font-body text-[#475569]">{t("items.optional")}</span></span>
            <span className={BOX}>
              <QuantityInput placeholderException="lowStockWarning" inputMode={inputMode} data-stock-low="" value={values.lowAt} onChange={(event) => set({ lowAt: cleanQuantityText(event.target.value, values.unit) })} {...fieldErrorProps(errorField === "lowAt", errorId)} className={INPUT} />
              <span className="shrink-0 text-[17px] font-body text-[#475569]">{t(`stock.unit.${values.unit}`).toLowerCase()}</span>
            </span>
          </label>
        </>
      )}
    </>
  );
}
