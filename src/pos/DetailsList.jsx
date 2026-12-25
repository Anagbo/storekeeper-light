import { useEffect, useState } from "react";
import { posText as t } from "./i18n.js";
import { MoreLess, useLimit } from "./LimitedList.jsx";
import { StripCard, StripTable } from "./Strips.jsx";
import { LoadLine } from "./WhatSellsMoney.jsx";

// Shared by the screens of More details (What sells, Stock, Customers and sellers): the one-time read, and the list
// card with Show more.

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

// A heading, what there is to say when there are no rows, and the rows as strips (Strips.jsx), five at first
// (rules_global.list_limit). columns, rows: see StripTable. last: a row that is not one of the paged ones; it ends the
// list once every row shows. mark: the screen's own part of the data-* names and ids (the same on its rows). figure,
// figureProps: see StripCard. note: a line under the heading that always shows. below: what follows the rows, or the
// line that there are none.
export function ListCard({ name, heading, loaded, empty, mark = "what-sells", failed = t("items.loadFailed"), note = null, above = null, columns, figure = null, figureProps, rows = [], last = null, below = null }) {
  const count = rows.length;
  const limit = useLimit(count, { rowSelector: `[data-${mark}-row]` });
  const { shown, listRef } = limit;
  const more = count > shown;
  return (
    <StripCard {...{ [`data-${mark}-list`]: name }} title={heading} titleProps={{ id: `${mark}-${name}` }} figure={figure} figureProps={figureProps}>
      {note}
      <LoadLine loaded={loaded} failed={failed} />
      {loaded && !loaded.failed && (empty
        ? <p data-empty-hint="" className="mt-2 text-[17px] font-body">{empty}</p>
        : <>
          {above}
          <StripTable columns={columns} tableRef={listRef} rows={[...rows.slice(0, shown), ...(!more && last ? [last] : [])]} />
          <MoreLess limit={limit} describedBy={`${mark}-${name}`} />
        </>)}
      {loaded && !loaded.failed && below}
    </StripCard>
  );
}
