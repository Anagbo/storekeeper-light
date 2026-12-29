import { useContext, useEffect, useRef, useState } from "react";
import { customerLevels } from "../lib/customerLevels.js";
import { useCan } from "../sync/role.js";
import CouldNotOpen from "./CouldNotOpen.jsx";
import { useSaleCustomer } from "./CustomerTile.jsx";
import { posText as t } from "./startTexts.js";
import { useLazyPart } from "./lazyScreens.jsx";
import { SaleMoneyContext, saleLineLevelsOf, useSaleDraft } from "./saleDraft.js";
import { LineLevelPill, PriceLevelTag } from "./Strips.jsx";

// Price levels on the lines of the cart (design section 13, point 8). With a choice to make, every item line carries its
// level as a tag under its name: outlined while it follows the sale, filled when it keeps its own. A tap unfolds the
// levels inside the line. With no choice, only a line at another level than the sale's shows its level, as words.

// The levels this person may sell a cart line at: all of them with change_sale_price_level (switches), else the base
// and the customer's own. Fewer than two is no choice. sale: useSaleCustomer().
export function lineLevelChoices(sale, switches) {
  if (switches) return sale.choices;
  const allowed = sale.customer ? customerLevels(sale.customer, sale.records).allowed : [];
  return sale.choices.filter((choice) => allowed.includes(choice.id));
}

// The level a line is at, or null for a line with none to show (the Other amount line, a one-level shop).
function levelOf(line, sale) {
  if (!sale || !line.productId) return null;
  const id = line.priceLevelId ?? sale.choices[0].id;
  const name = sale.choices.find((choice) => choice.id === id)?.name;
  return name ? { name, differs: id !== sale.level.id } : null;
}

const differingTag = (line, level) => (level?.differs
  ? <span data-line-tag={line.productId} className="flex min-w-0 max-w-full"><PriceLevelTag name={level.name} className="max-w-full!" /></span>
  : null);

// Review and pay: (line) -> the pale tag of a line that differs, words only, or null.
export function useLineLevelTag() {
  const sale = useSaleCustomer();
  return (line) => differingTag(line, levelOf(line, sale));
}

// The sale sheet and This sale. cart: the lines. -> above: what stands once before the lines (the money line, the
// announcement); tag(line): its tag or null; choices(line): the levels unfolded inside it, or null.
export function useLineLevels(cart) {
  const sale = useSaleCustomer();
  const switches = useCan("change_sale_price_level");
  const held = useContext(SaleMoneyContext);
  useSaleDraft();
  const own = saleLineLevelsOf();
  const allowed = sale ? lineLevelChoices(sale, switches) : [];
  const tappable = allowed.length > 1;
  const [unfolded, setUnfolded] = useState(null);
  const [said, setSaid] = useState("");
  const open = tappable && !held && cart.some((line) => line.productId === unfolded) ? unfolded : null;
  const Choice = useLazyPart("credit", "LineLevelChoice", tappable && !held);
  // rules_global.small_fixes_221 point 7: the file above is asked for ahead and may fail without a word. A tap asks
  // again, and says so under its line when the choices cannot open; folded again, the next tap asks once more.
  const [failed, setFailed] = useState(null);
  const tapped = useRef(null);
  tapped.current = open;
  useLazyPart("credit", "LineLevelChoice", open !== null, () => { setFailed(tapped.current); setUnfolded(null); });
  const tags = useRef(new Map());
  const panel = useRef(null);

  function fold(productId) {
    setUnfolded(null);
    tags.current.get(productId)?.focus?.({ preventScroll: true });
  }

  useEffect(() => {
    if (open === null) return undefined;
    panel.current?.parentElement?.scrollIntoView?.({ block: "nearest" });
    // A line taller than the box it scrolls in (five levels, in the sale panel of a low window): its levels come first.
    panel.current?.scrollIntoView?.({ block: "nearest" });
    if (typeof window === "undefined" || !window.addEventListener) return undefined;
    // Escape folds the line, and goes no further: the sale sheet behind it stays. A question open over the line
    // answers its own Escape.
    function onKey(event) {
      if (event.key !== "Escape" || event.target?.closest?.('[role="alertdialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      fold(open);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, Choice]);

  const money = Boolean(held) && (tappable || cart.some((line) => levelOf(line, sale)?.differs));
  return {
    above: sale ? (
      <>
        <p className="sr-only" role="status" aria-live="polite" data-line-level-said="">{said}</p>
        {money && <p id="line-level-money" data-money-received="" className="font-body text-helper text-[#475569]">{t("sale.moneyReceived")}</p>}
      </>
    ) : null,
    tag(line) {
      const level = levelOf(line, sale);
      if (!level) return null;
      if (!tappable) return differingTag(line, level);
      const id = line.productId;
      const look = held ? "held" : own[id] !== undefined ? "own" : "follows";
      return (
        // 30px to look at, 48px to tap: the button reaches 6px into what is above and below, which takes no tap there.
        <button type="button" data-line-tag={id} data-own={own[id] !== undefined ? "true" : "false"} ref={(node) => { if (node) tags.current.set(id, node); else tags.current.delete(id); }}
          aria-label={`${line.name}, ${t("customers.priceLevel")}, ${level.name}`} aria-expanded={open === id} disabled={Boolean(held)} aria-describedby={held ? "line-level-money" : undefined}
          onClick={() => { setSaid(""); setFailed(null); setUnfolded(open === id ? null : id); }}
          className="-my-1.5 flex min-h-12 min-w-12 max-w-full items-center self-start rounded-full">
          <LineLevelPill name={level.name} look={look} />
        </button>
      );
    },
    choices(line) {
      if (failed === line.productId) return <div className="min-w-0 sm:order-last sm:w-full"><CouldNotOpen data-line-level-failed={line.productId} /></div>;
      if (open !== line.productId || !Choice) return null;
      return (
        <div ref={panel} className="min-w-0 sm:order-last sm:w-full">
          <Choice line={line} lines={cart} sale={sale} choices={allowed}
            onChosen={(name) => { setSaid(t("sale.sellingAt", { level: name })); fold(line.productId); }} />
        </div>
      );
    }
  };
}
