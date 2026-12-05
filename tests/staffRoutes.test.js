import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { OWNER_ONLY_ROUTES } from "../src/pos/ownerRoutes.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// Staff and devices (82 to 84) on the real PosApp: owner only. A salesperson has no Settings row and every
// staff route goes Home; the owner has the row (phone and wide) and opens the screens.
let m;
let shopId;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
});

test("staff routes: the four screens are owner only", () => {
  assert.deepEqual(new Set(OWNER_ONLY_ROUTES.staff), new Set(["StaffAndDevices", "AddSalesperson", "StaffMember", "StaffPhone"]));
});

for (const width of [undefined, 800, 1280]) {
  const where = width ?? "phone";
  test(`staff routes, ${where}: the Settings row is the owner's only`, async () => {
    const app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "SettingsProfitTools");
    assert.equal(has(app, /Staff and devices/), false);
    app.restoreConsole();
    const owner = await openAs(m, shopId, "owner", { width });
    await goTo(owner, "SettingsProfitTools");
    assert.equal(has(owner, /Staff and devices/), true);
    owner.restoreConsole();
  });
}

test("staff routes: a salesperson goes Home from each staff screen; the owner opens them", async () => {
  const member = { userId: "u-2", name: "Kofi", phone: "+233208765432", role: "salesperson", devices: [] };
  const app = await openAs(m, shopId, "salesperson");
  for (const route of OWNER_ONLY_ROUTES.staff) {
    await goTo(app, "MyItems");
    await goTo(app, route, { staffMember: member });
    assert.equal(app.route, "Home", route);
  }
  app.restoreConsole();
  for (const route of OWNER_ONLY_ROUTES.staff) {
    const owner = await openAs(m, shopId, "owner");
    await goTo(owner, "SettingsProfitTools");
    await goTo(owner, route, { staffMember: member });
    assert.equal(owner.route, route);
    if (route === "StaffMember") assert.match(owner.text(), /Remove Kofi/);
    owner.restoreConsole();
  }
});
