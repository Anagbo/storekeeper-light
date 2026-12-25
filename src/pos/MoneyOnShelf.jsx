import { shelfValue } from "../utils/shelfValue.js";
import { ListCard } from "./DetailsList.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";

// rules_global.stock_leftovers points 4 and 5: what the goods that are not sold yet cost, one total and then each
// item, biggest first. It is not profit and is added to none. Only for a person who may see costs: the caller
// asks that, and reads the figures without their costs for everybody else.

const MARK = "shelf";

// items: the loader's figures of every counted item, with their costs. names: Map(itemId -> name) of the items not
// removed. setting: the Hide amounts setting, undefined while it is read (then the amounts are hidden).
export default function MoneyOnShelf({ items, names, setting }) {
  const hidden = setting !== false;
  const { totalPesewas, rows, noCostItems } = shelfValue(items, names);
  // Nothing to value and nothing to say is missing: no card (a total of 0 would be a figure about nothing).
  if (rows.length === 0 && noCostItems === 0) return null;
  return (
    <ListCard
      name="value"
      mark={MARK}
      heading={t("shelf.heading")}
      figure={<Amount pesewas={totalPesewas} hidden={hidden} />}
      figureProps={{ "data-shelf-total": "" }}
      note={<>
        <p className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("shelf.atCost")}</p>
        {setting === true && <p data-amounts-hidden="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
        {noCostItems > 0 && <p data-shelf-no-cost="" className="mt-1 text-[17px] font-body leading-snug text-[#0F172A]">{noCostItems === 1 ? t("shelf.noCostOne") : t("shelf.noCost", { n: noCostItems })}</p>}
      </>}
      loaded={{ value: true }}
      columns={[{ id: "name" }, { id: "amount" }]}
      rows={rows.map(({ id, name, pesewas }) => ({ key: id, "data-shelf-row": id, cells: { name, amount: <Amount pesewas={pesewas} hidden={hidden} /> } }))}
    />
  );
}
