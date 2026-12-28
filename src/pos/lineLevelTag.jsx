import { customerLevels } from "../lib/customerLevels.js";
import { useCan } from "../sync/role.js";
import { useSaleCustomer } from "./CustomerTile.jsx";
import { posText as t } from "./i18n.js";
import { PriceLevelTag } from "./Strips.jsx";

// Price levels on the lines of the cart (design section 13, point 8): a line at another level than the sale's shows
// the pale level tag under its name; every other line looks as it always did.

// The levels this person may sell a cart line at: all of them with change_sale_price_level (switches), else the base
// and the customer's own. Fewer than two is no choice. sale: useSaleCustomer().
export function lineLevelChoices(sale, switches) {
  if (switches) return sale.choices;
  const allowed = sale.customer ? customerLevels(sale.customer, sale.records).allowed : [];
  return sale.choices.filter((choice) => allowed.includes(choice.id));
}

// (line, onOpen) -> the tag of that line, or null. With a choice to make and onOpen given (the sale sheet, This sale),
// the tag is a button that opens How many? as the quantity does; else it is words only (Review and pay).
export function useLineLevelTag() {
  const sale = useSaleCustomer();
  const switches = useCan("change_sale_price_level");
  const opens = Boolean(sale) && lineLevelChoices(sale, switches).length > 1;
  return (line, onOpen) => {
    if (!sale || !line.productId) return null;
    const level = line.priceLevelId ?? sale.choices[0].id;
    const name = level === sale.level.id ? "" : sale.choices.find((choice) => choice.id === level)?.name;
    if (!name) return null;
    const tag = <PriceLevelTag name={name} className="max-w-full!" />;
    if (!onOpen || !opens) return <span data-line-tag="" className="flex min-w-0 max-w-full">{tag}</span>;
    return (
      <button type="button" data-line-tag="" aria-label={`${line.name}, ${t("sale.sellingAt", { level: name })}`} onClick={() => onOpen(line)}
        className="flex min-h-12 min-w-12 max-w-full items-center self-start rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring">
        {tag}
      </button>
    );
  };
}
