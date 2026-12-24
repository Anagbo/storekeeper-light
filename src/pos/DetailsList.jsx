import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { MoreLess, useLimit } from "./LimitedList.jsx";
import { PosCard } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { LoadLine } from "./WhatSellsMoney.jsx";

// Shared by the screens of More details (What sells, Customers and sellers): the one-time read, the list card
// with Show more, and its row.

// What `read` gives, read once for each key while the screen is open: null while it is read, then { value }
// or { failed: true }.
export function useRead(ready, key, read) {
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    read().then((value) => ({ key, value }), (error) => {
      console.error("Could not load a part of More details.", error);
      return { key, failed: true };
    }).then((next) => { if (live) setLoaded(next); });
    return () => { live = false; };
  }, [ready, key]);
  return loaded?.key === key ? loaded : null;
}

// A heading, what there is to say when there are no rows, and the rows, five at first (rules_global.list_limit). last: a row that is
// not one of the paged ones; it ends the list once every row shows. mark: the screen's own part of the data-*
// names and ids (the same on its rows). note: a line under the heading that always shows. below: what follows the
// rows, or the line that there are none. heads: the words of the column headings; the rows are then ColumnRow,
// else FactRow. lead and longest: see ColumnTable.
export function ListCard({ name, heading, loaded, empty, mark = "what-sells", failed = t("items.loadFailed"), note = null, above = null, heads = null, lead, longest, rows = [], last = null, below = null }) {
  const count = rows.length;
  const limit = useLimit(count, { rowSelector: `[data-${mark}-row]` });
  const { shown, listRef } = limit;
  const more = count > shown;
  return (
    <PosCard readOnly {...{ [`data-${mark}-list`]: name }}>
      <CardTitle as="h2" id={`${mark}-${name}`}>{heading}</CardTitle>
      {note}
      <LoadLine loaded={loaded} failed={failed} />
      {loaded && !loaded.failed && (empty
        ? <p data-empty-hint="" className="mt-2 text-[17px] font-body">{empty}</p>
        : <>
          {above}
          {heads
            ? <ColumnTable heads={heads} lead={lead} longest={longest} tableRef={listRef}>
              {rows.slice(0, shown)}{!more && last}
            </ColumnTable>
            : <ol ref={listRef} className="row-stripes mt-1 flex min-w-0 flex-col divide-y divide-edge">{rows.slice(0, shown)}{!more && last}</ol>}
          <MoreLess limit={limit} describedBy={`${mark}-${name}`} />
        </>)}
      {loaded && !loaded.failed && below}
    </PosCard>
  );
}

// rules_global.column_headings: a list whose rows would repeat the same words has them once, at the top. A real table,
// so a screen reader hears the heading with each value. The name column gives way (a long name wraps); the headings and
// the other columns never wrap and end at the right. The table goes 8px past the words, as far as a stripe does.
// longest: the biggest amount in the list. From ₵100,000.00 a phone of 340px has no room for a date beside it, so
// there the columns stand closer and the table uses the padding of the card. lead: a column of words stands before the
// names. arrow: a column with no heading at the right, for the arrow of rows that open something.
const LONG_AMOUNT = 10_000_000;
const CELL = "py-2 leading-snug first:pl-2 last:pr-2 not-first:pl-[var(--column-gap)]";
export function ColumnTable({ heads, longest = 0, lead = false, arrow = false, tableRef, children }) {
  const { wide } = useLayoutContext();
  const gap = heads.length > 3 ? "[--column-gap:16px] [--lead-width:90px]" : "[--column-gap:24px]";
  const size = !wide && longest >= LONG_AMOUNT ? "-mx-4 w-[calc(100%+32px)] [--column-gap:6px]" : `-mx-2 w-[calc(100%+16px)] ${wide ? gap : "[--column-gap:12px]"}`;
  return (
    <table ref={tableRef} data-columns="" className={`${size} mt-2 border-separate border-spacing-0 text-[17px]`}>
      <thead>
        <tr data-column-heads="">
          {heads.map((head, index) => <th key={head} scope="col" className={`${CELL} whitespace-nowrap border-y border-edge font-button text-[#475569] ${index > (lead ? 1 : 0) ? "text-right" : "text-left"}`}>{head}</th>)}
          {arrow && <td className="border-y border-edge" />}
        </tr>
      </thead>
      <tbody className="row-stripes [--stripe-reach:0px] [&>tr+tr>*]:border-t [&>tr+tr>*]:border-edge">{children}</tbody>
    </table>
  );
}

