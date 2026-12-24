import { shelfValue } from "../utils/shelfValue.js";
import { FactRow, ListCard } from "./DetailsList.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { phoneHeroSize, wideHeroSize } from "./softTile.js";

// rules_global.stock_leftovers points 4 and 5: what the goods that are not sold yet cost, one total and then each
// item, biggest first. It is not profit and is added to none. Only for a person who may see costs: the caller
// asks that, and reads the figures without their costs for everybody else.

const MARK = "shelf";

// items: the loader's figures of every counted item, with their costs. names: Map(itemId -> name) of the items not
// removed. setting: the Hide amounts setting, undefined while it is read (then the amounts are hidden).
export default function MoneyOnShelf({ items, names, setting, wide }) {
  const hidden = setting !== false;
  const { totalPesewas, rows, noCostItems } = shelfValue(items, names);
  // Nothing to value and nothing to say is missing: no card (a total of 0 would be a figure about nothing).
  if (rows.length === 0 && noCostItems === 0) return null;
  return (
    <ListCard
      name="value"
      mark={MARK}
      heading={t("shelf.heading")}
      note={<>
        <p className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("shelf.atCost")}</p>
        <div className={`amount-fit-container ${wide ? "" : "amount-fit-hero"}`}>
          <p data-shelf-total="" className={`font-amount-big leading-tight text-[#0F172A] ${wide ? "whitespace-nowrap text-[56px]" : "amount-fit"}`} style={hidden ? undefined : { fontSize: (wide ? wideHeroSize : phoneHeroSize)(totalPesewas) }}>
            <Amount pesewas={totalPesewas} hidden={hidden} />
          </p>
        </div>
        {setting === true && <p data-amounts-hidden="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
        {noCostItems > 0 && <p data-shelf-no-cost="" className="mt-1 text-[17px] font-body leading-snug text-[#0F172A]">{noCostItems === 1 ? t("shelf.noCostOne") : t("shelf.noCost", { n: noCostItems })}</p>}
      </>}
      loaded={{ value: true }}
      rows={rows.map(({ id, name, pesewas }) => (
        <FactRow key={id} id={id} name={name} mark={MARK} wide={wide} beside facts={[[null, <Amount pesewas={pesewas} hidden={hidden} />]]} />
      ))}
    />
  );
}
