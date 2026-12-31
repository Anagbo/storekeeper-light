import { Fragment } from "react";
import { UserRound } from "lucide-react";
import { displayName } from "../lib/displayName.js";
import { CURRENCY_SCREEN_SYMBOLS, CURRENCY_SYMBOLS } from "../lib/countries.js";
import { formatGhs } from "../lib/money.js";
import { formatTime } from "../lib/formatDate.js";
import { posText as t } from "./startTexts.js";
import { PHONE_LAYOUT } from "./layout.js";
import { describeHomeTableRow, describeTransactionRow } from "./transactionFeed.js";

// The one transactions table of wiring 24 wide (D4) and 22 wide Home (D1): Time, What, Money in, Spent,
// On credit. The full page passes totals (a Total today row); Home passes compact (title only in What, a
// grey line for a Balance corrected and a Stock on credit row) and no totals.

// Person chip (rules_global.soft_tiles, 24 Nov 2026): every person chip, owing or not, is the soft grey
// chip (#F1F5F9, no border, dark text, the small person icon) at every width. Payment chips are unchanged.
const CHIP_STYLES = {
  payment: "py-0.5 bg-[#CBD5E1] text-[#0F172A]",
  person: "py-0.5 bg-light-tile text-[#0F172A]",
  category: "py-0.5 bg-status-category text-[#0F172A]",
  reason: "py-0.5 bg-[#CBD5E1] text-[#0F172A]",
  undone: "py-0.5 bg-[#E2E8F0] text-[#0F172A]",
  credit: "py-0.5 bg-light-tile text-[#0F172A]"
};
const chipStyle = (chip) => CHIP_STYLES[chip.kind] ?? CHIP_STYLES.payment;

// masked (Home with Hide amounts on, rules_global.hide_amounts): every amount in the label is drawn as masked.
// tight: 20px lines, for a chip that may wrap to three lines in a table row; one line of it is as tall as the others.
export function Chip({ chip, nowrap = false, wordWrap = false, tight = false, masked = null }) {
  return (
    <span data-chip={chip.kind} data-owes={chip.kind === "person" ? String(Boolean(chip.owes)) : undefined} className={`inline-flex max-w-full items-center gap-1 rounded-[10px] px-2 text-[17px] font-button ${nowrap ? "whitespace-nowrap" : wordWrap ? "min-w-0 whitespace-normal [overflow-wrap:break-word]" : "[overflow-wrap:anywhere]"} ${tight ? "min-h-[27px] leading-5" : ""} ${chipStyle(chip)}`}>
      {chip.kind === "person" && <UserRound size={16} aria-hidden="true" className="shrink-0" />}
      {masked ? <span className="min-w-0"><WhatText text={chip.label} masked={masked} /></span> : chip.label}
    </span>
  );
}

// 24: the small "Sold by {name}" tag, outlined so it is not read as a payment or a person who owes.
// No name (SELLER TAG ON EVERY PHONE, the owner's phone): "Sold by a salesperson", never an id.
export function SoldByTag({ name }) {
  return (
    <span data-sold-by="" className="inline-flex max-w-full items-center rounded-[10px] border border-edge-strong bg-white px-2 text-[17px] font-body text-[#0F172A] [overflow-wrap:anywhere]">
      {name ? t("transactions.row.soldBy", { name }) : t("transactions.row.soldBySalesperson")}
    </span>
  );
}

// A row that carries a seller tag (a known name, or the owner's "a salesperson").
export const hasSoldByTag = (row) => Boolean(row.soldByName || row.soldByUnknown);

// The What text wraps between words (never cut with an ellipsis); an amount inside it ("Sale of
// ₵12,348.00") is one unbreakable piece, so money is never split or cut (audit FAIL 2, 21 Nov 2026).
// The symbols come from countries.js (screen and shared forms, longest first), never typed here.
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MONEY_SYMBOLS = [...new Set([...Object.values(CURRENCY_SYMBOLS), ...Object.values(CURRENCY_SCREEN_SYMBOLS)])].sort((a, b) => b.length - a.length);
const AMOUNT_IN_TEXT = new RegExp(`((?:${MONEY_SYMBOLS.map(escapeRegExp).join("|")})[\\d,]+\\.\\d{2})`);
export function WhatText({ text, masked = null }) {
  return String(text).split(AMOUNT_IN_TEXT).map((part, index) => (
    index % 2 === 1 ? <span key={index} data-what-amount="" className="whitespace-nowrap">{masked ?? part}</span> : part
  ));
}


// An empty cell shows a dash (as on 24 wide, D4).
export const DASH = <span className="font-body text-slate-500">—</span>;

// 24's amount colours and signs (TodaysTransactions AMOUNT_TONES): money in green with +, spent
// amber-brown with −, credit dark red with no sign, a correction plain dark with no sign.
const CELL_TONES = {
  in: { className: "text-status-money-in", sign: "+" },
  spent: { className: "text-[#0F172A]", sign: "−" },
  credit: { className: "text-[#0F172A]", sign: "" },
  neutral: { className: "text-slate-800", sign: "" }
};

