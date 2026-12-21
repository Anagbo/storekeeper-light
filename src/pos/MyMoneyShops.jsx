import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Store } from "lucide-react";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { freshnessOf, freshTime, NOT_IN_TOTAL } from "./combinedMoney.js";
import { SECONDARY_TINT } from "./softTile.js";

// rules_global.combined_money (33): the shop dropdown (money_controls) and the row per shop, for an
// owner with 2 or more shops only. Words: part 9, the owner's.

// A shop's name as the shop switcher shows it (no name yet: My shop; a parked one: Shop on this phone).
export function shopLabel(name, parked = false) {
  return name || t(parked ? "shops.shopOnThisPhone" : "app.defaultShopName");
}

const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";
const MOVES = { ArrowDown: (at, count) => (at + 1) % count, ArrowUp: (at, count) => (at - 1 + count) % count, Home: () => 0, End: (at, count) => count - 1 };

// rules_global.money_controls: the SHOP row, one 52px button (shop icon, the current name, a chevron) and the
// list it opens: All shops first, then each shop by name, the current one with a check and a light fill.
// options: [{ value, label }] in order; value: the current one.
export function ShopDropdown({ options, value, onChoose, labelledBy, className = "" }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const current = options.find((option) => option.value === value) ?? options[0];
  const close = () => {
    buttonRef.current?.focus?.();
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return undefined;
    listRef.current?.querySelector?.('[aria-selected="true"]')?.focus();
    if (typeof document === "undefined") return undefined;
    const outside = (event) => { if (!wrapRef.current?.contains?.(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function handleKeyDown(event) {
    if (!open) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      setOpen(true);
      return;
    }
    // Tab moves on from the button, as if the list had never been open.
    if (event.key === "Tab") return close();
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (!MOVES[event.key]) return undefined;
    event.preventDefault();
    const items = [...(listRef.current?.querySelectorAll?.('[role="option"]') ?? [])];
    if (items.length) items[MOVES[event.key](items.indexOf(document.activeElement), items.length)].focus();
    return undefined;
  }

  return (
    <div ref={wrapRef} data-shop-selector="" onKeyDown={handleKeyDown} className={`relative min-w-0 ${className}`}>
      <button ref={buttonRef} type="button" data-shop-dropdown="" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((now) => !now)} className={`flex h-[52px] w-full min-w-0 items-center gap-2 rounded-[14px] border-2 border-transparent px-3 text-left text-[17px] font-button ${SECONDARY_TINT} ${FOCUS_RING}`}>
        <Store size={22} aria-hidden="true" className="shrink-0" />
        <span data-shop-current="" className="min-w-0 flex-1 truncate">{current.label}</span>
        <ChevronDown size={22} aria-hidden="true" className="shrink-0" />
      </button>
      {open && (
        <div ref={listRef} role="listbox" aria-labelledby={labelledBy} className="absolute left-0 right-0 top-full z-40 mt-1 flex max-h-[60vh] flex-col gap-1 overflow-y-auto rounded-[14px] border-2 border-edge-strong bg-white p-1 shadow-lg">
          {options.map((option) => {
            const selected = option.value === current.value;
            return (
              <button key={option.value} type="button" role="option" aria-selected={selected} tabIndex={-1} data-shop-option={option.value}
                onClick={() => { close(); if (!selected) onChoose(option.value); }}
                className={`flex min-h-[52px] w-full min-w-0 shrink-0 items-center gap-2 rounded-[10px] px-2 py-1 text-left text-[17px] font-name leading-tight ${FOCUS_RING} ${selected ? "bg-light text-on-light-alt" : "text-[#0F172A]"}`}>
                <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{option.label}</span>
                {selected && <Check size={20} aria-hidden="true" className="shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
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
      <LimitedList rows={rows} rowSelector="[data-shop-row]">{(shownRows) => (
      shownRows.map((row) => {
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
        const frame = "flex min-h-12 w-full min-w-0 flex-col justify-center gap-0.5 rounded-[16px] border border-edge bg-white px-[15px] py-[9px] text-left";
        return (
          <li key={row.id} data-shop-row={row.id} data-reason={row.reason ?? ""} className="min-w-0">
            {tappable ? (
              <button type="button" onClick={() => onChoose(row)} className={`${frame} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>{body}</button>
            ) : (
              <div className={frame}>{body}</div>
            )}
          </li>
        );
      })
      )}</LimitedList>
    </ul>
  );
}
