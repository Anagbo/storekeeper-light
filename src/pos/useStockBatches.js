import { useEffect, useState } from "react";
import { canSeeBatchCosts, loadStockBatches } from "../db/stockBatches.js";
import { useCan } from "../sync/role.js";

// The batch figures of one item, or of every counted item (itemId null, one pass), read once while a screen is
// open (nothing is stored): null until they are here, then { items: Map(itemId -> ItemBatches), seesCost, failed }.
// They are read again when the right to see profit changes.
export function useStockBatches(itemId, ready) {
  const seesProfit = useCan("view_profit");
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    setLoaded(null);
    (async () => {
      const seesCost = await canSeeBatchCosts();
      const items = await loadStockBatches({ productIds: itemId === null ? null : [itemId], withCost: seesCost });
      if (live) setLoaded({ items, seesCost, failed: false });
    })().catch((error) => {
      console.error("Could not load the deliveries.", error);
      if (live) setLoaded({ items: new Map(), seesCost: false, failed: true });
    });
    return () => { live = false; };
  }, [itemId, ready, seesProfit]);
  return loaded && { ...loaded, seesCost: loaded.seesCost && seesProfit };
}
