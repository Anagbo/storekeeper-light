// One row of Today’s transactions (24). In a file of its own because Home’s Latest card draws it too, and 24 itself is
// loaded only when it is opened (lazyScreens.jsx).
import { formatTime } from "../lib/formatDate.js";
import { formatGhs } from "../lib/money.js";
import { describeTransactionRow } from "./transactionFeed.js";
import { Chip, hasSoldByTag, SoldByTag, WhatText } from "./TransactionTable.jsx";
import { HiddenAmount } from "./HiddenAmount.jsx";
import { SECONDARY_FILL } from "./softTile.js";

// Amount colours (wiring 24): money in green with +, spent amber-brown with −, credit-only dark red
// with no sign (nothing was received).
const AMOUNT_TONES = {
  in: { className: "text-status-money-in", sign: "+" },
  spent: { className: "text-[#0F172A]", sign: "−" },
  credit: { className: "text-[#0F172A]", sign: "" },
  neutral: { className: "text-slate-800", sign: "" },
  undone: { className: "", sign: "" }
};

// One row: title and amount on line 1, chips and time on line 2.
// TAPPABLE ROWS (layout_v2 point 11, V2-4; it replaces wiring 24 "Rows are not buttons" on the phone): a cash sale, a
// merchant-confirmed MoMo sale or a Cash + MoMo split (row.viewable) is ONE button, the whole row (56px or more), with
// the tappable look of a row (white, the 1px #94A3B8 line of the secondary look, no chevron), that opens 30 in
// view mode. Every other row (credit sales, part payments, payments, money spent, debts, corrections) looks as today
// and is not a button: no chevron, no hover, not focusable. On wide the same rows of the table open it (TransactionTable.jsx).
// An undone cash sale (rules_global.undo_cash_sale point 7) is the same button with every word muted (#475569), the
// Undone chip and its amount with no sign; it still opens Details.
// hidden (Home's Latest card, rules_global.home_layout point 5, with Hide amounts on): every amount of the row (the
// amount, an amount in the title or a chip) is the masked form, and no accessible name carries a number.
export function TransactionRow({ row, onOpen, hidden = false }) {
  const view = describeTransactionRow(row);
  const tone = AMOUNT_TONES[view.tone] ?? AMOUNT_TONES.neutral;
  const label = view.ariaLabel && !hidden ? `${view.ariaLabel}. ${formatTime(row.timestamp)}` : undefined;
  const masked = hidden ? <HiddenAmount /> : null;
  const lines = (
    <>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <b data-row-title="" className="min-w-0 text-lg font-name leading-tight [overflow-wrap:anywhere]">{hidden ? <WhatText text={view.title} masked={masked} /> : view.title}</b>
        <b data-row-amount="" className={`shrink-0 whitespace-nowrap text-[22px] font-amount leading-tight ${tone.className}`}>{hidden ? <>{tone.sign}{masked}</> : `${tone.sign}${formatGhs(view.amountPesewas)}`}</b>
      </div>
      <div className="flex min-w-0 items-end justify-between gap-2">
        <span className="flex min-w-0 flex-wrap gap-1.5">
          {view.chips.map((chip) => <Chip key={`${chip.kind}:${chip.label}`} chip={chip} masked={masked} />)}
          {hasSoldByTag(row) && <SoldByTag name={row.soldByName} />}
        </span>
        <time className="shrink-0 whitespace-nowrap text-[17px] font-body text-slate-800" dateTime={new Date(row.timestamp).toISOString()}>
          {formatTime(row.timestamp)}
        </time>
      </div>
    </>
  );
  if (row.viewable && onOpen) {
    return (
      <div role="listitem" data-row-tone={view.tone} className="min-w-0">
        <button
          type="button"
          data-row-open=""
          aria-label={label}
          onClick={() => onOpen(row.id)}
          className={`flex min-h-14 w-full min-w-0 rounded-[18px] ${SECONDARY_FILL} px-[15px] py-[11px] text-left ${row.undone ? "text-[#475569]" : "text-[#0F172A]"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}
        >
          {/* The two lines are in a box of their own, never laid out by the button: before Chrome 133 a button is
              align-items: flex-start by itself, and its lines shrink to their words. */}
          <div className="flex w-full min-w-0 flex-col gap-1.5">{lines}</div>
        </button>
      </div>
    );
  }
  return (
    <article role="listitem" aria-label={label} data-row-tone={view.tone} className="flex min-w-0 flex-col gap-1.5 rounded-[18px] border border-edge bg-white px-[15px] py-[11px]">
      {lines}
    </article>
  );
}
