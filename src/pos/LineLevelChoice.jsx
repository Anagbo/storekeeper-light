import { useContext, useState } from "react";
import { Check } from "lucide-react";
import { formatGhs } from "../lib/money.js";
import { totalSaleItemsPesewas } from "../lib/saleItems.js";
import { linePricing, priceLineAt } from "../lib/salePricing.js";
import { posText as t } from "./i18n.js";
import { PriceBookContext } from "./priceBook.js";
import { setLineLevels } from "./saleDraft.js";
import { SELECTED_TILE_COLOURS } from "./SellItemsParts.jsx";
import { SECONDARY_DISABLED } from "./softTile.js";

// The levels unfolded inside a line of the cart (design section 13, point 8): each with the item's price for one there,
// the one the line is at ticked. A tap applies at once: the sale's own level makes the line follow the sale again,
// another one stays on this line. choices: the levels this person may use (lineLevelChoices). onChosen: the level's
// name, once the line has taken it.
export default function LineLevelChoice({ line, lines, sale, choices, onChosen }) {
  const book = useContext(PriceBookContext);
  const [error, setError] = useState("");
  const product = book?.products.get(line.productId);
  if (!product) return null;
  const current = line.priceLevelId ?? sale.choices[0].id;

  function choose(choice) {
    // The ticked one is what the line has: tapping it changes nothing.
    if (choice.id === current) return;
    const priced = priceLineAt(line, choice.id, book);
    if (!priced) {
      setError(t("sellItems.tooSmall"));
      return;
    }
    try {
      totalSaleItemsPesewas(lines.map((entry) => (entry === line ? priced : entry)));
    } catch {
      setError(t("sellItems.totalTooLarge"));
      return;
    }
    setLineLevels([line.productId], choice.id === sale.level.id ? undefined : choice.id);
    onChosen(choice.name);
  }

  return (
    <div data-line-levels="" className="flex min-w-0 flex-col gap-1">
      <div role="radiogroup" aria-label={t("customers.priceLevel")} className="level-choices" data-odd={choices.length % 2 === 1 ? "" : undefined}>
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
              disabled={price === null}
              onClick={() => choose(choice)}
              className={`min-h-12 min-w-0 rounded-[14px] border-2 px-2 py-1 text-[17px] leading-tight text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${on ? SELECTED_TILE_COLOURS : "border-edge bg-white"}`}
            >
              {/* The two lines in a box of their own: Chrome 112 does not lay a button's own children out as a column. */}
              <div className="flex w-full min-w-0 flex-col items-center">
                <span className="flex max-w-full items-center gap-1">
                  {on && <Check size={18} aria-hidden="true" data-line-level-tick="" className="shrink-0 text-primary" />}
                  <span data-line-level-name="" className="line-clamp-2 min-w-0 break-words font-name">{choice.name}</span>
                </span>
                <span data-line-level-price="" className="whitespace-nowrap font-amount tabular-nums">{price === null ? t("items.noPrice") : formatGhs(price)}</span>
              </div>
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="text-[17px] font-name text-status-red-950">{error}</p>}
    </div>
  );
}
