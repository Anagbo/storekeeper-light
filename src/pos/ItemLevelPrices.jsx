import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { levelPriceRecord } from "../lib/itemPrice.js";
import { formatPesewasText } from "../lib/parsePesewas.js";
import { useCan } from "../sync/role.js";
import { amountTextPesewas } from "../utils/costNotBelowPrice.js";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import MoneyField from "./MoneyField.jsx";
import { useOtherSellerChosen } from "./otherSeller.js";
import { priceLevelName } from "./priceLevelName.js";
import { CardTitle } from "./ScreenHeader.jsx";

// Other prices on the item forms (40, 41): one money field for each price level in use besides the base level,
// whose price is the form's own Price field. Only for manage_price_levels, with nobody else chosen on 87, and
// only in a shop with two or more levels; otherwise there is no section and the save sends no level price.

// The levels and what each one holds for this item ("" for none, a price of 0 included), or null.
async function loadLevelFields(itemId) {
  const active = await levelsActive();
  if (!sellsAtLevels(active)) return null;
  const records = itemId ? await db.itemPrices.where("productId").equals(itemId).toArray() : [];
  const base = active.find((level) => level.isBase === true);
  return {
    baseName: base ? priceLevelName(base) : t("priceLevels.retail"),
    levels: active.filter((level) => level.isBase !== true).map((level) => {
      const price = levelPriceRecord(records, itemId, level.id)?.pricePesewas;
      return { id: level.id, name: priceLevelName(level), text: price > 0 ? formatPesewasText(price) : "" };
    })
  };
}

// The price a field's text stands for: null when empty or 0 (no price of its own). The money field itself
// holds nothing but an amount.
const fieldPesewas = (text) => amountTextPesewas(text) || null;

// The draft of the level fields.
export function useItemLevelPrices(itemId) {
  const manages = useCan("manage_price_levels");
  const alone = useOtherSellerChosen() === false;
  const allowed = manages && alone;
  const found = useLiveQuery(() => (allowed ? loadLevelFields(itemId) : null), [allowed, itemId]);
  const data = found?.levels ? found : null;
  // The saved values as first read (and as last saved): like the other fields, they are what typing is compared with.
  const [held, setHeld] = useState({});
  const [typed, setTyped] = useState({});
  useEffect(() => {
    if (data) setHeld((all) => ({ ...Object.fromEntries(data.levels.map((level) => [level.id, level.text])), ...all }));
  }, [data]);
  const levels = allowed && data ? data.levels : [];
  const saved = (level) => held[level.id] ?? level.text;
  const value = (level) => typed[level.id] ?? saved(level);
  const changed = levels.filter((level) => fieldPesewas(value(level)) !== fieldPesewas(saved(level)));
  return {
    levels,
    baseName: data?.baseName ?? "",
    value,
    type: (level, text) => setTyped((all) => ({ ...all, [level.id]: text })),
    dirty: changed.length > 0,
    // What the save sends: the changed fields only.
    changes: () => changed.map((level) => ({ priceLevelId: level.id, pricePesewas: fieldPesewas(value(level)) })),
    // After a save that stays on the form: what was saved is what is shown.
    saved() {
      setHeld(Object.fromEntries(levels.map((level) => {
        const price = fieldPesewas(value(level));
        return [level.id, price === null ? "" : formatPesewasText(price)];
      })));
      setTyped({});
    },
    reset: () => setTyped({})
  };
}

// Phone: the fields stacked. Wide: two columns, each label above its field. headingAs: h2 under a page title,
// h3 under the wide pane's title.
export default function OtherPrices({ prices, headingAs = "h2", onType }) {
  const { wide } = useLayoutContext();
  if (!prices.levels.length) return null;
  const headingId = `other-prices-${headingAs}`;
  return (
    <section data-other-prices="" aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div>
        <CardTitle as={headingAs} id={headingId}>{t("items.otherPrices")}</CardTitle>
        <p data-other-prices-helper="" className="text-helper font-body leading-snug text-[#475569]">{t("items.levelPriceHint", { base: prices.baseName })}</p>
      </div>
      <div data-other-prices-fields="" className={wide ? "grid grid-cols-2 items-end gap-3" : "flex flex-col gap-3"}>
        {prices.levels.map((level) => {
          const label = t("items.levelPrice", { level: level.name });
          return (
            <label key={level.id} data-level-price={level.id} className="block min-w-0">
              <span className="mb-1 block break-words text-lg font-name">{label}</span>
              <MoneyField label={label} value={prices.value(level)} onValue={(text) => { prices.type(level, text); onType(); }} boxClassName="h-14 rounded-2xl border border-slate-500 px-3" textClassName="text-lg font-input" />
            </label>
          );
        })}
      </div>
    </section>
  );
}
