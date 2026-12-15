import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getShopState, updateShopState } from "../src/db/shopState.js";
import { getShopRecord, loadShopName, saveShopName } from "../src/db/shops.js";
import { readFileSync } from "node:fs";
import { pulledThingFromWire, thingFromWire, thingToWire } from "../src/sync/wire.js";
import { useTestShop } from "./helpers/backupShop.js";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// rules_global.receipt_identity (15 Dec 2026): in Settings 47, the Shop card has two optional fields
// under the shop name, Shop address and Shop phone number, with the helper “Shown on your receipts.”;
// one Save keeps name, address and phone in one shop change (owner only), trimmed, at most 80 and 20.

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await useTestShop();
  await db.shop.clear();
  await db.outbox.clear();
});

const nodes = (tree, predicate) => [...walk(tree)].filter(predicate);
const byId = (tree, id) => nodes(tree, (node) => node.props?.id === id).at(-1);
const saveButton = (tree) => nodes(tree, (node) => node.type === "button" && textOf(node).trim() === "Save")[0];

async function mountSettings(props = {}) {
  const { SettingsProfitTools } = await loadJsx("src/pos/SettingsScreens.jsx");
  const view = render({ type: SettingsProfitTools, props: { shopName: "Test Shop", savedShopName: "Test Shop", onShopNameChange() {}, onBack() {}, onNavigate() {}, ...props } });
  flushEffects(view, { tracked: true });
  await settle();
  view.rerender();
  return view;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function type(view, id, value) {
  byId(view.tree, id).props.onChange({ target: { value } });
  view.rerender();
}

async function submit(view) {
  await nodes(view.tree, (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  view.rerender();
}

for (const layoutMode of ["phone", "sidebar"]) {
  test(`47 (${layoutMode}): Shop address and Shop phone number under the name, with the helper, labelled and 48px or taller`, async () => {
    const view = await mountSettings({ layoutMode });
    const text = textOf(view.tree);
    assert.ok(text.indexOf("Shop name") < text.indexOf("Shop address"), "under the shop name");
    assert.ok(text.indexOf("Shop address") < text.indexOf("Shop phone number"));
    assert.match(text, /Shown on your receipts\./);
    const address = byId(view.tree, "settings-shop-address");
    const phone = byId(view.tree, "settings-shop-phone");
    assert.equal(address.props.maxLength, 80);
    assert.equal(phone.props.maxLength, 20);
    assert.equal(phone.props.type, "tel");
    for (const field of [address, phone]) {
      assert.equal(field.props["aria-describedby"], "settings-shop-details-helper", "the helper names both fields");
      assert.match(field.props.className, /\bh-1[24]\b/, "48px or taller");
    }
    assert.equal(address.props.placeholder ?? "", "", "the address has no example text");
    assert.match(byId(view.tree, "settings-shop-details-helper").props.className, /text-\[15px\].*text-\[#475569\]/, "helper style");
    assert.equal(nodes(view.tree, (node) => node.type === "button" && textOf(node).trim() === "Save").length, 1, "one Save for the card");
  });

  test(`47 (${layoutMode}): one Save keeps name, address and phone, trimmed, in one shop change`, async () => {
    const view = await mountSettings({ layoutMode });
    assert.equal(saveButton(view.tree).props.disabled, true, "nothing changed");
    await type(view, "settings-shop-address", "  Madina Market, Accra  ");
    assert.equal(saveButton(view.tree).props.disabled, false, "an address change alone can be saved");
    await type(view, "settings-shop-phone", " 024 000 0000 ");
    await submit(view);
    const record = await getShopRecord();
    assert.equal(record.name, "Test Shop");
    assert.equal(record.address, "Madina Market, Accra");
    assert.equal(record.phone, "024 000 0000");
    assert.match(textOf(view.tree), /Shop name saved\./, "the existing saved line");
    assert.equal(saveButton(view.tree).props.disabled, true, "saved: grey again");
    const shopChanges = (await db.outbox.toArray()).filter((entry) => entry.table === "shop");
    assert.equal(shopChanges.length, 1, "one shop change, queued offline");
    assert.ok(shopChanges[0].fields.includes("address") && shopChanges[0].fields.includes("phone"));
  });
}

test("a save of the details, and reading the shop record again, set the open shop's details for its receipts", async () => {
  await saveShopName("Test Shop", { details: { address: "Madina Market, Accra", phone: "024 000 0000" } });
  assert.deepEqual([getShopState().address, getShopState().phone], ["Madina Market, Accra", "024 000 0000"]);
  updateShopState({ address: "", phone: "" });
  await loadShopName();
  assert.deepEqual([getShopState().address, getShopState().phone], ["Madina Market, Accra", "024 000 0000"], "as after a restart");
  await saveShopName("Test Shop", { details: { address: null, phone: null } });
  assert.deepEqual([getShopState().address, getShopState().phone], ["", ""]);
});

test("47: the details are cut to 80 and 20 characters (counted as characters), and a cleared one is saved as empty", async () => {
  const view = await mountSettings();
  await type(view, "settings-shop-address", "😀".repeat(85));
  await type(view, "settings-shop-phone", "1".repeat(25));
  await submit(view);
  let record = await getShopRecord();
  assert.equal(Array.from(record.address).length, 80);
  assert.equal(record.phone.length, 20);
  const again = await mountSettings();
  assert.equal(byId(again.tree, "settings-shop-address").props.value, record.address, "the saved details fill the fields");
  await type(again, "settings-shop-address", "   ");
  await submit(again);
  record = await getShopRecord();
  assert.equal(record.address, null, "blank is empty, as the server keeps it");
  assert.equal(record.phone, "1".repeat(20));
});

test("47: a cleared name with a changed address can be pressed and shows the existing name error; nothing is saved", async () => {
  const view = await mountSettings();
  await type(view, "settings-shop-address", "Madina");
  const nameField = nodes(view.tree, (node) => node.type === "input" && node.props["data-field-type"] === "shopName")[0];
  nameField.props.onChange({ target: { value: "" } });
  view.rerender();
  assert.equal(saveButton(view.tree).props.disabled, false);
  await submit(view);
  assert.match(textOf(view.tree), /Enter a shop name before saving\./);
  assert.equal((await getShopRecord())?.address ?? null, null);
});

test("sync: address and phone go out in the shop change (contract things/shop.json) and come back on pull; null reads as empty", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/contract/things/shop.json", import.meta.url), "utf8"));
  const record = { id: "s1", shopId: "s1", deviceId: "d1", name: "Test Shop", address: fixture.changes.address, phone: fixture.changes.phone, createdAt: 1, updatedAt: 2, v: 1, deletedAt: null, fieldClock: { address: { t: 2, d: "d1" }, phone: { t: 2, d: "d1" } } };
  const [change] = thingToWire("shop", record, ["address", "phone"]);
  assert.deepEqual(change.changes, { address: "Shop 12, Kejetia Market, Kumasi", phone: "024 412 3456" });
  const back = thingFromWire(change);
  assert.equal(back.record.address, "Shop 12, Kejetia Market, Kumasi");
  assert.equal(back.record.phone, "024 412 3456");
  const pulled = pulledThingFromWire({ id: "s1", shopId: "s1", kind: "shop", data: { name: "Test Shop", address: "Madina", phone: null }, fieldClock: {}, updatedAt: 3 });
  assert.equal(pulled.record.address, "Madina");
  assert.equal(pulled.record.phone, "", "null pulls as empty text");
});

test("47: a salesperson never sees the shop details fields", async () => {
  const { m, shopId } = await freshShop();
  for (const width of [undefined, 1280]) {
    const app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "SettingsProfitTools");
    assert.doesNotMatch(app.text(), /Shop address|Shop phone number|Shown on your receipts/);
    app.restoreConsole();
  }
});
