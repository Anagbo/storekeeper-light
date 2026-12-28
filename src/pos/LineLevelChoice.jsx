import { useContext, useState } from "react";
import { Check } from "lucide-react";
import { customerLevels } from "../lib/customerLevels.js";
import { formatGhs } from "../lib/money.js";
import { totalSaleItemsPesewas } from "../lib/saleItems.js";
import { linePricing, priceLineAt } from "../lib/salePricing.js";
import { useCan } from "../sync/role.js";
import { useSaleCustomer } from "./CustomerTile.jsx";
import { posText as t } from "./i18n.js";
import { PriceBookContext } from "./priceBook.js";
import { SaleMoneyContext, setLineLevels } from "./saleDraft.js";
import { SELECTED_TILE_COLOURS } from "./SellItemsParts.jsx";
import { SECONDARY_DISABLED } from "./softTile.js";

// Price level on 38 How many?, opened from a line of the cart (design section 13, point 8): the levels this line may be
// sold at, each with the item's price for one there. All the levels with change_sale_price_level, else the base and the
// customer's own; with one choice only nothing is shown. A tap applies at once: the sale's own level makes the line
// follow the sale again, another one stays on this line. With money received the choices are off and say why.
// lines: the cart 38 holds. onError: the words of a level the line cannot take, "" once one is taken.
export default function LineLevelChoice({ productId, lines, onError }) {
  const sale = useSaleCustomer();
  const switches = useCan("change_sale_price_level");
  const held = useContext(SaleMoneyContext);
  const book = useContext(PriceBookContext);
  const [said, setSaid] = useState("");
  const line = lines.find((entry) => entry.productId === productId);
  const product = book?.products.get(productId);
  if (!sale || !line || !product) return null;
  const allowed = !switches && sale.customer ? customerLevels(sale.customer, sale.records).allowed : [];
  const choices = switches ? sale.choices : sale.choices.filter((choice) => allowed.includes(choice.id));
  if (choices.length < 2) return null;
  const current = line.priceLevelId ?? sale.choices[0].id;

  function choose(choice) {
    if (held) return;
    const priced = priceLineAt(line, choice.id, book);
    if (!priced) {
      onError(t("sellItems.tooSmall"));
      return;
    }
    try {
      totalSaleItemsPesewas(lines.map((entry) => (entry === line ? priced : entry)));
    } catch {
      onError(t("sellItems.totalTooLarge"));
      return;
    }
    setLineLevels([productId], choice.id === sale.level.id ? undefined : choice.id);
    onError("");
    setSaid(t("sale.sellingAt", { level: choice.name }));
  }

  return (
    <div data-line-levels="" className="flex min-w-0 flex-col gap-1">
      <p id="line-level-label" className="text-[17px] font-name leading-tight text-slate-800">{t("customers.priceLevel")}</p>
      <div role="radiogroup" aria-labelledby="line-level-label" aria-describedby={held ? "line-level-money" : undefined} className="grid grid-cols-2 gap-2">
        {choices.map((choice) => {
          const on = choice.id === current;
          const price = linePricing(product, choice.id, book).unitPricePesewas;
          return (
            <button
              key={choice.id ?? "base"}
              type="button"
              role="radio"
              aria-checked={on}
              data-line-level={choice.id ?? "base"}
              disabled={(held && !on) || price === null}
              onClick={() => choose(choice)}
              className={`min-h-12 min-w-0 rounded-[14px] border-2 px-2 text-[17px] leading-tight text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${on ? SELECTED_TILE_COLOURS : "border-edge bg-white"}`}
            >
              {/* The two lines in a box of their own: Chrome 112 does not lay a button's own children out as a column. */}
              <div className="flex w-full min-w-0 flex-col items-center">
                <span className="flex max-w-full items-center gap-1">
                  {on && <Check size={18} aria-hidden="true" data-line-level-tick="" className="shrink-0 text-primary" />}
                  <span data-line-level-name="" className="min-w-0 truncate font-name">{choice.name}</span>
                </span>
                <span data-line-level-price="" className="whitespace-nowrap font-amount tabular-nums">{price === null ? t("items.noPrice") : formatGhs(price)}</span>
              </div>
            </button>
          );
        })}
      </div>
      {held && <p id="line-level-money" data-money-received="" className="font-body text-helper text-[#475569]">{t("sale.moneyReceived")}</p>}
      <p className="sr-only" role="status" aria-live="polite" data-line-level-said="">{said}</p>
    </div>
  );
}
