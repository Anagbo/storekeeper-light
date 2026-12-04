import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// 4 Dec 2026 on the real PosApp: the salesperson's view-only note on Items and Menu subtitle, wide
// filter chips dimmed at 0, and no sidebar rows on the sign-in screens.
const NOTE = /You can look at items here\. Ask your owner to change them\./;
let m;
let shopId;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.products.createProduct({ name: "Sugar", price: "5" });
});

for (const width of [undefined, 1280]) {
  test(`items, ${width ?? "phone"}: only a salesperson reads the view-only note`, async () => {
    const app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "MyItems");
    assert.match(app.text(), NOTE);
    app.restoreConsole();
    const owner = await openAs(m, shopId, "owner", { width });
    await goTo(owner, "MyItems");
    assert.doesNotMatch(owner.text(), NOTE);
    owner.restoreConsole();
  });
}

test("menu: a salesperson's Today’s transactions does not say spent", async () => {
  const app = await openAs(m, shopId, "salesperson");
  await app.tap("Open menu");
  assert.match(textOf(app.drawer()), /Today’s transactionsMoney in and owed/);
  assert.doesNotMatch(textOf(app.drawer()), /spent/);
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await owner.tap("Open menu");
  assert.match(textOf(owner.drawer()), /Money in, spent, owed/);
  owner.restoreConsole();
});

test("items, wide: a filter that counts 0 is dimmed", async () => {
  const app = await openAs(m, shopId, "owner", { width: 1280 });
  await goTo(app, "MyItems");
  const dimmed = [...walk(app.view.tree)].filter((node) => node.type === "button" && node.props["data-item-filter"]).map((node) => [node.props["data-item-filter"], node.props["data-dimmed"] === ""]);
  assert.deepEqual(dimmed, [["all", false], ["low", true], ["none", true]]);
  app.restoreConsole();
});

test("wide: the sign-in screens have the sidebar without rows; Home has them again", async () => {
  const app = await openAs(m, shopId, "owner", { width: 1280 });
  const rows = () => [...walk(app.sideNav())].filter((node) => node.props?.["data-side-row"]).length;
  assert.ok(rows() > 0);
  const bare = (route) => {
    assert.equal(app.route, route);
    assert.ok(app.sideNav(), `${route}: the sidebar stays`);
    assert.equal(rows(), 0, route);
  };
  await goTo(app, "SignIn", {});
  bare("SignIn");
  await goTo(app, "ForgotPin", {});
  bare("ForgotPin");
  // 78 has no onNavigate of its own: it goes last, and its Back returns. It opens with the temporary
  // PIN from Sign in held.
  m.holdTemporaryPin("305718");
  await goTo(app, "ChoosePin", {});
  bare("ChoosePin");
  await app.tap("Back");
  bare("ForgotPin");
  await goTo(app, "Home");
  assert.ok(rows() > 0);
  app.restoreConsole();
});
