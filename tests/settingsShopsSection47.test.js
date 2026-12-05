import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// Wiring 47 "Settings sections" on the phone: Add a shop sits under its own heading, Your shops, and
// the Staff card keeps only Staff and devices. A salesperson sees neither section.
let m;
let shopId;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
});

// The Settings group (phone card with its heading) of that id, or undefined.
const group = (app, id) => [...walk(app.view.tree)].find((node) => node.type === "section" && node.props?.["aria-labelledby"] === id);
const heading = (node) => textOf([...walk(node)].find((item) => item.type === "h2"));
const rowTitles = (node) => [...walk(node)].filter((item) => item.type === "button").map((item) => textOf(item));

// The shops are read after the first paint.
async function settleUntil(app, check, what) {
  for (let round = 0; round < 100; round += 1) {
    await app.settle();
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out: ${what}`);
}

for (const count of [1, 2]) {
  test(`47 phone: an owner with ${count} shop(s) has Add a shop under Your shops, not in the Staff card`, async () => {
    const app = await openAs(m, shopId, "owner");
    if (count === 2) {
      const other = await m.shops.createShop("Adum shop", { town: "Kumasi" });
      await m.rememberShopAccounts([shopId, other.id], { userId: "u-1", role: "owner" }, { replace: true });
    }
    await goTo(app, "SettingsProfitTools");
    await settleUntil(app, () => group(app, "settings-shops"), "the Your shops section");
    const shops = group(app, "settings-shops");
    assert.equal(heading(shops), "Your shops");
    assert.equal(rowTitles(shops).length, 1);
    assert.match(rowTitles(shops)[0], /^Add a shop/);
    const staff = group(app, "settings-staff");
    assert.equal(heading(staff), "Staff");
    assert.equal(rowTitles(staff).length, 1);
    assert.match(rowTitles(staff)[0], /^Staff and devices/);
    const ids = [...walk(app.view.tree)].filter((node) => node.type === "section").map((node) => node.props?.["aria-labelledby"]);
    assert.deepEqual(ids.slice(ids.indexOf("settings-records"), ids.indexOf("settings-records") + 3), ["settings-records", "settings-shops", "settings-staff"]);
    app.restoreConsole();
  });
}

test("47 phone: a salesperson sees neither Your shops nor Staff", async () => {
  const app = await openAs(m, shopId, "salesperson");
  await goTo(app, "SettingsProfitTools");
  // The shops are read after the first paint: give a wrong row the time to appear.
  for (let round = 0; round < 20; round += 1) {
    await app.settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(group(app, "settings-shops"), undefined);
  assert.equal(group(app, "settings-staff"), undefined);
  assert.equal(has(app, /Add a shop|Staff and devices/), false);
  app.restoreConsole();
});
