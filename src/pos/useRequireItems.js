import { useLiveQuery } from "dexie-react-hooks";
import { hasSellableProduct } from "../db/products.js";
import { getShopRecord } from "../db/shops.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useIsOwner } from "../sync/role.js";

// rules_global.sell_items_first 4: the owner's "Salespersons must add items", a field of this shop's
// record (absent = false). Read live, so a pulled change shows at once.
export function useRequireItems() {
  return useLiveQuery(async () => (await getShopRecord())?.requireItems === true, [], false) === true;
}

// The owner's switch on Settings (47): is it on, and is there an item (without one it is disabled). Both are read
// together and it is undefined until they are known, so the switch is never drawn off or disabled by a guess.
export function useRequireItemsSwitch() {
  return useLiveQuery(async () => {
    const [record, hasItems] = await Promise.all([getShopRecord(), hasSellableProduct()]);
    return { on: record?.requireItems === true, hasItems };
  }, []);
}

// The rule in force for the person selling now: the setting is on, the shop has an active item, and
// they are not the owner (a shared phone's session is always a salesperson's, so every seller of it
// is covered) or the owner's phone is locked (rules_global.owner_lock point 4). With no item it does
// nothing, so a salesperson can always sell.
export function useItemsRequired() {
  const locked = useIsLocked();
  const owner = useIsOwner();
  const required = useRequireItems();
  const hasItems = useLiveQuery(hasSellableProduct, [], false) === true;
  return (locked || !owner) && required && hasItems;
}

// A sale has an item when one of its lines is a product (the Other amount line is not).
export const hasItemLine = (cart) => cart.some((line) => line.productId !== null);
