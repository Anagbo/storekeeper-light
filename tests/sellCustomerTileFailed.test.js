import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// rules_global.small_fixes_221 point 2: the customer tile on Sell whose list cannot be opened says so, and the sale
// stays. Its own file: a lazy file that was loaded once is kept, so the loader can only fail before that.
const MESSAGE = "Could not open. Close the app and open it again.";

const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const tile = (app) => marked(app, "data-customer-tile")[0];
const failure = (app) => marked(app, "data-customer-failed")[0];
const cart = () => globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? [];

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function tapTile(app) {
  tile(app).props.onClick();
  await app.settle();
  return app.settle();
}

for (const width of [undefined, 1280]) {
  test(`${width ?? "phone"}: a customer list that does not arrive is said, the sale stays, and the next tap asks again`, async () => {
    const { m, shopId } = await freshShop();
    globalThis.__posSaleDraft?.reset();
    const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1, shopId });
    await m.db.priceLevels.bulkAdd([level("level-base", null, 0, true), level("w", "Wholesale", 1)]);
    await m.products.createProduct({ name: "Milo", price: "12", cost: "9" });
    await m.db.outbox.clear();
    const load = m.screenLoaders.credit;
    let asked = 0;
    m.screenLoaders.credit = () => { asked += 1; return Promise.reject(new TypeError("Failed to fetch dynamically imported module")); };
    const app = await openAs(m, shopId, "owner", { width });
    app.restoreConsole();
    const warn = console.warn;
    console.warn = () => {};
    try {
      await settled(app);
      await settled(app);
      marked(app, "data-item-tile")[0].props.onClick();
      await settled(app);
      const before = structuredClone(cart());
      assert.equal(before.length, 1, "one line in the sale");
      assert.equal(failure(app), undefined, "nothing is said before the tap");

      // On wide the lines of This sale ask for the same file (their level choices), so each tap is counted from here.
      let was = asked;
      await tapTile(app);
      assert.equal(asked - was, 2, "asked twice");
      assert.equal(textOf(failure(app)), MESSAGE);
      assert.equal(failure(app).props.role, "alert");
      assert.equal(tile(app).props["aria-expanded"], false, "no sheet is counted as open");
      assert.equal(marked(app, "data-customer-sheet").length, 0);
      assert.deepEqual(cart(), before, "the sale lines stay");

      was = asked;
      await tapTile(app);
      assert.equal(asked - was, 2, "the next tap asks again");
      assert.equal(textOf(failure(app)), MESSAGE);
    } finally {
      console.warn = warn;
      m.screenLoaders.credit = load;
      app.unmount();
    }
  });
}
