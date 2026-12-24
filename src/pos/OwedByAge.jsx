import { displayName } from "../lib/displayName.js";
import { formatDate } from "../lib/formatDate.js";
import { ColumnRow, ListCard } from "./DetailsList.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";

// rules_global.group_c point 5: the card Who owes you, by how long. What is owed now, whatever period is chosen:
// the total, then one flat table (column_headings point 2), the oldest range first. A balance is split over the
// ranges, so the rows add up to the total; a person has a row for every range they owe in, with only that part. On the
// phone the date is under the name. No button, no phone number, no bars.

const MARK = "owed-age";
const BAND_NAMES = { over90: "details.over90Days", to90: "details.to90Days", to30: "details.to30Days", to7: "details.to7Days" };

// loaded.value: what owedByAge gives. setting: the Hide amounts setting, undefined while it is read (then the
// amounts are hidden).
export function OwedByAge({ loaded, setting }) {
  const hidden = setting !== false;
  const { wide } = useLayoutContext();
  const { totalPesewas, bands = [], uncounted } = loaded?.value ?? {};
  // A range with nobody is not there. In a range the oldest date first; what no record dates is last.
  const byDate = (a, b) => (a.sinceDay || "9999").localeCompare(b.sinceDay || "9999");
  const parts = bands.flatMap(({ id: range, people }) => [...people].sort(byDate).map((part) => ({ range, ...part })));
  return (
    <ListCard
      mark={MARK}
      name="by-age"
      heading={t("details.owedByAge")}
      note={<p data-oldest-first="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("details.oldestFirst")}</p>}
      loaded={loaded}
      failed={t("details.loadFailed")}
      empty={totalPesewas === 0 ? t("owed.noOneOwes") : null}
      above={<>
        {setting === true && <p data-amounts-hidden="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
        <p data-owed-age-total="" className="mt-3 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-[17px] leading-snug text-[#0F172A]">
          <span className="min-w-0 font-name">{t("owed.stillOwedNow")}</span>{" "}
          <strong className="ml-auto whitespace-nowrap text-[20px] font-amount tabular-nums"><Amount pesewas={totalPesewas} hidden={hidden} /></strong>
        </p>
      </>}
      lead
      heads={[t("details.howLong"), t("staff.name"), ...(wide ? [t("details.owingSince")] : []), t("expense.amount")]}
      longest={Math.max(0, ...parts.map(({ pesewas }) => pesewas))}
      rows={parts.map(({ range, id, name, pesewas, sinceDay }) => {
        const amount = <Amount pesewas={pesewas} hidden={hidden} />;
        return (
          <ColumnRow
            key={`${range}-${id}`}
            data-owed-age-row={id}
            lead={t(BAND_NAMES[range])}
            name={displayName(name)}
            values={wide ? [sinceDay ? <span className="font-body">{formatDate(sinceDay)}</span> : null, amount] : [amount]}
            below={!wide && sinceDay && <span data-owing-since="" className="block text-helper font-body text-[#475569]">{t("details.owingSince")} <span className="whitespace-nowrap">{formatDate(sinceDay)}</span></span>}
          />
        );
      })}
      below={uncounted > 0 && <p data-no-date="" className="mt-2 text-[17px] font-body leading-snug">{t("details.owedNoDate")}</p>}
    />
  );
}
