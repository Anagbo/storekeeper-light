import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { deriveOnHand } from "../src/utils/derivedStock.js";
import { runSequences, SHOP_ID } from "./helpers/stockSteps.js";

async function assertMatchesRebuild(database, voided) {
  const [products, stockEvents, transactions] = await Promise.all([
    database.products.toArray(), database.stockEvents.toArray(), database.transactions.toArray()
  ]);
  const tracked = products.filter((product) => product.trackStock === true);
  // Rebuild from the complete ledger without reading or overwriting its cache.
  const rebuilt = deriveOnHand({ productIds: tracked.map((product) => product.id), stockEvents, transactions });
  // These sequences only write cash sales. Use the saved lines and signed stock quantities
  // directly for an independent calculation, including the deltas from stock counts and corrections.
  // A sale this sequence undid took nothing away.
  const saleLines = transactions.filter(({ id, type }) => type === "sale" && !voided.has(id)).flatMap(({ items_json }) => JSON.parse(items_json));
  for (const { id, name, onHandMilli } of tracked) {
    assert.equal(onHandMilli, rebuilt.get(id), `${name}: cached ${onHandMilli}, rebuilt ${rebuilt.get(id)}`);

    let calculated = 0;
    for (const event of stockEvents) {
      if (event.productId === id) calculated += event.signedQuantityMilli;
    }
    for (const line of saleLines) {
      if (line.productId === id) calculated -= line.quantityMilli;
    }
    assert.equal(onHandMilli, calculated, `${name}: cached ${onHandMilli}, independently calculated ${calculated}`);
  }
}

test("seeded stock changes leave every tracked item's cache equal to a full rebuild", () => runSequences({
  createDatabase: (seed) => createShopDatabase(SHOP_ID, { name: `stock-cache-property-${seed}` }),
  setDatabase: setCurrentShopDatabase,
  check: assertMatchesRebuild
}));
