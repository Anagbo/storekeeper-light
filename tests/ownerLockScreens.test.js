import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { findButton, textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, has, openAs, reloadQueries } from "./helpers/roleApp.js";

// rules_global.owner_lock points 1, 4, 5 and 6 through the screens of the real PosApp, which remounts as App.jsx
// does it: the Lock and Unlock rows, the Set and Unlock sheets, what a locked phone no longer shows, the question
// before locking, and Forgot your PIN?. The sheets alone are in ownerLockSheets.test.js.
const PIN = "4821";
const PHONE = "0244123456";
const ACCOUNT_PIN = "482913";
const WIDE = 1280;

let m;
let shopId;
let app;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  m.resetBrowserBack();
  m.ownerLock.resetOwnerLockMemory();
  await m.ownerLock.loadOwnerLock();
  await m.setApiUrl("http://sync.test");
  await m.getMeta();
  await m.setShopIdentity({ shopId, localOwnerActorId: "u-1" });
  await m.sales.recordCashSale({ amountPesewas: 5000 });
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});

async function session(role, extra = {}) {
  await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + 86_400_000, userId: "u-1", role, shopIds: [shopId], name: "Ama", phone: "+233244123456", ...extra });
  await m.loadAuth();
}

async function open(role = "owner", options = {}) {
  app = await openAs(m, shopId, role, { generation: m.shopGeneration, ...options });
  return app;
}

async function openOwner(options) {
  await session("owner");
  return open("owner", options);
}

const nodes = () => [...walk(app.view.tree)];
const find = (attribute, value) => nodes().find((node) => typeof node.type === "string" && node.props?.[attribute] !== undefined && (value === undefined || node.props[attribute] === value));
const accountRows = () => nodes().filter((node) => typeof node.type === "string" && node.props?.["data-account-row"] !== undefined).map((node) => node.props["data-account-row"]);
const sideLock = () => find("data-side-lock")?.props["data-side-lock"] ?? null;
const title = () => textOf(find("id", "owner-lock-title"));
const tabs = () => [...walk(app.tabBar())].filter((node) => node.type === "button").map((node) => node.props["data-tab"]);

async function tapRow(row) {
  await find("data-account-row", row).props.onClick();
  await app.settle();
}
async function tapLock(row = "lock") {
  if (app.sideNav()) {
    await find("data-side-lock", row).props.onClick();
    await app.settle();
    return;
  }
  await app.openMenu();
  await tapRow(row);
}
async function submit(attribute) {
  await find(attribute).props.onSubmit({ preventDefault() {} });
  await app.settle();
}
async function setPin(pin = PIN) {
  await app.type("owner-lock-pin", pin);
  await app.type("owner-lock-pin-again", pin);
  await submit("data-owner-lock-set");
}
async function lockPhone() {
  await tapLock();
  await setPin();
  assert.equal(m.ownerLock.isLocked(), true);
}
const unlockWith = (pin) => app.type("owner-lock-pin", pin);

// --- Item 2: the rows ---

test("phone: Lock is under Settings and above Sign out, with its helper; locked, Unlock and no Sign out", async () => {
  await openOwner();
  await app.openMenu();
  assert.deepEqual(accountRows(), ["shop", "Customers", "MoreDetails", "SettingsProfitTools", "lock", "sign-out"]);
  assert.equal(textOf(find("data-account-row", "lock")), "Lock Hides money and costs until you unlock.");
  await tapRow("lock");
  await setPin();
  assert.equal(app.drawer(), null, "the Menu went with the remount");
  await app.openMenu();
  assert.deepEqual(accountRows(), ["shop", "Customers", "SettingsProfitTools", "unlock"]);
  assert.equal(textOf(find("data-account-row", "unlock")), "Unlock");
  // Locked, Settings has only the account rows, so not the owner's line (rules_global.items_page point 8).
  assert.equal(textOf(find("data-account-row", "SettingsProfitTools")), "Settings");
});

