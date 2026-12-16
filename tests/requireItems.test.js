import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { walk } from "./helpers/renderJsx.js";

test("owner preference needs an active item, queues a field edit and follows a newer pull", async () => {
  const { m, shopId } = await freshShop();
  const app = await openAs(m, shopId, "owner");
  const row = () => [...walk(app.view.tree)].find(n => n.type === "input" && n.props.id === "settings-require-items");
  try {
    await goTo(app, "SettingsProfitTools");
    assert.equal(row().props.checked, false);
    assert.equal(row().props.disabled, true);
    assert.match(app.text(), /Add items first\./);
    // ITEM 46: the reason is its own line tied to the switch, and the helper line still says what it does.
    assert.match(app.text(), /A salesperson cannot sell by amount only\. You still can\./);
    const reasonLine = [...walk(app.view.tree)].find(n => n.props?.id === "settings-require-items-why");
    assert.ok(reasonLine, "the reason line exists");
    assert.match(String(row().props["aria-describedby"]), /settings-require-items-why/);
    await m.products.createProduct({ name: "Rice", pricePesewas: 400 });
    reloadQueries();
    await app.settle();
    assert.equal(row().props.disabled, false);
    assert.match(app.text(), /A salesperson cannot sell by amount only\. You still can\./);
    assert.doesNotMatch(app.text(), /Add items first\./);
    assert.equal([...walk(app.view.tree)].find(n => n.props?.id === "settings-require-items-why"), undefined, "the reason is gone");
    assert.doesNotMatch(String(row().props["aria-describedby"]), /settings-require-items-why/);
    await m.db.outbox.clear();
    await row().props.onChange({ target: { checked: true } });
    const shop = await m.shops.getShopRecord();
    assert.equal(shop.requireItems, true);
    assert.ok(shop.fieldClock.requireItems);
    assert.ok((await m.db.outbox.toArray()).some(r => r.table === "shop" && r.recordId === shopId));
    reloadQueries();
    await app.settle();
    assert.equal(row().props.checked, true);
    // An older pulled value loses to the local write (per-field merge, newest clock wins).
    await m.applyPullPage(m.db, { events: [], cursor: 1, things: [{
      id: shopId, shopId, kind: "shop", updatedAt: shop.fieldClock.requireItems.t - 1,
      data: { requireItems: false },
      fieldClock: { requireItems: { t: shop.fieldClock.requireItems.t - 1, d: "other-phone" } }
    }] });
    reloadQueries();
    await app.settle();
    assert.equal(row().props.checked, true);
    await m.applyPullPage(m.db, { events: [], cursor: 2, things: [{
      id: shopId, shopId, kind: "shop", updatedAt: shop.fieldClock.requireItems.t + 1,
      data: { requireItems: false },
      fieldClock: { requireItems: { t: shop.fieldClock.requireItems.t + 1, d: "other-phone" } }
    }] });
    reloadQueries();
    await app.settle();
    assert.equal(row().props.checked, false);
  } finally { app.restoreConsole(); }
  const staff = await openAs(m, shopId, "salesperson");
  try {
    await goTo(staff, "SettingsProfitTools");
    assert.doesNotMatch(staff.text(), /Salespersons must add items/);
  } finally { staff.restoreConsole(); }
});
