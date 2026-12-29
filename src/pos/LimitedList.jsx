import { useEffect, useRef, useState } from "react";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { PosSecondaryButton } from "./PosComponents.jsx";

// rules_global.list_limit (21 Dec 2026): a browse or report list shows 5 rows, Show more adds 5, Show less goes back
// to 5. Display only: totals and counts are worked out from every row by the screen, never from what shows.

export const LIST_STEP = 5;

// The visible count of a list of `count` rows. resetKey: the filter, search text, period or person; a change starts
// again at 5. start: how many showed when a row was opened, for Back. hasMore and onLoadMore: a list that loads in
// pages; the next page is asked only when every loaded row shows. rowSelector finds a row inside listRef.
// first: how many show before Show more, for a list with a height of its own (wide Items); 5 everywhere else. The
// state is null until a tap, so the list follows `first` when the window changes. step: how many each Show more adds,
// for the one list that is read through to its end (the check list of Upload items); 5 everywhere else.
export function useLimit(count, { resetKey = "", start = null, first = LIST_STEP, step = LIST_STEP, hasMore = false, onLoadMore, rowSelector = "li" } = {}) {
  const [state, setState] = useState({ key: resetKey, shown: start });
  const shown = (state.key === resetKey ? state.shown : null) ?? first;
  useEffect(() => {
    if (state.key !== resetKey) setState({ key: resetKey, shown: null });
  }, [resetKey]);
  const listRef = useRef(null);
  // The last tap takes the button away, and the focus with it: it goes to the first of the rows just added. listRef
  // is on the element that holds the rows, or on the buttons under them (the rows are then the ones before it).
  const focusFrom = useRef(null);
  useEffect(() => {
    const from = focusFrom.current;
    const node = listRef.current;
    focusFrom.current = null;
    if (from === null || !node?.querySelectorAll) return;
    if (node.getAttribute?.("data-list-buttons") === null) {
      node.querySelectorAll(rowSelector)[from]?.focus?.({ preventScroll: true });
      return;
    }
    const before = [...node.parentElement.querySelectorAll(rowSelector)].filter((row) => !node.contains(row) && row.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    before[before.length - (count - from)]?.focus?.({ preventScroll: true });
  }, [shown]);
  const visible = Math.min(shown, count);
  const showMore = () => {
    if (shown >= count) onLoadMore?.();
    else if (!hasMore && count <= shown + step) focusFrom.current = shown;
    setState({ key: resetKey, shown: visible + step });
  };
  const showLess = () => setState({ key: resetKey, shown: null });
  return { shown, listRef, showMore, showLess, more: count > shown || hasMore, less: visible > first };
}

// The place and the size of every Show more, Show less and Show all (sweep_30b point 43): at the left of the list; phone:
// the width of the list column; wide: 240px at most.
export const listButtonSize = (wide) => `h-14 min-h-14! flex-1 basis-36 ${wide ? "max-w-[240px]" : ""}`;
export function ListButtons({ buttonsRef, className = "", children }) {
  return <div ref={buttonsRef} data-list-buttons="" className={`flex w-full min-w-0 flex-wrap gap-2 ${className}`}>{children}</div>;
}

// Under the list: Show more, and Show less beside it (under it when they do not fit).
// moreLabel and disabled: a page that is loading or failed to load.
export function MoreLess({ limit, describedBy, moreLabel, disabled, error, buttonsRef }) {
  const { wide } = useLayoutContext();
  if (!limit.more && !limit.less) return null;
  const size = listButtonSize(wide);
  return (
    <ListButtons buttonsRef={buttonsRef} className="mt-3">
      {error && <p role="alert" className="basis-full text-[17px] font-name text-status-red-900">{error}</p>}
      {limit.more && <PosSecondaryButton type="button" data-show-more="" onClick={limit.showMore} disabled={disabled} aria-describedby={describedBy} className={size}>{moreLabel ?? t("whatSells.showMore")}</PosSecondaryButton>}
      {limit.less && <PosSecondaryButton type="button" data-show-less="" onClick={limit.showLess} aria-describedby={describedBy} className={size}>{t("sellItems.showLess")}</PosSecondaryButton>}
    </ListButtons>
  );
}

// The one shared part: children gets the rows that show (and how many may show) and draws them, and the buttons
// follow in the parent's column. It adds no element of its own. A <ul> or <ol> goes inside it, never around it.
export function LimitedList({ rows, children, describedBy, moreLabel, disabled, error, ...options }) {
  const limit = useLimit(rows.length, options);
  return (
    <>
      {children(rows.slice(0, limit.shown), limit.shown)}
      <MoreLess limit={limit} buttonsRef={limit.listRef} describedBy={describedBy} moreLabel={moreLabel} disabled={disabled} error={error} />
    </>
  );
}
