import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { OWNER_ONLY_ROUTES } from "../src/pos/ownerRoutes.js";
import { becomeRole, freshShop, goTo, has, openAs, refusesSave } from "./helpers/roleApp.js";

let m;
let shopId;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
});

const OWNER_WORDS = [/Shop name/, /profit/i, /MoMo/, /Backup/i];

for (const width of [undefined, 800, 1280]) {
  const where = width ?? "phone";
  test(`settings, ${where}: a salesperson has sign-in only; the owner has everything`, async () => {
    const app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "SettingsProfitTools", { settingsSection: "backup" });
    assert.equal(app.route, "SettingsProfitTools");
    for (const word of [...OWNER_WORDS, /My plan/]) assert.doesNotMatch(app.text(), word);
    assert.equal(has(app, /Sign in/), true);
    app.restoreConsole();
    const owner = await openAs(m, shopId, "owner", { width });
    await goTo(owner, "SettingsProfitTools");
    for (const word of OWNER_WORDS) assert.match(owner.text(), word);
    owner.restoreConsole();
  });
}

test("settings: every owner-only screen goes Home for a salesperson; the owner opens Backup", async () => {
  const app = await openAs(m, shopId, "salesperson");
  for (const route of OWNER_ONLY_ROUTES.settings) {
    await goTo(app, "MyItems");
    await goTo(app, route, {});
    assert.equal(app.route, "Home", route);
  }
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await goTo(owner, "BackupRestore");
  assert.equal(owner.route, "BackupRestore");
  owner.restoreConsole();
});

test("settings: a MoMo sale offers the salesperson no set-up", async () => {
  const params = { amountPesewas: 500 };
  const app = await openAs(m, shopId, "salesperson");
  await goTo(app, "MoMoDirect", params);
  assert.match(app.text(), /not set up yet/);
  assert.equal(has(app, /Set up MoMo number/), false);
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await goTo(owner, "MoMoDirect", params);
  assert.equal(has(owner, /Set up MoMo number/), true);
  owner.restoreConsole();
});

test("settings: a salesperson on an empty shop starts on Home, not the first-run setup", async () => {
  await m.db.shop.clear();
  const app = await openAs(m, shopId, "salesperson");
  assert.equal(app.route, "Home");
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  assert.equal(owner.route, "HowDoYouWantToSell");
  owner.restoreConsole();
});

test("settings: the saves are refused for a salesperson and allowed for the owner", async () => {
  const backup = await m.backup.buildBackup();
  const file = { text: async () => JSON.stringify(backup) };
  const momo = { enabled: true, number: "0244123456", network: "MTN" };
  await becomeRole(m, shopId, "salesperson");
  await refusesSave(m, () => m.shops.saveShopName("Mine"), "shop name");
  await refusesSave(m, () => m.preferences.setShopSettings({ sellMode: "items" }), "shop settings");
  await refusesSave(m, () => m.preferences.setPreference("showEstimatedProfit", false), "profit");
  await refusesSave(m, () => m.preferences.saveSellMode("items"), "sell mode");
  await refusesSave(m, () => m.momoConfig.saveReceivingNumber(momo), "MoMo number");
  await refusesSave(m, () => m.planPayments.appendPlanPayment({ method: "cash" }), "plan");
  await refusesSave(m, () => m.backup.buildBackup(), "backup");
  await refusesSave(m, () => m.backup.importDatabaseFromJson(file), "restore");
  // This phone's own settings are not the shop's.
  await m.preferences.saveHideAmounts(true);
  await becomeRole(m, shopId, "owner");
  await m.shops.saveShopName("Mine");
  await m.preferences.setPreference("showEstimatedProfit", false);
  await m.momoConfig.saveReceivingNumber(momo);
  await m.backup.buildBackup();
});