// values: one for each heading after the name, in the same order; null where the row has none. lead: the words before
// the name. below: lines under the name. plain: the row that is no item. reason: words in place of the values after the
// first. open: the props of the button that opens the row; it lies over the whole row, and the arrow is at the right.
export function ColumnRow({ name, values, lead = null, below = null, plain = false, reason = null, open = null, ...rest }) {
  const shown = reason ? values.slice(0, 1) : values;
  const words = <span data-row-name="">{name}</span>;
  return (
    <tr {...rest} tabIndex={open ? undefined : -1} className="relative h-12 text-[#0F172A]">
      {lead && <td data-row-lead="" className={`${CELL} min-w-[var(--lead-width,0px)] font-body`}>{lead}</td>}
      <th scope="row" className={`${CELL} w-full text-left [overflow-wrap:anywhere] ${plain ? "font-body" : "font-name"}`}>
        {open ? <button type="button" {...open} className="-my-2 min-h-12 w-full py-2 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-ring">{words}</button> : words}
        {below}
      </th>
      {shown.map((value, index) => <td key={index} data-row-fact="" className={`${CELL} whitespace-nowrap text-right font-amount tabular-nums`}>{value}</td>)}
      {reason && <td data-row-reason="" colSpan={values.length - 1} className={`${CELL} font-body text-[#475569]`}>{reason}</td>}
      {open && <td className={`${CELL} text-[#475569]`}><ChevronRight size={22} aria-hidden="true" /></td>}
    </tr>
  );
}

// One row: a name, then its facts as [label, value]; a fact may be only one of the two. Phone: the facts under
// the name. Wide: one line, and in a card of half the page the facts go under a name that leaves them no room.
// plain: the row that is no item, one line everywhere. beside: a row of one amount (Money on your shelf): the amount
// always at the right of the name, at every width; a long name wraps beside it.
export function FactRow({ id, name, mark = "what-sells", plain = false, beside = false, facts, wide }) {
  const inline = beside || (plain && !wide);
  const row = inline ? `items-center ${plain ? "gap-6" : "gap-3"}` : wide ? "flex-wrap items-center gap-x-6 gap-y-1" : "flex-col justify-center gap-1";
  const side = inline ? "shrink-0 justify-end gap-x-6" : wide ? "ml-auto max-w-full justify-end gap-x-6" : "justify-between gap-x-3";
  return (
    <li {...{ [`data-${mark}-row`]: id }} tabIndex={-1} className={`flex min-h-12 min-w-0 py-2 text-[17px] leading-snug text-[#0F172A] ${row}`}>
      <span data-row-name="" className={`min-w-0 [overflow-wrap:anywhere] ${inline ? "flex-1" : ""} ${plain ? "font-body" : "font-name"}`}>{name}</span>{" "}
      <span className={`flex min-w-0 flex-wrap items-baseline gap-y-1 ${side}`}>
        {facts.map(([label, value], index) => (
          <span key={index} data-row-fact="" className={`whitespace-nowrap font-body ${index === facts.length - 1 ? "ml-auto" : ""}`}>
            {label}{label && value ? " " : ""}{value && <span className="font-amount tabular-nums">{value}</span>}{" "}
          </span>
        ))}
      </span>
    </li>
  );
}