export function AmountCell({ name, pesewas, tone, amount, rail = false }) {
  const look = CELL_TONES[tone] ?? CELL_TONES.neutral;
  return (
    <td data-cell={name} data-tone={pesewas > 0 ? tone : undefined} className={`whitespace-nowrap p-2 text-right font-amount ${rail ? "w-px min-w-[72px]" : ""} ${look.className}`}>
      {pesewas > 0 ? <>{look.sign}{amount(pesewas)}</> : DASH}
    </td>
  );
}


// What each wide row shows: Home's cut of the row (Money in, On credit, Spent, same tones) plus the
// Details (payment chips, the spent category, the correction's reason, and for stock bought from a supplier
// the pink "You owe {Supplier} GH₵x" chip) and the Person. Decided 22 Nov 2026: stock bought on credit shows
// its amount only in that chip, so its Spent and On credit cells are dashes (nothing was paid out, nothing was
// given on credit) and every Total today cell equals the sum of the amounts shown above it.
export function describeWideRow(row) {
  const cut = describeHomeTableRow(row);
  const view = describeTransactionRow(row);
  const stockOnCredit = row.kind === "credit";
  const supplierOwed = (row.kind === "credit" || row.kind === "spent") && row.owedPesewas > 0;
  const correction = row.kind === "adjustment";
  const details = view.chips.filter((chip) => chip.kind === "payment" || chip.kind === "category" || chip.kind === "reason" || chip.kind === "undone" || (supplierOwed && chip.kind === "person" && chip.owes));
  // A balance correction moves no money and gives no credit: the amount it lowered the debt by is a plain grey
  // chip next to the reason chip, and its three amount cells are dashes (22 Nov 2026).
  if (correction) details.push({ kind: "reason", label: t("transactions.row.loweredByChip", { amount: formatGhs(view.amountPesewas) }) });
  // An undone sale brought nothing in: its amount is a grey chip beside Undone, and its amount cells are dashes.
  if (row.undone) details.push({ kind: "undone", label: formatGhs(view.amountPesewas) });
  return {
    ...cut,
    spentPesewas: stockOnCredit ? 0 : cut.spentPesewas,
    owedPesewas: correction ? 0 : cut.owedPesewas,
    details,
    person: displayName(row.customerName) || displayName(row.supplierName)
  };
}

// The table totals: each column adds the amounts shown in it.
export function sumWideRows(rows) {
  const totals = { moneyIn: 0, spent: 0, onCredit: 0 };
  for (const row of rows) {
    const cut = describeWideRow(row);
    totals.moneyIn += cut.moneyInPesewas;
    totals.spent += cut.spentPesewas;
    totals.onCredit += cut.owedPesewas;
  }
  return totals;
}


// The grey line a compact (Home) row gets: only a Balance corrected row ("Lowered by GH₵x") and a Stock on
// credit row ("You owe {Supplier} GH₵x"). `amount` renders a figure (Home passes its Hide amounts rendering).
export function compactLine(row, amount) {
  const withAmount = (text, pesewas) => text.split("{amount}").flatMap((part, index) => (index === 0 ? [part] : [<Fragment key={index}>{amount(pesewas)}</Fragment>, part]));
  if (row.kind === "adjustment") return withAmount(t("transactions.row.loweredByChip", { amount: "{amount}" }), Math.abs(row.adjustmentDeltaPesewas ?? 0));
  if (row.kind === "credit") return withAmount(t("transactions.row.youOweAmount", { name: displayName(row.supplierName) || t("expense.supplier"), amount: "{amount}" }), row.owedPesewas);
  return null;
}

