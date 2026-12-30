import { useEffect } from "react";
import { Store } from "lucide-react";
import { Dropdown } from "./Dropdown.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { freshnessOf, freshTime, NOT_IN_TOTAL } from "./combinedMoney.js";

// rules_global.combined_money (33): the shop dropdown (money_controls) and the row per shop, for an
// owner with 2 or more shops only. Words: part 9, the owner's.

// A shop's name as the shop switcher shows it (no name yet: My shop; a parked one: Shop on this phone).
export function shopLabel(name, parked = false) {
  return name || t(parked ? "shops.shopOnThisPhone" : "app.defaultShopName");
}

// rules_global.money_controls: the SHOP row, one 52px button (shop icon, the current name, a chevron) and the
// list it opens over the page: All shops first, then each shop by name. The shop already shown is not chosen again.
// options: [{ value, label }] in order; value: the current one.
export function ShopDropdown({ options, value, onChoose, labelledBy, className = "" }) {
  const shown = (options.find((option) => option.value === value) ?? options[0]).value;
  return <Dropdown name="shop" icon={Store} options={options} value={shown} onChoose={(picked) => { if (picked !== shown) onChoose(picked); }} labelledBy={labelledBy} className={className} />;
}

// The name at the top left while a screen shows more than the open shop (All shops): only for the owner who may only
// look (rules_global.view_only_owner). null: the open shop's name, as for everybody else. onTopName: PosApp.jsx.
export function useSetTopName(name, onTopName) {
  useEffect(() => {
    onTopName?.(name);
    return () => onTopName?.(null);
  }, [name, onTopName]);
}

const REASON_WORDS = {
  [NOT_IN_TOTAL.notOnPhone]: "money.notOnThisPhone",
  [NOT_IN_TOTAL.parked]: "money.onlyOnThisPhone",
  [NOT_IN_TOTAL.currency]: "money.differentCurrency",
  [NOT_IN_TOTAL.failed]: "money.couldNotUpdate"
};

// Why a shop is not in the total, in words (also in the exported file).
export const reasonLine = (reason) => t(REASON_WORDS[reason]);

// The small line of a row: why it has no amount, else how fresh its figures are (part 5).
export function rowLine(row, refresh, now = new Date()) {
  if (row.reason) return reasonLine(row.reason);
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
    <LimitedList rows={rows} rowSelector="[data-shop-row]">{(shownRows) => (
    <ul data-shop-rows="" className={`flex min-w-0 flex-col gap-2 ${className}`}>
      {shownRows.map((row) => {
        const tappable = row.reason !== NOT_IN_TOTAL.notOnPhone;
        const name = shopLabel(row.name, row.reason === NOT_IN_TOTAL.parked);
        // The lines are in a box of their own, never laid out by the button (older browsers, TransactionRow.jsx).
        const body = (
          <span className="flex w-full min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-[17px] font-name text-[#0F172A]">{name}</span>
              {row.moneyLeft !== null && (
                <span data-row-amount="" className={`shrink-0 whitespace-nowrap font-amount text-[#0F172A] ${wide ? "text-[22px]" : "text-[17px]"}`}>
                  <Amount hidden={hidden} pesewas={row.moneyLeft} />
                </span>
              )}
            </span>
            <span data-row-line="" className="block text-helper leading-snug text-[#475569]">{rowLine(row, refresh[row.id], now)}</span>
          </span>
        );
        // Soft look run 3 (rules_global.visual_system point 4): a shop row is the 1px #E2E8F0 hairline; 1px more
        // padding keeps the inside where it was.
        const frame = "flex min-h-12 w-full min-w-0 items-center rounded-[16px] border border-edge bg-white px-[15px] py-[9px] text-left";
        return (
          <li key={row.id} data-shop-row={row.id} data-reason={row.reason ?? ""} className="min-w-0">
            {tappable ? (
              <button type="button" onClick={() => onChoose(row)} className={`${frame} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>{body}</button>
            ) : (
              <div className={frame}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
    )}</LimitedList>
  );
}
