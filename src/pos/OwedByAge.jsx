import { displayName } from "../lib/displayName.js";
import { formatDate } from "../lib/formatDate.js";
import { ColumnRow, ListCard } from "./DetailsList.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { CardTitle } from "./ScreenHeader.jsx";

// rules_global.group_c point 5: the card Who owes you, by how long. What is owed now, whatever period is chosen:
// the total, then four bands, the oldest first. A balance is split over the bands, so they add up to the total; a
// person is listed in every band they owe in, with only that part. No button, no phone number, no bars.

const MARK = "owed-age";
const BAND_NAMES = { over90: "details.over90Days", to90: "details.to90Days", to30: "details.to30Days", to7: "details.to7Days" };

// loaded.value: what owedByAge gives. setting: the Hide amounts setting, undefined while it is read (then the
// amounts are hidden).
export function OwedByAge({ loaded, setting }) {
  const hidden = setting !== false;
  const { totalPesewas, bands, uncounted } = loaded?.value ?? {};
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
      heads={[t("staff.name"), t("details.owingSince"), t("expense.amount")]}
      longest={Math.max(0, ...(bands ?? []).flatMap(({ people }) => people.map(({ pesewas }) => pesewas)))}
      groups={bands?.map((band) => ({
        id: band.id,
        head: (
          <CardTitle tight className="flex flex-wrap items-baseline justify-between gap-x-3 border-t-2 border-edge-mid pt-2">
            <span className="min-w-0">{t(BAND_NAMES[band.id])}</span>{" "}
            <span data-band-total="" className="ml-auto whitespace-nowrap font-amount tabular-nums"><Amount pesewas={band.pesewas} hidden={hidden} /></span>
          </CardTitle>
        ),
        rows: band.people.map(({ id, name, pesewas, sinceDay }) => (
          <ColumnRow
            key={id}
            data-owed-age-row={id}
            name={displayName(name)}
            values={[sinceDay ? <span className="font-body">{formatDate(sinceDay)}</span> : null, <Amount pesewas={pesewas} hidden={hidden} />]}
          />
        ))
      }))}
      below={uncounted > 0 && <p data-no-date="" className="mt-2 text-[17px] font-body leading-snug">{t("details.owedNoDate")}</p>}
    />
  );
}
