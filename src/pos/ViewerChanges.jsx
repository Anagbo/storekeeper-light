import { Fragment, useRef } from "react";
import { formatTime, formatWeekdayDate } from "../lib/formatDate.js";
import { formatQuantity } from "../lib/quantity.js";
import { useCan } from "../sync/role.js";
import { Amount } from "./HiddenAmount.jsx";
import { MoreLess, useLimit } from "./LimitedList.jsx";
import { shopLabel } from "./MyMoneyShops.jsx";
import { PosCard, PosPage } from "./PosComponents.jsx";
import { POS_ROUTES } from "./routes.js";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { useUndoneAndChanged, useViewerChoice } from "./viewerChoice.jsx";
import { posText as t } from "./viewerTexts.js";

// Undone and changed (rules_global.view_only_owner point 7; pictures owner-2 and owner-6): what was undone, corrected or
// changed in his shops, newest first, with who and when. The rows: undoneAndChanged.js. Beside the sidebar a table, beside
// the rail and on the phone a list. Nothing on it can be tapped but the period, the shop and Show more.

const FIRST_ROWS = 8;
const MORE_ROWS = 20;

const RED = "bg-status-red-100 text-status-red-950";
const AMBER = "bg-status-amber-100 text-status-amber-950";
const GREEN = "bg-status-green-100 text-status-green-950";
const TONES = {
  saleUndone: RED, paymentUndone: RED, returnUndone: RED,deliveryRemoved: RED, itemDeleted: RED, customerDeleted: RED,
  stockCounted: GREEN, restored: GREEN
};

const Tag = ({ kind }) => <span data-change-tag={kind} className={`inline-block rounded-[10px] px-2 py-0.5 text-[17px] font-name leading-snug ${TONES[kind] ?? AMBER}`}>{t(`changes.${kind}`)}</span>;

// What it is about: the items of a sale, a customer, or an item with its price level.
function whatOf({ lines, name, level }) {
  if (!lines) return level ? `${name} · ${level}` : name;
  return lines.length ? lines.map((line) => `${formatQuantity(line.quantityMilli, line.unit)} × ${line.name}`).join(", ") : t("transactions.row.sale");
}

// The reasons Count stock offers; another one has no word.
const REASONS = new Set(["damaged", "lost", "expired", "own_use", "other"]);

// The line under it. table: who sold it and when has its room only there.
// A return: the receipt and the customer of its sale.
function noteOf({ reason, soldBy, soldAt, receiptNo, customer }, table) {
  if (REASONS.has(reason)) return t(`stock.reason.${reason}`);
  if (receiptNo || customer) return [receiptNo && `${t("receipt.number")} ${receiptNo}`, customer].filter(Boolean).join(" · ");
  return table && soldBy ? `${t("transactions.row.soldBy", { name: soldBy })}, ${formatTime(soldAt)}` : "";
}

const placeOf = ({ allShops, shop }) => (allShops ? t("money.allShops") : shopLabel(shop));

// Before → after; a value there was not is left out, its arrow stays. Too long for one line it breaks after the arrow.
// A return has its own two amounts there: what came back, and what of it was paid back (the rest came off a debt).
function BeforeAfter({ row, hidden }) {
  if (Number.isSafeInteger(row.returned)) {
    const amounts = [["returned", "money.returned", row.returned], ...(row.refunds ? [["refunds", "expense.category.refunds", row.refunds]] : [])];
    return (
      <span data-change-values="" className="flex min-w-0 flex-col text-[17px] tabular-nums">
        {amounts.map(([mark, word, pesewas]) => (
          <span key={mark} data-change-money={mark} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            <span className="font-body text-[#475569]">{t(word)}</span>
            <strong className="whitespace-nowrap font-amount text-[#0F172A]"><Amount pesewas={pesewas} hidden={hidden} /></strong>
          </span>
        ))}
      </span>
    );
  }
  if (!row.as || (row.before === null && row.after === null)) return null;
  const value = (amount) => (row.as === "money" ? <Amount pesewas={amount} hidden={hidden} /> : formatQuantity(amount, row.unit));
  return (
    <span data-change-values="" className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[17px] tabular-nums">
      <span className="whitespace-nowrap font-body text-[#475569]">{row.before !== null && <>{value(row.before)} </>}<span className="text-[#0F172A]">→</span></span>
      {row.after !== null && <strong className="whitespace-nowrap font-amount text-[#0F172A]">{value(row.after)}</strong>}
    </span>
  );
}

const dayOf = ({ at }) => formatWeekdayDate(at);
// The heading of a day stands before its first row, when the period is longer than a day.
const startsDay = (rows, index, days) => days && (index === 0 || dayOf(rows[index - 1]) !== dayOf(rows[index]));
const NOTE = "block text-helper font-body text-[#475569] [overflow-wrap:anywhere]";
const DAY = "bg-light-tile text-[17px] font-name text-[#475569]";

