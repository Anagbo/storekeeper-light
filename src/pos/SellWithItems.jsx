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
  const nextDisabled = !cart.length || result === undefined || needsItem;

  return (
    <PosPage className="flex flex-col gap-3">
      <h1 className="text-2xl font-title">{t("sellItems.title")}</h1>
      {itemsRequired ? <OwnerNeedsItems /> : result?.products?.length > 0 && <SellModeSwitch mode="items" onChange={onAmount} />}
      <ItemSearch query={sale.query} onChange={sale.setQuery} />

      <ItemTiles
        cart={cart}
        products={sale.products}
        result={result}
        normalizedQuery={sale.normalizedQuery}
        onChoose={sale.chooseProduct}
        onNewItem={() => onNavigate("NewItem")}
      />

      {cart.length > 0 && <SaleLines cart={cart} onUpdateCart={sale.updateCart} onQuantity={sale.openQuantity} />}

      {error && <p role="alert" className="rounded-xl border-2 border-rose-900 bg-rose-100 p-3 font-name text-rose-950">{error}</p>}
      <div className="mt-auto mb-2 flex flex-col gap-1">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
          <PosBackButton onClick={onBack} className="h-14!" />
          <PosPrimaryButton type="button" disabled={nextDisabled} aria-describedby={needsItem ? "items-next-why" : undefined} onClick={() => onNavigate("ReviewAndPay", { amountPesewas: total, saleItems: cart })}>
            {t("sellItems.next", { amount: formatGhs(total) })}
          </PosPrimaryButton>
        </div>
        {needsItem && <p id="items-next-why" className="text-center text-[15px] text-[#475569]">{t("sellItems.addItemToContinue")}</p>}
      </div>
    </PosPage>
  );
}