test("sidebar and rail: Lock, then Unlock; the sidebar has the word alone (wide_v2 A), the rail the word as its name", async () => {
  for (const width of [WIDE, 900]) {
    await openOwner({ width });
    const row = () => find("data-side-lock");
    assert.equal(sideLock(), "lock");
    if (width === WIDE) assert.equal(textOf(row()), "Lock");
    else assert.equal(row().props["aria-label"], "Lock");
    assert.ok(find("data-menu-account-action", "sign-out"));
    await lockPhoneAgainOrFirst();
    assert.equal(sideLock(), "unlock");
    assert.equal(width === WIDE ? textOf(row()) : row().props["aria-label"], "Unlock");
    assert.equal(find("data-menu-account-action"), undefined, "no Sign out, and nobody to sign in");
    await m.ownerLock.unlock(PIN);
    app.unmount();
    app.restoreConsole();
  }
});
async function lockPhoneAgainOrFirst() {
  if (await m.ownerLock.hasLockPin()) {
    await tapLock();
    assert.equal(m.ownerLock.isLocked(), true, "a PIN already set: Lock locks at once");
  } else await lockPhone();
}

test("no Lock row: a salesperson, a shop never connected, a signed-out owner", async () => {
  const cases = [
    ["salesperson", async () => session("salesperson"), "salesperson"],
    ["never connected", async () => {}, null],
    ["signed out", async () => {}, "owner"]
  ];
  for (const [name, start, role] of cases) {
    for (const width of [undefined, WIDE]) {
      await m.appDb.meta.delete("auth");
      m.resetAuthMemory();
      await start();
      await open(role, { width });
      if (width) assert.equal(sideLock(), null, `${name}, wide`);
      else {
        await app.openMenu();
        assert.ok(accountRows().includes("SettingsProfitTools"), name);
        assert.equal(accountRows().some((row) => /lock/.test(row)), false, `${name}, phone`);
      }
      app.unmount();
      app.restoreConsole();
    }
  }
});

// --- The round trip ---

for (const width of [undefined, WIDE]) {
  test(`${width ? "wide" : "phone"}: Lock sets the PIN the first time, Unlock opens, the next Lock locks at once`, async () => {
    await openOwner({ width });
    await goTo(app, "MyMoney");
    await tapLock();
    assert.equal(title(), "Set your lock PIN");
    assert.equal(m.ownerLock.isLocked(), false);
    await setPin();
    assert.deepEqual([m.ownerLock.isLocked(), title()], [true, ""]);
    app.expectAtStart("on Sell");
    assert.deepEqual(app.state.history, []);
    await tapLock("unlock");
    assert.equal(title(), "Enter your lock PIN");
    await unlockWith("1111");
    assert.match(app.text(), /That PIN is not right\. Try again\./);
    assert.equal(m.ownerLock.isLocked(), true);
    await unlockWith(PIN);
    assert.deepEqual([m.ownerLock.isLocked(), title()], [false, ""]);
    await goTo(app, "MyMoney");
    assert.equal(app.route, "MyMoney");
    await tapLock();
    assert.deepEqual([m.ownerLock.isLocked(), title()], [true, ""], "no PIN asked");
    app.expectAtStart("on Sell again");
  });
}

test("the X and the phone's Back close the sheets and change nothing", async () => {
  await openOwner();
  await tapLock();
  await app.tap("Close");
  assert.equal(title(), "");
  assert.ok(app.drawer(), "back on the Menu");
  await tapRow("lock");
  await app.phoneBack();
  assert.equal(title(), "");
  assert.deepEqual([m.ownerLock.isLocked(), await m.ownerLock.hasLockPin()], [false, false]);
  await tapRow("lock");
  await setPin();
  await tapLock("unlock");
  await app.phoneBack();
  assert.deepEqual([title(), m.ownerLock.isLocked()], ["", true]);
});

test("5 wrong PINs start the wait, and the sheet opened again shows it at once", async () => {
  await openOwner();
  await lockPhone();
  await tapLock("unlock");
  for (let index = 0; index < 5; index += 1) await unlockWith("1111");
  assert.match(app.text(), /Too many tries\. Wait 1 minute\./);
  await app.tap("Close");
  await tapRow("unlock");
  assert.match(app.text(), /Too many tries\. Wait 1 minute\.\s*You can type again in (60|[1-5]\d) seconds\./);
  assert.equal(app.input("owner-lock-pin").props.disabled, true);
  assert.equal(m.ownerLock.isLocked(), true);
});