function ChangeList({ rows, days, hidden }) {
  return (
    <ul data-changes="list" className="min-w-0 overflow-hidden rounded-[20px] border border-edge bg-white text-[#0F172A]">
      {rows.map((row, index) => {
        const note = noteOf(row, false);
        return (
          <Fragment key={row.key}>
            {startsDay(rows, index, days) && <li data-change-day="" className={`px-4 py-2 ${DAY} ${index ? "border-t border-edge" : ""}`}>{dayOf(row)}</li>}
            <li data-change-row={row.kind} tabIndex={-1} className={`flex min-w-0 flex-col gap-1 px-4 py-3 outline-none ${index || days ? "border-t border-edge" : ""}`}>
              <span className="flex min-w-0 items-start justify-between gap-3">
                <span className="min-w-0"><Tag kind={row.kind} /></span>
                <span data-change-time="" className="shrink-0 text-[17px] font-body tabular-nums">{formatTime(row.at)}</span>
              </span>
              <span data-change-what="" className="text-[17px] font-name leading-snug [overflow-wrap:anywhere]">{whatOf(row)}</span>
              {note && <span className={NOTE}>{note}</span>}
              <BeforeAfter row={row} hidden={hidden} />
              <span data-change-where="" className={NOTE}>{[placeOf(row), row.who].filter(Boolean).join(" · ")}</span>
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}

// Of the columns after the tag, which has the rest.
const WIDTHS = ["24%", "24%", "16%", "9%", "7%"];

function ChangeTable({ rows, days, hidden }) {
  const heads = [t("changes.what"), t("changes.beforeAfter"), t("staff.shop"), t("changes.who"), t("changes.time")];
  const cell = "py-3 pl-4 align-middle text-[17px] font-body";
  return (
    <div className="min-w-0 overflow-hidden rounded-[20px] border border-edge bg-white text-[#0F172A]">
      <table data-changes="table" className="w-full border-collapse text-left">
        <thead className="bg-light-tile">
          <tr className="text-[17px] text-[#475569]">
            <td style={{ width: "20%" }} />
            {heads.map((head, index) => <th key={head} scope="col" style={{ width: WIDTHS[index] }} className={`whitespace-nowrap py-2.5 pl-4 font-name ${index === heads.length - 1 ? "pr-5 text-right" : ""}`}>{head}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const note = noteOf(row, true);
            return (
              <Fragment key={row.key}>
                {startsDay(rows, index, days) && <tr data-change-day="" className="border-t border-edge"><th scope="colgroup" colSpan={heads.length + 1} className={`px-5 py-2 ${DAY}`}>{dayOf(row)}</th></tr>}
                <tr data-change-row={row.kind} tabIndex={-1} className="border-t border-edge outline-none">
                  <td className="py-3 pl-5 align-middle"><Tag kind={row.kind} /></td>
                  <th scope="row" className={`${cell} font-name!`}>
                    <span data-change-what="" className="block leading-snug [overflow-wrap:anywhere]">{whatOf(row)}</span>
                    {note && <span data-change-note="" className={NOTE}>{note}</span>}
                  </th>
                  <td className={cell}><BeforeAfter row={row} hidden={hidden} /></td>
                  <td className={`${cell} [overflow-wrap:anywhere]`}>{placeOf(row)}</td>
                  <td className={`${cell} [overflow-wrap:anywhere]`}>{row.who}</td>
                  <td data-change-time="" className={`${cell} whitespace-nowrap pr-5 text-right tabular-nums`}>{formatTime(row.at)}</td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ViewerChanges({ layout, onTopName, onBack }) {
  const { wide } = layout;
  const choice = useViewerChoice({ route: POS_ROUTES.UndoneAndChanged, titleId: "viewer-changes-title", wide, onTopName });
  const rows = useUndoneAndChanged(choice, useCan("view_changes"));
  const { kind, view, shops, hidden, controls } = choice;
  const limit = useLimit(rows?.length ?? 0, { first: FIRST_ROWS, step: MORE_ROWS, resetKey: `${kind}|${view}`, rowSelector: "[data-change-row]" });
  const top = useRef(null);
  // The list begins again where it can be seen.
  const showLess = () => {
    limit.showLess();
    top.current?.focus?.({ preventScroll: true });
    top.current?.scrollIntoView?.({ block: "start" });
  };
  const List = layout.mode === "sidebar" ? ChangeTable : ChangeList;
  // Nothing found is only said when every shop shown is on this phone.
  const loading = !rows || (!rows.length && shops?.some(({ whole }) => !whole));
  return (
    <PosPage wide={wide} rail={layout.mode === "rail"} className={`flex flex-col ${wide ? "gap-4" : "gap-2.5"}`}>
      <ScreenHeader title={t("viewerHome.changes")} titleProps={{ id: "viewer-changes-title" }} wide={wide} onBack={onBack} />
      {controls}
      {loading ? <PosCard><p role="status" className="text-[17px] font-body">{t("viewerHome.loading")}</p></PosCard>
        : !rows.length ? <PosCard><p data-changes="none" className="text-[17px] font-body">{t("changes.none")}</p></PosCard>
          : (
            <section ref={top} tabIndex={-1} aria-labelledby="viewer-changes-title" className="min-w-0 scroll-mt-3 outline-none">
              <List rows={rows.slice(0, limit.shown)} days={kind !== "day"} hidden={hidden} />
              <MoreLess limit={{ ...limit, showLess }} buttonsRef={limit.listRef} />
            </section>
          )}
    </PosPage>
  );
}
