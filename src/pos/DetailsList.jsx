import { useEffect, useState } from "react";
import { posText as t } from "./i18n.js";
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
// rows, or the line that there are none. groups: in place of rows, [{ id, head, rows }]: every head always shows,
// and the rows are paged over all the groups together.
export function ListCard({ name, heading, loaded, empty, mark = "what-sells", failed = t("items.loadFailed"), note = null, above = null, groups = null, rows = [], last = null, below = null }) {
  const count = groups ? groups.reduce((sum, group) => sum + group.rows.length, 0) : rows.length;
  const limit = useLimit(count);
  const { shown, listRef } = limit;
  const more = count > shown;
  // What is left of the page for a group, after the groups before it.
  const pageOf = (index) => groups[index].rows.slice(0, Math.max(0, groups.slice(0, index).reduce((left, group) => left - group.rows.length, shown)));
  return (
    <PosCard readOnly {...{ [`data-${mark}-list`]: name }}>
      <CardTitle as="h2" id={`${mark}-${name}`}>{heading}</CardTitle>
      {note}
      <LoadLine loaded={loaded} failed={failed} />
      {loaded && !loaded.failed && (empty
        ? <p data-empty-hint="" className="mt-2 text-[17px] font-body">{empty}</p>
        : <>
          {above}
          {groups
            ? <div ref={listRef} className="min-w-0">
              {groups.map((group, index) => (
                <div key={group.id} {...{ [`data-${mark}-group`]: group.id }} className="mt-3 min-w-0">
                  {group.head}
                  {pageOf(index).length > 0 && <ol className="row-stripes flex min-w-0 flex-col divide-y divide-edge">{pageOf(index)}</ol>}
                </div>
              ))}
            </div>
            : <ol ref={listRef} className="row-stripes mt-1 flex min-w-0 flex-col divide-y divide-edge">{rows.slice(0, shown)}{!more && last}</ol>}
          <MoreLess limit={limit} describedBy={`${mark}-${name}`} />
        </>)}
      {loaded && !loaded.failed && below}
    </PosCard>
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