test("the phone could not be locked: the Set sheet says so; with a PIN already set, a line over the page", async () => {
  await openOwner();
  await tapLock();
  const table = m.appDb.meta;
  const { put } = table;
  const broken = () => { table.put = () => Promise.reject(new Error("no storage")); };
  const FAILED = /The phone could not be locked\. Try again\./;
  broken();
  await setPin();
  assert.match(textOf(find("data-owner-lock-set")), FAILED);
  table.put = put;
  await submit("data-owner-lock-set");
  assert.equal(m.ownerLock.isLocked(), true);
  await m.ownerLock.unlock(PIN);
  broken();
  await tapLock();
  table.put = put;
  assert.match(textOf(find("data-owner-lock-failed")), FAILED);
  assert.deepEqual([m.ownerLock.isLocked(), app.drawer()], [false, null]);
  await goTo(app, "MyItems");
  assert.equal(find("data-owner-lock-failed"), undefined, "gone with the next screen");
});

// --- Item 5: the moment of locking ---

test("a sale in progress: the question first; Stay and the X keep the sale, Lock drops it with every screen", async () => {
  await openOwner();
  await goTo(app, "MyMoney");
  await app.sellByAmount();
  await app.keys(["8"]);
  await tapLock();
  const QUESTION = "You have something not saved here. Lock anyway?";
  assert.equal(textOf(find("id", "leave-draft-question")), QUESTION);
  await app.tap("Stay");
  assert.deepEqual([title(), app.saleDraft.Sell?.amountText], ["", "8"]);
  await tapRow("lock");
  await app.tap("Lock");
  assert.equal(title(), "Set your lock PIN");
  await app.tap("Close");
  assert.equal(app.saleDraft.Sell?.amountText, "8", "nothing dropped before the phone locks");
  await tapRow("lock");
  await app.tap("Lock");
  await setPin();
  assert.equal(m.ownerLock.isLocked(), true);
  assert.ok(!app.saleDraft.Sell?.amountText);
  assert.deepEqual(app.state.history, []);
});

test("an item being changed asks its own question", async () => {
  await openOwner();
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 500 });
  await goTo(app, "MyItems");
  await goTo(app, "EditItem", { itemId: rice.id });
  const name = nodes().find((node) => node.type === "input" && node.props.value === "Rice");
  name.props.onChange({ target: { value: "Rice 5 kg" } });
  await app.settle();
  await tapLock();
  assert.equal(textOf(find("id", "leave-draft-question")), "Your changes to this item are not saved. Leave without saving?");
  await app.tap("Stay");
  assert.deepEqual([title(), app.route], ["", "EditItem"]);
  await tapRow("lock");
  await app.tap("Leave");
  assert.equal(title(), "Set your lock PIN");
});

test("locking drops every open screen, and Back never returns to an owner screen", async () => {
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 500, costPricePesewas: 377 });
  await openOwner();
  await goTo(app, "MyMoney");
  await goTo(app, "MyItems");
  await goTo(app, "EditItem", { itemId: rice.id });
  await goTo(app, "StockArrived", { stockArrivedLines: [{ productId: rice.id, unitCostPesewas: 377 }] });
  assert.match(JSON.stringify(app.state), /MyMoney|EditItem/);
  assert.match(JSON.stringify(app.state), /377/);
  const before = new Set(app.view.instances.values());
  await lockPhone();
  assert.doesNotMatch(JSON.stringify([app.state, app.saleDraft]), /377|MyMoney|EditItem/);
  assert.equal([...app.view.instances.values()].some((instance) => before.has(instance)), false, "no screen kept its memory");
  for (let press = 0; press < 4; press += 1) {
    await app.phoneBack();
    app.expectAtStart(`Back ${press + 1}`);
  }
});

test("locked on a screen opened from My money: the phone's Back never shows My money", async () => {
  await openOwner();
  await goTo(app, "MyMoney");
  await goTo(app, "MyItems");
  await lockPhone();
  for (let press = 1; press <= 4; press += 1) {
    await app.phoneBack();
    assert.notEqual(app.route, "MyMoney", `Back ${press}`);
  }
});

