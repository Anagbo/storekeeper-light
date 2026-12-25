import { formatTime, WEEKDAYS_SHORT_FROM_MONDAY } from "../lib/formatDate.js";
import { ColumnChart } from "./ColumnChart.jsx";
import { posText as t } from "./i18n.js";
import { CardTitle } from "./ScreenHeader.jsx";
import { StripCard, StripPart, StripParts } from "./Strips.jsx";
import { LoadLine } from "./WhatSellsMoney.jsx";

// rules_global.busiest_times: the last card of What sells, the number of sales on each day of the week and in
// each hour. It has no amount, so it stays as it is with Hide amounts on and never reads that setting.

const TEXT = "text-[17px]";
const salesText = (count) => (count === 1 ? t("money.salesCountOne") : t("money.salesCount", { n: count }));
// "14:00", the start of the hour.
const hourName = (hour) => formatTime(new Date(2000, 0, 1, hour));

function CountChart({ name, heading, hint, rows, labelAt, wide }) {
  const headingId = `busiest-${name}`;
  return (
    // relative: the list for screen readers is placed in here (see ColumnChart).
    <StripPart data-busiest-chart={name} className="relative gap-2">
      <CardTitle tight id={headingId}>{heading}</CardTitle>
      <ColumnChart rows={rows} format={salesText} labelAt={labelAt} chartName={heading} hint={hint} text={TEXT} small={TEXT} wide={wide} toggleOf={headingId} />
    </StripPart>
  );
}

// loaded.value: what busiestTimesOf gives. sideBySide: the two charts beside each other.
export function BusiestTimes({ loaded, wide = false, sideBySide = false }) {
  const { enough, weeks, weekdays, hours } = loaded?.value ?? {};
  return (
    <StripCard data-busiest="">
      <CardTitle as="h2">{t("busiest.heading")}</CardTitle>
      <LoadLine loaded={loaded} failed={t("busiest.failed")} />
      {loaded?.value && !enough && <p data-empty-hint="" className="mt-2 font-body">{t("busiest.notEnough")}</p>}
      {enough && (
        <>
          <p data-busiest-weeks="" className="text-helper font-body leading-snug text-[#475569]">{t("busiest.weeks", { n: weeks })}</p>
          <StripParts sideBySide={sideBySide} className="mt-3 gap-6">
            <CountChart
              name="days"
              heading={t("busiest.byDay")}
              hint={t("money.tapBar")}
              rows={WEEKDAYS_SHORT_FROM_MONDAY.map((day, index) => ({ key: day, label: day, listName: day, value: weekdays[index] }))}
              wide={wide}
            />
            <CountChart
              name="hours"
              heading={t("busiest.byHour")}
              hint={t("busiest.tapHour")}
              rows={hours.map((value, hour) => ({ key: hourName(hour), label: hourName(hour).slice(0, 2), listName: hourName(hour), value }))}
              labelAt={[0, 12, 23]}
              wide={wide}
            />
          </StripParts>
        </>
      )}
    </StripCard>
  );
}
