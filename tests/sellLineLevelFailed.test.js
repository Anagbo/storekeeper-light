import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// rules_global.small_fixes_221 point 7: the level tag of a sale line whose choices cannot be opened says so, the sale
// stays and the next tap asks again. Its own file: a lazy file that was loaded once is kept.
const MESSAGE = "Could not open. Close the app and open it again.";

const nodes = (app) => [...walk(app.view.tree)].filter((node) => typeof node.type === "string");
const marked = (app, mark) => nodes(app).filter((node) => node.props?.[mark] !== undefined);
const tag = (app) => marked(app, "data-line-tag").find((node) => node.type === "button");
const failure = (app) => marked(app, "data-line-level-failed")[0];
const cart = () => globalThis.__posSaleDraft.get().SellWithItems?.saleItems ?? [];

async function settled(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function tap(app, node) {
  node.props.onClick();
  await app.settle();
  return app.settle();
}

// Wide is last: it ends by letting the file arrive, which is then kept.
for (const width of [undefined, 1280]) {
  test(`${width ?? "phone"}: level choices that do not arrive are said under the line, and a second tap is not dead`, async () => {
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
      await tap(app, marked(app, "data-item-tile")[0]);
      await settled(app);
      if (!width) await tap(app, marked(app, "data-sale-summary")[0]);
      const before = structuredClone(cart());
      assert.equal(before.length, 1, "one line in the sale");
      assert.equal(failure(app), undefined, "the file asked for ahead fails without a word");

      for (const time of ["first", "second"]) {
        const was = asked;
        await tap(app, tag(app));
        assert.equal(asked - was, 2, `${time} tap: asked twice`);
        assert.equal(textOf(failure(app)), MESSAGE, `${time} tap`);
        assert.equal(failure(app).props.role, "alert");
        assert.equal(tag(app).props["aria-expanded"], false);
        assert.deepEqual(cart(), before, "the sale stays");
      }

      if (width) {
        m.screenLoaders.credit = load;
        await tap(app, tag(app));
        await settled(app);
        assert.equal(failure(app), undefined, "the message goes");
        assert.equal(marked(app, "data-line-levels").length, 1, "the choices open once the file arrives");
      }
    } finally {
      console.warn = warn;
      m.screenLoaders.credit = load;
      app.unmount();
    }
  });
}
