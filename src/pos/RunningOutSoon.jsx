import { formatQuantity } from "../lib/quantity.js";
import { runningOut } from "../utils/runOut.js";
import { ColumnRow, ListCard } from "./DetailsList.jsx";
import { posText as t } from "./i18n.js";

// rules_global.stock_leftovers points 2 and 5: the items that will run out within 14 days, soonest first. No
// money in it, so Hide amounts changes nothing.

const daysLine = (days) => (days === 0 ? t("runOut.lessThanDay") : t("runOut.days", { n: days }));

// items: the loader's figures of every counted item. names: Map(itemId -> name) of the items not removed.
export default function RunningOutSoon({ items, names }) {
  const { enoughData, rows } = runningOut(items, names);
  return (
    <ListCard
      name="soon"
      mark="run-out"
      heading={t("runOut.heading")}
      note={<p data-run-out-note="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("runOut.note")}</p>}
      loaded={{ value: true }}
      empty={rows.length ? null : t(enoughData ? "runOut.empty" : "runOut.noData")}
      heads={[t("items.nameFallback"), t("kv.daysLeft"), t("deliveries.left")]}
      rows={rows.map((row) => (
        <ColumnRow key={row.id} data-run-out-row={row.id} name={row.name}
          values={[<span className="font-body">{daysLine(row.daysLeft)}</span>, formatQuantity(row.onHandMilli, row.unit)]} />
      ))}
    />
  );
}
