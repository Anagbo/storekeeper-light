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
export function useLimit(count, { resetKey = "", start = LIST_STEP, hasMore = false, onLoadMore, rowSelector = "li" } = {}) {
  const [state, setState] = useState({ key: resetKey, shown: start });
  const shown = state.key === resetKey ? state.shown : LIST_STEP;
  useEffect(() => {
    if (state.key !== resetKey) setState({ key: resetKey, shown: LIST_STEP });
  }, [resetKey]);
  const listRef = useRef(null);
  // The last tap takes the button away, and the focus with it: it goes to the first of the rows just added.
  const focusFrom = useRef(null);
  useEffect(() => {
    if (focusFrom.current === null) return;
    listRef.current?.querySelectorAll?.(rowSelector)[focusFrom.current]?.focus?.({ preventScroll: true });
    focusFrom.current = null;
  }, [shown]);
  const visible = Math.min(shown, count);
  const showMore = () => {
    if (shown >= count) onLoadMore?.();
    else if (!hasMore && count <= shown + LIST_STEP) focusFrom.current = shown;
    setState({ key: resetKey, shown: visible + LIST_STEP });
  };
  const showLess = () => setState({ key: resetKey, shown: LIST_STEP });
  return { shown, listRef, showMore, showLess, more: count > shown || hasMore, less: visible > LIST_STEP };
}

// Under the list: Show more, and Show less beside it (under it when they do not fit). Phone: the width of the list
// column. Wide: 240px at most, left aligned. moreLabel and disabled: a page that is loading or failed to load.
export function MoreLess({ limit, describedBy, moreLabel, disabled, error }) {
  const { wide } = useLayoutContext();
  if (!limit.more && !limit.less) return null;
  const size = `h-14 min-h-14! flex-1 basis-36 ${wide ? "max-w-[240px]" : ""}`;
  return (
    <div data-list-buttons="" className="mt-3 flex w-full min-w-0 flex-wrap gap-2">
      {error && <p role="alert" className="basis-full text-[17px] font-name text-status-red-900">{error}</p>}
      {limit.more && <PosSecondaryButton type="button" data-show-more="" onClick={limit.showMore} disabled={disabled} aria-describedby={describedBy} className={size}>{moreLabel ?? t("whatSells.showMore")}</PosSecondaryButton>}
      {limit.less && <PosSecondaryButton type="button" data-show-less="" onClick={limit.showLess} aria-describedby={describedBy} className={size}>{t("sellItems.showLess")}</PosSecondaryButton>}
    </div>
  );
}

// The one shared part: children gets the rows that show (and how many may show) and draws them. The wrapper has no
// box of its own, so the list and its buttons sit in the parent's column as before.
export function LimitedList({ rows, children, describedBy, moreLabel, disabled, error, ...options }) {
  const limit = useLimit(rows.length, options);
  return (
    <div ref={limit.listRef} className="contents">
      {children(rows.slice(0, limit.shown), limit.shown)}
      <MoreLess limit={limit} describedBy={describedBy} moreLabel={moreLabel} disabled={disabled} error={error} />
    </div>
  );
}
