import { formatDayMonthRange } from "../lib/formatDate.js";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { PosCard } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { LoadLine, MoneyLine } from "./WhatSellsMoney.jsx";

// rules_global.group_c point 2: the card Money spent against the period before. No arrow, no percentage and no
// word for more or less: each category has two lines named by their dates, and the bars only repeat them.

const SHOWN = "bg-chart-spent";
const BEFORE = "bg-chart-before";

// loaded.value: { days, rows, shownTotal, beforeTotal, uncounted }: what periodBefore and spendingAgainst give.
// setting: the Hide amounts setting, undefined while it is read (then the amounts are hidden).
export function SpendingAgainst({ loaded, now, setting }) {
  const hidden = setting !== false;
  const { days, rows, shownTotal, beforeTotal, uncounted } = loaded?.value ?? {};
  const named = (side) => formatDayMonthRange(days[side].from, days[side].to, now);
  // Each pair against the larger of its two.
  const lines = (shown, before, bar) => (
    <ul className="flex min-w-0 flex-col">
      <MoneyLine id="shown" name={named("shown")} pesewas={shown} biggest={Math.max(shown, before)} hidden={hidden} colour={SHOWN} bar={bar} />
      <MoneyLine id="before" name={named("before")} pesewas={before} biggest={Math.max(shown, before)} hidden={hidden} colour={BEFORE} bar={bar} />
    </ul>
  );
  return (
    <PosCard readOnly data-money-card="spending" className="min-w-0 text-[17px] text-[#0F172A]">
      <CardTitle as="h2">{t("details.spendingBefore")}</CardTitle>
      <LoadLine loaded={loaded} failed={t("details.loadFailed")} />
      {loaded?.value && (rows.length === 0
        ? <p data-nothing-spent="" className="mt-2 font-body">{t("money.noMoneySpent")}</p>
        : <>
          {setting === true && <p data-amounts-hidden="" className="text-[17px] font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
          <LimitedList rows={rows} rowSelector="[data-money-row]">{(shownRows) => (
          shownRows.map((row) => (
            <div key={row.category} data-money-row={row.category} className="mt-3 min-w-0">
              <CardTitle tight>{row.label}</CardTitle>
              {lines(row.shownPesewas, row.beforePesewas, true)}
            </div>
          ))
          )}</LimitedList>
          <div data-money-row="total" className="mt-3 min-w-0 border-t-2 border-edge-mid pt-2">
            <CardTitle tight>{t("money.total")}</CardTitle>
            {lines(shownTotal, beforeTotal, false)}
          </div>
        </>)}
      {uncounted > 0 && <p data-uncounted="" className="mt-2 font-body leading-snug">{uncounted === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncounted })}</p>}
    </PosCard>
  );
}
