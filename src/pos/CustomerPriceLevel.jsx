import { useId, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { customerLevelChanges, customerLevels, startAmong } from "../lib/customerLevels.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { useOtherSellerChosen } from "./otherSeller.js";
import { ChoiceChip } from "./PosComponents.jsx";
import { priceLevelChoices, priceLevelName } from "./priceLevelName.js";

// The level part of the one customer form (34 New person, Edit contact, Customers): a tick for every level in use
// besides the base and, with two or more ticked, where sales start. Only for manage_price_levels, with nobody else
// chosen on 87, and only in a shop with two or more levels; otherwise there is no part and a save leaves the
// person's levels as they are.

// The levels and the saved person, or null. A phone that has not pulled the base level yet has no id for it.
async function loadLevelPart(customerId) {
  const active = await levelsActive();
  if (!sellsAtLevels(active)) return null;
  const [base, ...others] = priceLevelChoices(active);
  return { base, others, records: await db.priceLevels.toArray(), customer: customerId ? await db.customers.get(customerId) : undefined };
}

// What the form shows before anything is tapped.
function savedChoice({ customer, records, base }) {
  if (!customer) return { ticked: [], start: base.id };
  const held = customerLevels(customer, records);
  return { ticked: held.allowed.slice(1), start: held.start };
}

// customerId: the saved person, or nothing for a new one. typed: a choice kept from before (34's draft).
// levels null: no part. changes: the two fields a save writes ({} when nothing is to be written).
export function useCustomerPriceLevel(customerId, typed) {
  const manages = useCan("manage_price_levels");
  const alone = useOtherSellerChosen() === false;
  const allowed = manages && alone;
  const data = useLiveQuery(() => (allowed ? loadLevelPart(customerId) : null), [allowed, customerId]) ?? null;
  const [choice, setChoice] = useState(typed);
  if (!allowed || !data?.others) return { levels: null, changes: {} };

  const current = choice ?? savedChoice(data);
  const inOrder = (ids) => data.others.map((level) => level.id).filter((id) => ids.includes(id));
  const ticked = inOrder(current.ticked);
  const start = startAmong(ticked, current.start, data.base.id);
  // Each answers with the choice it made, so 34 can keep it in its draft.
  const choose = (next) => {
    setChoice(next);
    return next;
  };
  return {
    levels: data.others,
    base: data.base,
    ticked,
    start,
    toggle(levelId) {
      const next = inOrder(ticked.includes(levelId) ? ticked.filter((id) => id !== levelId) : [...ticked, levelId]);
      return choose({ ticked: next, start: startAmong(next, start, data.base.id) });
    },
    startAt: (levelId) => choose({ ticked, start: levelId }),
    changes: customerLevelChanges(data.customer, data.records, { ticked, start }) ?? {}
  };
}

// For the Owed list (32): the price level tag of a person's card (an archived or unknown level counts as not
// theirs). customers: the saved records.
export function useCustomerLevelTag(customers) {
  const found = useLiveQuery(() => db.priceLevels.toArray(), []);
  // Only a list is read: until the levels are loaded there is no tag.
  const levels = Array.isArray(found) ? found : [];
  const stored = new Map(customers.map((customer) => [customer.id, customer]));
  // null: only the base level. name: where sales to them start (the base: their first other level). more: how many
  // other levels besides it. names: every one of them, for the accessible name.
  return (customerId) => {
    const { allowed, start } = customerLevels(stored.get(customerId), levels);
    const others = allowed.slice(1);
    if (!others.length) return null;
    const nameOf = (id) => priceLevelName(levels.find((entry) => entry.id === id));
    return { name: nameOf(others.includes(start) ? start : others[0]), more: others.length - 1, names: others.map(nameOf) };
  };
}

const CHIP = "max-w-full break-words px-4 text-[17px]";

export default function CustomerPriceLevel({ field, onChoose }) {
  const labelId = useId();
  const startId = useId();
  if (!field.levels) return null;
  return (
    <div data-customer-price-level="" className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-col">
        <span id={labelId} className="text-[17px] font-name">{t("priceLevels.title")}</span>
        <span className="block break-words text-helper font-body text-[#475569]">{t("customers.everyoneAt", { base: field.base.name })}</span>
      </div>
      <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-2">
        {field.levels.map((level) => (
          <ChoiceChip key={level.id} data-price-level-choice={level.id} selected={field.ticked.includes(level.id)}
            onClick={() => onChoose?.(field.toggle(level.id))} className={CHIP}>{level.name}</ChoiceChip>
        ))}
      </div>
      {field.ticked.length > 1 && (
        <>
          <span id={startId} className="text-[17px] font-name">{t("customers.salesStartAt")}</span>
          <div role="group" aria-labelledby={startId} className="flex min-w-0 flex-wrap gap-2">
            {field.levels.filter((level) => field.ticked.includes(level.id)).map((level) => (
              <ChoiceChip key={level.id} data-price-level-start={level.id} selected={field.start === level.id}
                onClick={() => onChoose?.(field.startAt(level.id))} className={CHIP}>{level.name}</ChoiceChip>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