// One structure at every wide width: five fixed columns (Time 72px, three money columns 140px, What takes
// the rest). What holds the title, the person's name (grey) and the chips; chips wrap between chips, never
// inside one. Cell padding is the normal 8px.
// showSpent false (a salesperson): no Spent column.
// onOpen(id) (24, returns 2.5.0): a row that opens its sale on the phone (row.viewable, TransactionRow.jsx) opens it here
// too: its title is the button and the whole row its target (as in Strips.jsx). Home's table has none.
export function TransactionTable({ onOpen = null, showSpent = true, rows, totals = null, amount = formatGhs, compact = false, layout = PHONE_LAYOUT, maskedAmount = null }) {
  // Sidebar layout (1280px and up): a Person column. Rail: the person is a grey line under the title.
  const personColumn = layout.mode === "sidebar";
  // Rail layout: the money columns size to their content (w-px + nowrap), Time is about 56px and What takes the rest.
  const rail = layout.mode === "rail";
  const head = "p-2 font-name";
  const moneyHead = `${head} whitespace-nowrap text-right ${rail ? "w-px min-w-[72px]" : ""}`;
  return (
    <div className={compact ? "min-w-0" : "min-w-0 rounded-[18px] border border-edge bg-white px-px py-[13px]"}>
      <table data-wide-table="" data-columns={(personColumn ? 6 : 5) - (showSpent ? 0 : 1)} className={`w-full ${rail ? "table-auto" : "table-fixed"} border-collapse text-[17px] tabular-nums`}>
        {!rail && <colgroup>
          <col style={{ width: 72 }} />
          <col />
          {personColumn && <col style={{ width: 160 }} />}
          <col style={{ width: 140 }} />
          {showSpent && <col style={{ width: 140 }} />}
          <col style={{ width: 140 }} />
        </colgroup>}
        <thead>
          <tr className="border-b-2 border-edge-mid text-[17px] text-slate-600">
            <th scope="col" className={`${head} whitespace-nowrap text-left ${rail ? "w-14" : ""}`}>{t("home.tableTime")}</th>
            <th scope="col" className={`${head} text-left`}>{t("home.tableWhat")}</th>
            {personColumn && <th scope="col" className={`${head} text-left`}>{t("transactions.tablePerson")}</th>}
            <th scope="col" className={moneyHead}>{t("home.tableMoneyIn")}</th>
            {showSpent && <th scope="col" className={moneyHead}>{t("home.tableSpent")}</th>}
            {/* "Given on credit" is long: on the rail it wraps to two header lines ("Given on / credit"). A table cell ignores min-width, so the width that keeps it from three lines is on the span; What gives up the room. */}
            <th scope="col" className={rail ? `${head} text-right w-px` : moneyHead}>{rail ? <span className="inline-block w-[5rem]">{t("transactions.tableOnCredit")}</span> : t("transactions.tableOnCredit")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const view = describeWideRow(row);
            // Rail: a "You owe {Supplier}" chip (24) or line (22) already names the supplier, so no grey name too.
            const supplierNamedBelow = compact ? row.kind === "credit" : view.details.some((chip) => chip.kind === "person");
            return (
              <tr key={row.id} data-wide-row="" {...(compact ? { "data-home-row": "" } : {})} data-row-kind={row.kind} data-row-id={row.id} data-undone={row.undone ? "" : undefined} className={`border-b border-edge-soft align-top ${onOpen && row.viewable ? "relative h-12 hover:bg-light-press" : ""} ${row.undone ? "text-[#475569]" : ""}`}>
                <td className="whitespace-nowrap p-2 font-body text-slate-600"><time dateTime={new Date(row.timestamp).toISOString()}>{formatTime(row.timestamp)}</time></td>
                <td data-cell="what" className="min-w-0 p-2 font-name leading-snug [overflow-wrap:break-word]">
                  {onOpen && row.viewable
                    ? <button type="button" data-row-open="" aria-label={`${view.title}. ${formatTime(row.timestamp)}`} onClick={() => onOpen(row.id)} className="block w-full min-w-0 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-ring"><WhatText text={view.title} masked={maskedAmount} /></button>
                    : <WhatText text={view.title} masked={maskedAmount} />}
                  {!personColumn && view.person && !supplierNamedBelow && <span data-cell="person" className="block font-name text-slate-600 [overflow-wrap:anywhere]">{view.person}</span>}
                  {compact && compactLine(row, amount) && <span data-cell="what-line2" className="block text-helper font-body text-slate-600">{compactLine(row, amount)}</span>}
                  {!compact && (view.details.length > 0 || hasSoldByTag(row)) && (
                    <span data-cell="chips" className="mt-1 flex flex-wrap gap-1.5">
                      {/* A "You owe {Supplier}" chip holds a name of any length, so it wraps inside the cell at every width
                          (sweep_30b point 31); from 1280px with tight lines, so a 40-letter name keeps the row under 110px. */}
                      {view.details.map((chip) => <Chip key={`${chip.kind}:${chip.label}`} chip={chip} nowrap={!rail && chip.kind !== "person"} wordWrap={rail || chip.kind === "person"} tight={!rail && chip.kind === "person"} />)}
                      {hasSoldByTag(row) && <SoldByTag name={row.soldByName} />}
                    </span>
                  )}
                </td>
                {personColumn && <td data-cell="person" className="min-w-0 p-2 font-name leading-snug text-slate-600">{view.person ? <span className="line-clamp-2 break-normal">{view.person}</span> : DASH}</td>}
                <AmountCell name="money-in" rail={rail} tone="in" pesewas={view.moneyInPesewas} amount={amount} />
                {showSpent && <AmountCell name="spent" rail={rail} tone={view.spentTone} pesewas={view.spentPesewas} amount={amount} />}
                <AmountCell name="owed" rail={rail} tone={view.owedTone} pesewas={view.owedPesewas} amount={amount} />
              </tr>
            );
          })}
        </tbody>
        {totals && (
        <tfoot>
          <tr data-wide-total="" className="border-t-2 border-edge-dim font-name text-[#0F172A]">
            <th scope="row" colSpan={personColumn ? 3 : 2} className="p-2 text-left">{t("transactions.totalToday")}</th>
            <td data-cell="total-money-in" className="whitespace-nowrap p-2 text-right font-amount">{formatGhs(totals.moneyIn)}</td>
            {showSpent && <td data-cell="total-spent" className="whitespace-nowrap p-2 text-right font-amount">{formatGhs(totals.spent)}</td>}
            <td data-cell="total-owed" className="whitespace-nowrap p-2 text-right font-amount">{formatGhs(totals.onCredit)}</td>
          </tr>
        </tfoot>
        )}
      </table>
    </div>
  );
}

