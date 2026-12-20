import { Check } from "lucide-react";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { freshnessOf, freshTime, NOT_IN_TOTAL } from "./combinedMoney.js";
import { SECONDARY_TINT } from "./softTile.js";

// rules_global.combined_money (33): the All shops | this shop selector and the row per shop, for an
// owner with 2 or more shops only. Words: part 9, the owner's.

// A shop's name as the shop switcher shows it (no name yet: My shop; a parked one: Shop on this phone).
export function shopLabel(name, parked = false) {
  return name || t(parked ? "shops.shopOnThisPhone" : "app.defaultShopName");
}

// Part 1: two segments, All shops then the open shop's name; selected = 2px dark-green border, mint
// #D1FAE5 and a tick (the Items | Amount switch). Each segment is 48px or taller.
export function ShopSelector({ view, openName, onChoose, labelledBy, className = "" }) {
  const segments = [["all", t("money.allShops")], ["shop", openName]];
  return (
    <div data-shop-selector="" role="radiogroup" aria-labelledby={labelledBy} className={`grid w-full min-w-0 grid-cols-2 gap-1 ${className}`}>
      {segments.map(([value, label]) => {
        const selected = view === value;
        return (
          <button key={value} type="button" role="radio" aria-checked={selected} data-segment={value} data-selected={selected ? "true" : "false"}
            onClick={() => { if (!selected) onChoose(value); }}
            className={`flex min-h-12 min-w-0 items-center justify-center gap-1 rounded-xl border-2 px-2 text-[17px] font-button leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 ${selected ? "border-primary-alt bg-light text-on-light-alt" : `border-transparent ${SECONDARY_TINT}`}`}>
            {selected && <Check size={18} aria-hidden="true" className="shrink-0" />}
            <span className="min-w-0 truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

const REASON_WORDS = {
  [NOT_IN_TOTAL.notOnPhone]: "money.notOnThisPhone",
  [NOT_IN_TOTAL.parked]: "money.onlyOnThisPhone",
  [NOT_IN_TOTAL.currency]: "money.differentCurrency",
  [NOT_IN_TOTAL.failed]: "money.couldNotUpdate"
};

// The small line of a row: why it has no amount, else how fresh its figures are (part 5).
export function rowLine(row, refresh, now = new Date()) {
  if (row.reason) return t(REASON_WORDS[row.reason]);
  const fresh = freshnessOf(row.sync, refresh);
  if (fresh.key === "updating") return t("money.updating");
  if (fresh.key === "failed") return t("money.couldNotUpdate");
  if (fresh.key === "never") return t("money.notUpdatedYet");
  return t(fresh.key === "partly" ? "money.partlyUpdatedAt" : "money.updatedAt", { time: freshTime(fresh.at, now) });
}

// Part 3: one full-width row per shop under the hero: the name and its Money left on one line, the small
// line under it. A row the phone has data of is a 48px or taller button that selects that shop; a shop
// not on this phone has nothing to open and is not a button.
export function ShopRows({ rows, refresh = {}, hidden, wide = false, now, onChoose, className = "" }) {
  return (
    <ul data-shop-rows="" className={`flex min-w-0 flex-col gap-2 ${className}`}>
      {rows.map((row) => {
        const tappable = row.reason !== NOT_IN_TOTAL.notOnPhone;
        const name = shopLabel(row.name, row.reason === NOT_IN_TOTAL.parked);
        const body = (
          <>
            <span className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-[17px] font-name text-[#0F172A]">{name}</span>
              {row.moneyLeft !== null && (
                <span data-row-amount="" className={`shrink-0 whitespace-nowrap font-amount text-[#0F172A] ${wide ? "text-[22px]" : "text-[17px]"}`}>
                  <Amount hidden={hidden} pesewas={row.moneyLeft} />
                </span>
              )}
            </span>
            <span data-row-line="" className="block text-[15px] leading-snug text-[#475569]">{rowLine(row, refresh[row.id], now)}</span>
          </>
        );
        // Soft look run 3 (rules_global.visual_system point 4): a shop row is the 1px #E2E8F0 hairline; 1px more
        // padding keeps the inside where it was.
        const frame = "flex min-h-12 w-full min-w-0 flex-col justify-center gap-0.5 rounded-[16px] border border-[#E2E8F0] bg-white px-[15px] py-[9px] text-left";
        return (
          <li key={row.id} data-shop-row={row.id} data-reason={row.reason ?? ""} className="min-w-0">
            {tappable ? (
              <button type="button" onClick={() => onChoose(row)} className={`${frame} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800`}>{body}</button>
            ) : (
              <div className={frame}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
