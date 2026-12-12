import { useState } from "react";
import { formatGhs } from "../lib/money.js";
import SellModeSwitch from "./SellModeSwitch.jsx";
import { PosPage, PosPrimaryButton, PosBackButton } from "./PosComponents.jsx";
import { posText as t } from "./i18n.js";
import { ItemSearch, ItemTiles, OwnerNeedsItems, SaleLines, useSellCart } from "./SellItemsParts.jsx";
import { hasItemLine } from "./useRequireItems.js";

// itemsRequired: rules_global.sell_items_first 4 (a salesperson, the owner's setting on, an item in the
// shop): no switch, the quiet tile above the tiles, Next only once an item is in the sale.
export default function SellWithItems({ params = {}, itemsRequired = false, onBack, onAmount, onNavigate, onUpdateParams }) {
  const sale = useSellCart({ params, onNavigate, onUpdateParams });
  const { result, cart, total, error } = sale;
  const needsItem = itemsRequired && !hasItemLine(cart);
  const [searching, setSearching] = useState(false);

  // Wiring 20 NEXT BAR STAYS IN VIEW: the Back and Next row sticks to the bottom of the page area (the
  // shell's scroll area), so the page drops its overflow (clip keeps sideways overflow cut without making
  // the page its own scroll box) and its bottom padding; the bar keeps its own place at the end, so the
  // last tile and line are never under it. It hides while Find item has focus (the keyboard is open).
  return (
    <PosPage className="flex flex-col gap-3 overflow-x-clip! overflow-y-visible! pb-0! lg:pb-0!">
      <h1 className="text-2xl font-title">{t("sellItems.title")}</h1>
      {itemsRequired ? <OwnerNeedsItems /> : result?.products?.length > 0 && <SellModeSwitch mode="items" onChange={onAmount} />}
      <ItemSearch query={sale.query} onChange={sale.setQuery} onFocusChange={setSearching} />

      <ItemTiles
        cart={cart}
        products={sale.products}
        result={result}
        normalizedQuery={sale.normalizedQuery}
        deferOffscreen
        onChoose={sale.chooseProduct}
        onNewItem={() => onNavigate("NewItem")}
      />

      {cart.length > 0 && <SaleLines cart={cart} onUpdateCart={sale.updateCart} onQuantity={sale.openQuantity} />}

      {error && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 font-name text-rose-950">{error}</p>}
      <div data-next-bar="" className={`${searching ? "hidden" : "flex"} sticky bottom-0 z-10 -mx-4 mt-auto flex-col gap-1 border-t border-[#E2E8F0] bg-white px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8`}>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
          <PosBackButton onClick={onBack} className="h-14!" />
          <PosPrimaryButton type="button" disabled={!cart.length || result === undefined || needsItem} aria-describedby={needsItem ? "items-next-why" : undefined} onClick={() => onNavigate("ReviewAndPay", { amountPesewas: total, saleItems: cart })}>
            {t("sellItems.next", { amount: formatGhs(total) })}
          </PosPrimaryButton>
        </div>
        {needsItem && <p id="items-next-why" className="text-center text-[15px] text-[#475569]">{t("sellItems.addItemToContinue")}</p>}
      </div>
    </PosPage>
  );
}