test("another tab locks: this one remounts too", async () => {
  await openOwner();
  await lockPhone();
  await m.ownerLock.unlock(PIN);
  await app.settle();
  await goTo(app, "MyMoney");
  const before = new Set(app.view.instances.values());
  // What the other tab does: it writes the record and sends the message.
  await m.appDb.meta.put({ ...(await m.appDb.meta.get(m.ownerLock.OWNER_LOCK_KEY)), locked: true });
  const other = new BroadcastChannel(m.ownerLock.OWNER_LOCK_CHANNEL);
  other.postMessage("changed");
  const end = Date.now() + 5000;
  while (!m.ownerLock.isLocked() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
  other.close();
  await app.settle();
  assert.equal(m.ownerLock.isLocked(), true);
  app.expectAtStart("on Sell");
  assert.equal([...app.view.instances.values()].some((instance) => before.has(instance)), false, "no screen kept its memory");
});

// --- Item 5: the locked phone ---

test("locked: owner tabs and routes closed, Sell works, and no Your shops", async () => {
  const second = await m.shops.createShop("Adum");
  await m.rememberShopAccounts([second.id], { userId: "u-1", role: "owner" }, { replace: true });
  await session("owner", { shopIds: [shopId, second.id] });
  await open();
  await app.openMenu();
  assert.equal(find("data-account-row", "shop").type, "button", "Your shops opens");
  await tapRow("lock");
  await setPin();
  assert.deepEqual(tabs(), ["Home", "MyItems", "Sell", "TodaysTransactions", "PeopleWhoOweYou"]);
  await app.openMenu();
  assert.notEqual(find("data-account-row", "shop").type, "button", "Your shops is gone");
  await tapRow("SettingsProfitTools");
  assert.doesNotMatch(app.text(), /Add a shop|Backup|MoMo payments/);
  for (const route of ["MyMoney", "MoreDetails", "BackupRestore", "StaffAndDevices", "CountStock", "AddShop"]) {
    await goTo(app, route);
    app.expectAtStart(`${route} stays closed`);
  }
  await app.sellByAmount();
  await app.keys(["8"]);
  await app.tap("Done");
  assert.equal(await m.db.transactions.count(), 2, "a sale is saved");
});

for (const width of [undefined, WIDE]) {
  test(`${width ? "wide" : "phone"}, locked: Settings shows the name only; no number, Sign out or New recovery code`, async () => {
    await openOwner({ width });
    await goTo(app, "SettingsProfitTools");
    const account = () => textOf(find("data-settings-account"));
    assert.match(account(), /Signed in as Ama.*024.*Sign out.*New recovery code/);
    await lockPhone();
    await goTo(app, "SettingsProfitTools");
    assert.equal(account(), "Signed in as Ama");
    assert.doesNotMatch(app.text(), /Sign out|New recovery code|024/);
  });
}

test("locked, an owner without a kept name: the number shows nowhere", async () => {
  await session("owner", { name: "" });
  await open();
  // The number is known on the unlocked phone (Settings says it), and it is never the header button's name or text.
  await goTo(app, "SettingsProfitTools");
  assert.match(textOf(find("data-settings-account")), /024/);
  assert.equal(textOf(findButton(app.view.tree, "Menu")), "");
  await lockPhone();
  assert.equal(textOf(findButton(app.view.tree, "Menu")), "");
  await app.openMenu();
  assert.doesNotMatch(app.text(), /024/);
  await tapRow("SettingsProfitTools");
  assert.equal(textOf(find("data-settings-account")), "Owner");
  assert.doesNotMatch(app.text(), /024/);
});

test("locked: items are required as for a salesperson, when the owner's setting is on", async () => {
  await m.products.createProduct({ name: "Rice", pricePesewas: 500 });
  await m.shops.updateShopFields({ requireItems: true });
  await openOwner();
  await app.settle();
  assert.equal(app.route, "SellWithItems");
  assert.equal(find("data-owner-needs-items"), undefined);
  await lockPhone();
  reloadQueries();
  await app.settle();
  assert.ok(find("data-owner-needs-items"));
  assert.equal(has(app, "Sell by amount"), false);
});

// --- Run 4: the marker Locked (point 4) ---

const drawing = (node) => [...walk(node)].some((inner) => inner.props?.["aria-hidden"] === "true" || inner.props?.["aria-hidden"] === true);
const headerLock = () => find("data-header-lock");

test("phone: Owner becomes Locked with a lock; the header has a lock named Locked and Menu stays its icon alone", async () => {
  await openOwner();
  assert.equal(headerLock(), undefined);
  await app.openMenu();
  assert.deepEqual([textOf(find("data-account-person")), textOf(find("data-account-role"))], ["Ama", "Owner"]);
  await tapRow("lock");
  await setPin();
  assert.deepEqual([headerLock().props.role, headerLock().props["aria-label"]], ["img", "Locked"]);
  assert.ok(drawing(headerLock()));
  // One person on the phone: no name beside the icon; the sheet keeps it.
  assert.equal(textOf(findButton(app.view.tree, "Menu")), "");
  await app.openMenu();
  assert.deepEqual([textOf(find("data-account-person")), textOf(find("data-account-role"))], ["Ama", "Locked"]);
  assert.ok(drawing(find("data-account-role")), "a lock beside the word");
  await tapRow("unlock");
  await unlockWith(PIN);
  assert.equal(headerLock(), undefined);
  await app.openMenu();
  assert.equal(textOf(find("data-account-role")), "Owner");
});

test("phone, an owner without a kept name: Locked stands where Owner stood", async () => {
  await session("owner", { name: "", phone: "" });
  await open();
  await app.openMenu();
  assert.equal(textOf(find("data-account-person")), "Owner");
  await tapRow("lock");
  await setPin();
  await app.openMenu();
  assert.equal(textOf(find("data-account-person")), "Locked");
  assert.ok(drawing(find("data-account-person")));
});

for (const width of [WIDE, 900]) {
  test(`${width === WIDE ? "sidebar" : "rail"}: Owner becomes Locked with a lock, in sight, and the name stays`, async () => {
    await openOwner({ width });
    assert.deepEqual([textOf(find("data-menu-account-name")), textOf(find("data-menu-account-role"))], ["Ama", "Owner"]);
    await lockPhone();
    assert.deepEqual([textOf(find("data-menu-account-name")), textOf(find("data-menu-account-role"))], ["Ama", "Locked"]);
    assert.ok(drawing(find("data-menu-account-role")));
    const block = find("data-menu-account");
    const role = [...walk(block)].find((node) => node.type === "p");
    assert.doesNotMatch(`${block.props.className} ${role.props.className}`, /sr-only/, "not for a screen reader alone");
    await m.ownerLock.unlock(PIN);
    await app.settle();
    assert.equal(textOf(find("data-menu-account-role")), "Owner");
  });
}

test("a salesperson signed in on a locked phone keeps their own role; the header still says Locked", async () => {
  await openOwner();
  await lockPhone();
  app.unmount();
  app.restoreConsole();
  m.resetAuthMemory();
  await session("salesperson", { userId: "u-2", name: "Kofi" });
  await open("salesperson");
  assert.equal(headerLock().props["aria-label"], "Locked");
  await app.openMenu();
  assert.equal(textOf(find("data-account-role")), "Salesperson");
});

// --- Run 4: Change and Remove lock PIN in Settings (point 3) ---

const NEW_PIN = "7305";
const pinButtons = () => nodes().filter((node) => node.type === "button" && node.props["data-lock-pin-open"] !== undefined).map(textOf);
async function openPinSheet(kind) {
  if (app.route !== "SettingsProfitTools") await goTo(app, "SettingsProfitTools");
  await find("data-lock-pin-open", kind).props.onClick();
  await app.settle();
}
async function fillChange(current, next = NEW_PIN) {
  await app.type("owner-lock-your-pin", current);
  await app.type("owner-lock-pin", next);
  await app.type("owner-lock-pin-again", next);
  await submit("data-owner-lock-change");
}
async function fillRemove(current) {
  await app.type("owner-lock-your-pin", current);
  await submit("data-owner-lock-remove");
}

for (const width of [undefined, WIDE]) {
  const where = width ? "wide" : "phone";
  test(`${where}: Settings has Change and Remove only with a lock PIN, and never while locked`, async () => {
    await openOwner({ width });
    await goTo(app, "SettingsProfitTools");
    assert.deepEqual(pinButtons(), [], "no PIN yet");
    await lockPhone();
    await goTo(app, "SettingsProfitTools");
    assert.deepEqual(pinButtons(), [], "locked");
    await m.ownerLock.unlock(PIN);
    await app.settle();
    assert.deepEqual(pinButtons(), ["Change lock PIN", "Remove lock PIN"]);
  });

  test(`${where}: Change asks for the old PIN; then the new one unlocks and the old one is refused`, async () => {
    await openOwner({ width });
    await lockPhone();
    await m.ownerLock.unlock(PIN);
    await app.settle();
    await openPinSheet("change");
    assert.equal(title(), "Change lock PIN");
    await fillChange("1111");
    assert.match(app.text(), /That PIN is not right\. Try again\./);
    assert.equal(title(), "Change lock PIN", "the sheet stays");
    await fillChange(PIN);
    assert.equal(title(), "");
    await tapLock();
    assert.deepEqual([m.ownerLock.isLocked(), title()], [true, ""], "no new PIN asked");
    await tapLock("unlock");
    await unlockWith(PIN);
    assert.match(app.text(), /That PIN is not right\. Try again\./);
    assert.equal(m.ownerLock.isLocked(), true);
    await unlockWith(NEW_PIN);
    assert.equal(m.ownerLock.isLocked(), false);
  });

  test(`${where}: Remove asks for the PIN; then the buttons are gone and Lock asks to set a PIN again`, async () => {
    await openOwner({ width });
    await lockPhone();
    await m.ownerLock.unlock(PIN);
    await app.settle();
    await openPinSheet("remove");
    assert.equal(title(), "Remove the lock PIN? You will not be able to lock this phone.");
    await submit("data-owner-lock-remove");
    await fillRemove("1111");
    assert.match(app.text(), /That PIN is not right\. Try again\./);
    assert.equal(await m.ownerLock.hasLockPin(), true, "not removed without the PIN");
    await fillRemove(PIN);
    assert.deepEqual([title(), pinButtons(), await m.ownerLock.hasLockPin(), m.ownerLock.isLocked()], ["", [], false, false]);
    await tapLock();
    assert.equal(title(), "Set your lock PIN");
    assert.equal(m.ownerLock.isLocked(), false);
  });
}

test("wrong PINs on Change, Remove and Unlock count together: the fifth starts the one wait", async () => {
  await openOwner();
  await lockPhone();
  await unlockWrong();
  await unlockWrong();
  await unlockWith(PIN);
  assert.equal(m.ownerLock.isLocked(), false, "a right PIN starts the count again");
  await openPinSheet("change");
  await fillChange("1111");
  await fillChange("1111");
  await fillChange("1111");
  await app.tap("Close");
  await openPinSheet("remove");
  await fillRemove("1111");
  assert.match(app.text(), /That PIN is not right\./);
  await fillRemove("1111");
  const WAIT = /Too many tries\. Wait 1 minute\.\s*You can type again in (60|[1-5]\d) seconds\./;
  assert.match(app.text(), WAIT);
  await app.phoneBack();
  assert.deepEqual([title(), app.route], ["", "SettingsProfitTools"], "Back closes the sheet only");
  await openPinSheet("change");
  assert.match(app.text(), WAIT, "shown as the sheet opens");
  assert.equal(app.input("owner-lock-your-pin").props.disabled, true);
  await app.tap("Close");
  await tapLock();
  assert.equal(m.ownerLock.isLocked(), true);
  await tapLock("unlock");
  assert.match(app.text(), WAIT, "Unlock waits too");
});
async function unlockWrong() {
  if (!title()) await tapLock("unlock");
  await unlockWith("1111");
}

test("another owner's lock PIN left unlocked on this phone: no Change or Remove", async () => {
  await openOwner();
  await lockPhone();
  await m.ownerLock.unlock(PIN);
  app.unmount();
  app.restoreConsole();
  m.resetAuthMemory();
  await session("owner", { userId: "u-2" });
  await open();
  await goTo(app, "SettingsProfitTools");
  assert.deepEqual(pinButtons(), []);
});

// --- Run 4: Not sent is closed while locked (point 4) ---

for (const width of [undefined, WIDE, 900]) {
  test(`${width ?? "phone"}: the Not sent words stay while locked and open nothing; unlocked, they open the list`, async () => {
    const sale = (await m.db.transactions.toArray())[0];
    await m.db.syncRejected.add({ recordId: sale.id, table: "transactions", reason: "future_time", at: Date.now() });
    await openOwner({ width });
    await app.settle();
    const chip = () => find("data-sync-chip", "notSent");
    const label = () => [chip().props["aria-label"], chip().props["aria-disabled"]];
    assert.deepEqual(label(), ["Not sent (1)", undefined]);
    await lockPhone();
    await goTo(app, "MyItems");
    assert.deepEqual(label(), ["Not sent (1)", true], "the words stay, and it is said to be closed");
    await chip().props.onClick();
    await app.settle();
    assert.equal(app.route, "MyItems", "the tap does nothing");
    await goTo(app, "NotSent");
    app.expectAtStart("the list itself stays closed");
    await m.ownerLock.unlock(PIN);
    await app.settle();
    await chip().props.onClick();
    await app.settle();
    assert.equal(app.route, "NotSent");
  });
}

// --- Item 4: Forgot your PIN? ---

const signInForm = () => nodes().filter((node) => node.type === "form").at(-1);
const phoneField = () => nodes().find((node) => node.type === "input" && node.props.type === "tel" || node.type === "input" && node.props.id === ":test-id:");
const answer = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

async function signIn() {
  phoneField().props.onChange({ target: { value: PHONE } });
  await app.settle();
  await app.type("pin-:test-id:", ACCOUNT_PIN);
  await signInForm().props.onSubmit({ preventDefault() {} });
  await app.settle();
}

test("Sign in (74) opened while signed in: the form with the number; on a locked phone without it", async () => {
  await openOwner();
  await goTo(app, "SignIn");
  assert.equal(app.route, "SignIn");
  assert.match(phoneField().props.value, /244123456/);
  await app.tap("Back");
  await lockPhone();
  await tapLock("unlock");
  await app.tap("Forgot your PIN?");
  assert.equal(app.route, "SignIn");
  assert.equal(phoneField().props.value, "");
});

test("Forgot: a wrong account PIN or Back leaves the phone locked and signed in; the same owner's sign-in unlocks", async () => {
  await openOwner();
  await lockPhone();
  const calls = [];
  m.setAuthFetch(async (url) => { calls.push(new URL(url).pathname); return answer(401, { error: "invalid_credentials" }); });
  await tapLock("unlock");
  assert.match(app.text(), /Sign in again to unlock\. This needs internet\./);
  await app.tap("Forgot your PIN?");
  assert.deepEqual([app.route, title(), app.drawer(), m.getAuthState().state], ["SignIn", "", null, "signedIn"]);
  const still = (when) => assert.deepEqual([m.ownerLock.isLocked(), m.getAuthState().state, m.getAuthState().userId], [true, "signedIn", "u-1"], when);
  await signIn();
  assert.equal(app.route, "SignIn");
  assert.match(app.text(), /Check the number and PIN/);
  still("a wrong PIN");
  await app.tap("Back");
  app.expectAtStart("Back from 74");
  still("abandoned");
  assert.equal(calls.some((path) => /logout/.test(path)), false, "nobody was signed out");

  await tapLock("unlock");
  await app.tap("Forgot your PIN?");
  m.setAuthFetch(async (url) => (/login/.test(url)
    ? answer(200, { accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r2", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role: "owner", shopIds: [shopId], name: "Ama" })
    : answer(503, { error: "unavailable" })));
  await signIn();
  assert.deepEqual([m.ownerLock.isLocked(), await m.ownerLock.hasLockPin()], [false, false], "unlocked, and the PIN forgotten");
  app.expectAtStart("back where Forgot was tapped");
  await goTo(app, "MyMoney");
  assert.equal(app.route, "MyMoney");
});
