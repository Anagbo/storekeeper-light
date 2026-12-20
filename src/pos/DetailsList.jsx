import { useEffect, useRef, useState } from "react";
import { posText as t } from "./i18n.js";
import { PosCard, PosSecondaryButton } from "./PosComponents.jsx";
import { LoadLine } from "./WhatSellsMoney.jsx";

// Shared by the screens of More details (What sells, Customers and sellers): the one-time read, the list card
// with Show more, and its row.

const HELPER = "text-[15px] font-body leading-snug text-[#475569]";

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

// How many rows a list shows at first, and how many more each tap adds. Display only: the figures need every
// sale, so the whole list is worked out at once.
const PAGE_ROWS = 10;

// The paging of a list of `count` rows: how many to show, whether Show more is wanted and what it does.
// listRef goes on the element that holds the rows, rowSelector finds one in it. start: how many to show at first.
export function usePaged(count, rowSelector, start = PAGE_ROWS) {
  const [shown, setShown] = useState(start);
  const more = count > shown;
  const listRef = useRef(null);
  // The last tap takes the button away, and the focus with it: it goes to the first of the rows just added.
  const focusFrom = useRef(null);
  useEffect(() => {
    if (focusFrom.current === null) return;
    listRef.current?.querySelectorAll?.(rowSelector)[focusFrom.current]?.focus?.({ preventScroll: true });
    focusFrom.current = null;
  }, [shown]);
  const showMore = () => {
    if (count <= shown + PAGE_ROWS) focusFrom.current = shown;
    setShown(shown + PAGE_ROWS);
  };
  return { shown, more, listRef, showMore };
}

export function ShowMore({ onClick, describedBy }) {
  return <PosSecondaryButton type="button" data-show-more="" onClick={onClick} aria-describedby={describedBy} className="mx-auto mt-3 w-full max-w-[240px]">{t("whatSells.showMore")}</PosSecondaryButton>;
}

// A heading, what there is to say when there are no rows, and the rows, a page at a time. last: a row that is
// not one of the paged ones; it ends the list once every row shows. mark: the screen's own part of the data-*
// names and ids (the same on its rows). note: a line under the heading that always shows. below: what follows the
// rows, or the line that there are none. groups: in place of rows, [{ id, head, rows }]: every head always shows,
// and the rows are paged over all the groups together.
export function ListCard({ name, heading, loaded, empty, mark = "what-sells", failed = t("items.loadFailed"), note = null, above = null, groups = null, rows = [], last = null, below = null }) {
  const count = groups ? groups.reduce((sum, group) => sum + group.rows.length, 0) : rows.length;
  const { shown, more, listRef, showMore } = usePaged(count, "li");
  // What is left of the page for a group, after the groups before it.
  const pageOf = (index) => groups[index].rows.slice(0, Math.max(0, groups.slice(0, index).reduce((left, group) => left - group.rows.length, shown)));
  return (
    <PosCard readOnly {...{ [`data-${mark}-list`]: name }}>
      <h2 id={`${mark}-${name}`} className="text-[20px] font-title leading-snug text-[#0F172A]">{heading}</h2>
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
                  {pageOf(index).length > 0 && <ol className="flex min-w-0 flex-col divide-y divide-[#E2E8F0]">{pageOf(index)}</ol>}
                </div>
              ))}
            </div>
            : <ol ref={listRef} className="mt-1 flex min-w-0 flex-col divide-y divide-[#E2E8F0]">{rows.slice(0, shown)}{!more && last}</ol>}
          {more && <ShowMore onClick={showMore} describedBy={`${mark}-${name}`} />}
        </>)}
      {loaded && !loaded.failed && below}
    </PosCard>
  );
}

// One row: a name, then its facts as [label, value]; a fact may be only one of the two. Phone: the facts under
// the name. Wide: one line. plain: the row that is no item, one line everywhere.
export function FactRow({ id, name, mark = "what-sells", plain = false, facts, wide: wideLayout }) {
  const wide = wideLayout || plain;
  return (
    <li {...{ [`data-${mark}-row`]: id }} tabIndex={-1} className={`flex min-h-12 min-w-0 py-2 text-[17px] leading-snug text-[#0F172A] ${wide ? "items-center gap-6" : "flex-col justify-center gap-1"}`}>
      <span data-row-name="" className={`min-w-0 [overflow-wrap:anywhere] ${wide ? "flex-1" : ""} ${plain ? "font-body" : "font-name"}`}>{name}</span>{" "}
      <span className={`flex min-w-0 flex-wrap items-baseline gap-y-1 ${wide ? "shrink-0 justify-end gap-x-6" : "justify-between gap-x-3"}`}>
        {facts.map(([label, value], index) => (
          <span key={index} data-row-fact="" className={`whitespace-nowrap font-body ${index === facts.length - 1 ? "ml-auto" : ""}`}>
            {label}{label && value ? " " : ""}{value && <span className="font-amount tabular-nums">{value}</span>}{" "}
          </span>
        ))}
      </span>
    </li>
  );
}
