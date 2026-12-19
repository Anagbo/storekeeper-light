import { useEffect, useRef, useState } from "react";
import { canSeeBatchCosts, loadStockBatches } from "../db/stockBatches.js";
import { useCan } from "../sync/role.js";

// The batch figures of one item, or of every counted item (itemId null, one pass), read once while a screen is
// open (nothing is stored): null until they are here, then { items: Map(itemId -> ItemBatches), seesCost, failed }.
// They are read again when the right to see profit changes, and when `version` does (a number the screen adds to
// after it changed a delivery): then the old figures stay until the new ones are here, so the page does not jump.
export function useStockBatches(itemId, ready, version = 0) {
  const seesProfit = useCan("view_profit");
  const [loaded, setLoaded] = useState(null);
  const lastVersion = useRef(version);
  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    if (lastVersion.current === version) setLoaded(null);
    lastVersion.current = version;
    (async () => {
      const seesCost = await canSeeBatchCosts();
      const items = await loadStockBatches({ productIds: itemId === null ? null : [itemId], withCost: seesCost });
      if (live) setLoaded({ items, seesCost, failed: false, version });
    })().catch((error) => {
      console.error("Could not load the deliveries.", error);
      if (live) setLoaded({ items: new Map(), seesCost: false, failed: true, version });
    });
    return () => { live = false; };
  }, [itemId, ready, seesProfit, version]);
  return loaded && { ...loaded, seesCost: loaded.seesCost && seesProfit };
}
