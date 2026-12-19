import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { createShopDatabase } from "../src/db/db.js";
import { closeShop, createShop, openShop } from "../src/db/shops.js";
import { readShopMoney } from "../src/db/shopMoneyReader.js";
import { loadCombinedMoney } from "../src/pos/combinedMoney.js";
import { buildMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { flushEffects, loadJsx, render, setLiveQuery, walk } from "./helpers/renderJsx.js";
import { sale } from "./helpers/builders.js";

// rules_global.all_shops_charts point 4: the charts of All shops add no read of any shop database. The real
// screen, loader and reader on real databases; the counts are the ones from before the charts (with N shops:
// N reads when All shops is chosen and N after each finished refresh, every shop but the open one opened for it).

beforeEach(async () => {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
});

const REPORT = {
  period: null,
  ...buildMyMoneyReport({ currentTransactions: [], debts: [], allTransactions: [], suppliers: [], showProfit: true }),
  hideAmounts: false, ownerId: null, sellerNames: []
};

async function countReads(shopCount) {
  const shops = [];
  for (let index = 0; index < shopCount; index += 1) {
    const { id } = await createShop(`Shop ${index + 1}`);
    const database = createShopDatabase(id);
    await database.open();
    await database.transactions.put(sale({ id: `sale-${index}`, createdAt: Date.now(), amountPesewas: 1000 * (index + 1) }));
    database.close();
    shops.push({ id, name: `Shop ${index + 1}` });
  }
  const openId = shops[0].id;
  await openShop(openId);

  const count = { loads: 0, reads: 0, opened: 0 };
  const create = (id) => { count.opened += 1; return createShopDatabase(id); };
  const read = (id, range, options) => { count.reads += 1; return readShopMoney(id, range, { ...options, create }); };
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => REPORT);
  let queue = null;
  let sales = null;
  const info = { combine: true, openId, shops, listedIds: shops.map(({ id }) => id), sessionShops: [] };
  const view = render({
    type: MyMoney,
    props: {
      onNavigate() {},
      loadStaffNames: async () => new Map(),
      loadShops: async () => info,
      loadCombined: async (input) => {
        const next = await loadCombinedMoney({ ...input, read });
        count.loads += 1;
        sales = next.summary.sales;
        return next;
      },
      startRefresh: (ids, { onShop }) => { queue = { ids, onShop }; return { stop() {}, done: Promise.resolve() }; }
    }
  });
  // Draws until the figures were read `loads` times, then a little longer, so one read too many is seen.
  const settle = async (loads) => {
    for (let round = 0, after = 0; after < 20; round += 1) {
      assert.ok(round < 2_000, `the figures were read ${loads} times (${count.loads})`);
      flushEffects(view, { tracked: true });
      await new Promise((resolve) => setImmediate(resolve));
      view.rerender();
      if (count.loads >= loads) after += 1;
    }
  };
  await settle(0);
  const steps = [{ ...count }];
  [...walk(view.tree)].find((node) => node?.props?.["data-segment"] === "all").props.onClick();
  view.rerender();
  await settle(1);
  steps.push({ ...count });
  for (const [index, id] of queue.ids.entries()) {
    queue.onShop(id, "updating");
    queue.onShop(id, "done");
    view.rerender();
    await settle(index + 2);
    steps.push({ ...count });
  }
  setLiveQuery(null);
  return { steps, sales };
}

test("two shops: 2 reads when All shops is chosen and 2 after the refresh, one database opened each time", async () => {
  const { steps, sales } = await countReads(2);
  assert.deepEqual(steps, [
    { loads: 0, reads: 0, opened: 0 },
    { loads: 1, reads: 2, opened: 1 },
    { loads: 2, reads: 4, opened: 2 }
  ]);
  assert.equal(sales, 3000);
});

test("three shops: 3 reads when All shops is chosen and 3 after each of the two refreshes, two databases opened each time", async () => {
  const { steps, sales } = await countReads(3);
  assert.deepEqual(steps, [
    { loads: 0, reads: 0, opened: 0 },
    { loads: 1, reads: 3, opened: 2 },
    { loads: 2, reads: 6, opened: 4 },
    { loads: 3, reads: 9, opened: 6 }
  ]);
  assert.equal(sales, 6000);
});
