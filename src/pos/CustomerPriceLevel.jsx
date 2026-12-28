import { useId, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { useOtherSellerChosen } from "./otherSeller.js";
import { ChoiceChip } from "./PosComponents.jsx";
import { priceLevelName } from "./priceLevelName.js";

// Price level on the customer forms (34 New person, Edit contact): one choice among the levels in use, the base
// level first. Only for manage_price_levels, with nobody else chosen on 87, and only in a shop with two or more
// levels; otherwise there is no field and the save leaves the person's level as it is.

// The choices and the level the person has now (the base level for a new person, and for an archived or unknown
// level), or null. A phone that has not pulled the base level yet has no id for it.
async function loadChoices(customerId) {
  const active = await levelsActive();
  if (!sellsAtLevels(active)) return null;
  const stored = customerId ? (await db.customers.get(customerId))?.priceLevelId : undefined;
  const levels = active.map((level) => ({ id: level.id, name: priceLevelName(level) }));
  if (!active.some((level) => level.isBase === true)) levels.unshift({ id: null, name: t("priceLevels.retail") });
  return { levels, current: effectiveLevelId(stored, await db.priceLevels.toArray()) };
}

// customerId: the saved person, or nothing for a new one. typed: a choice kept from before (34's draft).
// levels null: no field. value: the level chosen. changed: it, only when it differs from the person's now.
export function useCustomerPriceLevel(customerId, typed) {
  const manages = useCan("manage_price_levels");
  const alone = useOtherSellerChosen() === false;
  const allowed = manages && alone;
  const data = useLiveQuery(() => (allowed ? loadChoices(customerId) : null), [allowed, customerId]) ?? null;
  const [choice, setChoice] = useState(typed);
  if (!allowed || !data?.levels) return { levels: null, value: undefined, changed: undefined, choose: setChoice };
  const value = data.levels.some((level) => level.id === choice) ? choice : data.current;
  return { levels: data.levels, value, changed: value === data.current ? undefined : value, choose: setChoice };
}

// For the customers list: a person's level name, or "" at the base level (an archived or unknown level counts as
// the base). customers: the saved records.
export function useCustomerLevelName(customers) {
  const found = useLiveQuery(() => db.priceLevels.toArray(), []);
  // Only a list is read: until the levels are loaded there is no tag.
  const levels = Array.isArray(found) ? found : [];
  const stored = new Map(customers.map((customer) => [customer.id, customer.priceLevelId]));
  return (customerId) => {
    const id = effectiveLevelId(stored.get(customerId), levels);
    const level = levels.find((entry) => entry.id === id);
    return level && level.isBase !== true ? priceLevelName(level) : "";
  };
}

export default function CustomerPriceLevel({ field, onChoose }) {
  const labelId = useId();
  if (!field.levels) return null;
  return (
    <div data-customer-price-level="" className="flex min-w-0 flex-col gap-1">
      <span id={labelId} className="text-[17px] font-name">{t("customers.priceLevel")}</span>
      <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-2">
        {field.levels.map((level) => (
          <ChoiceChip key={level.id ?? "base"} data-price-level-choice={level.id ?? "base"} selected={field.value === level.id}
            onClick={() => { field.choose(level.id); onChoose?.(level.id); }} className="max-w-full break-words px-4 text-[17px]">{level.name}</ChoiceChip>
        ))}
      </div>
    </div>
  );
}
