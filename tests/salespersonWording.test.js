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

// layout_v2 point 4: the account sheet no longer lists Today’s transactions; its button is on the Money tab. The
// line under it (salespersonDetail) went with the Menu row, so what stays to check is the sheet and the button.
test("a salesperson's Money tab and account sheet do not say spent", async () => {
  const app = await openAs(m, shopId, "salesperson");
  await app.toHome();
  assert.match(app.text(), /Today’s transactions/);
  assert.doesNotMatch(app.text(), /spent/i);
  await app.openMenu();
  assert.doesNotMatch(textOf(app.drawer()), /spent|Today’s transactions/i);
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await owner.toHome();
  assert.match(owner.text(), /Spent/);
  owner.restoreConsole();
});

test("items, wide: the count tiles never dim, a filter that counts 0 too", async () => {
  const app = await openAs(m, shopId, "owner", { width: 1280 });
  await goTo(app, "MyItems");
  const dimmed = [...walk(app.view.tree)].filter((node) => node.type === "button" && node.props["data-item-filter"]).map((node) => [node.props["data-item-filter"], node.props["data-dimmed"] === ""]);
  assert.deepEqual(dimmed, [["all", false], ["low", false], ["none", false]]);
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
