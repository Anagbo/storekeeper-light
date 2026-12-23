import "fake-indexeddb/auto";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getPreference, setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { BACKUP_FORMAT_VERSION } from "../src/utils/backup.js";

// Wide Settings (D13, wide_layout.screens["47 Settings"]): list with detail on the Settings route. Four
// rows (My plan only with the subscription flag), Shop selected first, 63, 64 and 71 drawn in the right
// pane, no Back and no Done. The phone keeps 47 with 63, 64 and 71 as screens of their own.

globalThis.HTMLElement ??= class {};
const FLAGS = { VITE_ENABLE_MOMO_PHONE_REQUEST: "true", VITE_ENABLE_SUBSCRIPTION: "true" };

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await useTestShop();
  resetBrowserBack();
  await Promise.all([db.settings, db.shop, db.transactions].filter(Boolean).map((table) => table.clear()));
  await setPreference("posSetupCompleted", true);
});

async function open(width, env = FLAGS) {
  const app = await openPosApp({ width, env });
  after(() => app.restoreConsole());
  return app;
}

const nodes = (tree) => [...walk(tree)].filter((node) => node.props);
const rows = (app) => nodes(app.view.tree).filter((node) => node.type === "button" && node.props["data-settings-row"]);
const pane = (app) => nodes(app.view.tree).find((node) => node.props["data-settings-pane"]) ?? null;
async function row(app, id) {
  await rows(app).find((node) => node.props["data-settings-row"] === id).props.onClick();
  return app.settle();
}
const buttonNames = (root) => [...walk(root)].filter((node) => node.type === "button").map((node) => node.props["aria-label"] ?? textOf(node).trim());

// Staff and devices (82) is a section too since rules_global.wide_v2 F (23 Dec 2026); Add a shop (86) for a signed-in owner.
test("D13 at 768 and 1280: five rows, Shop selected first, each section in the pane, no Back or Done", async () => {
  for (const width of [768, 1280]) {
    const app = await open(width);
    await app.side("SettingsProfitTools");
    assert.equal(app.route, "SettingsProfitTools");
    assert.deepEqual(rows(app).map((node) => node.props["data-settings-row"]), ["shop", "momo", "plan", "backup", "staff"], `${width}: the five rows`);
    assert.deepEqual(rows(app).slice(0, 4).map((node) => textOf(node)), ["ShopName and preferences", "MoMo paymentsNot set up", "My planNot active", "Backup and restoreSave or restore your records"]);
    assert.equal(rows(app)[0].props["aria-current"], "true", `${width}: Shop selected first`);
    assert.equal(pane(app).props["data-settings-pane"], "shop");
    assert.match(textOf(pane(app)), /Shop name.*Save.*Preferences.*Show estimated profit.*A good guess, not exact/);
    const names = buttonNames(app.view.tree);
    assert.ok(!names.includes("Back") && !names.includes("Done"), `${width}: no Back and no Done (${names.join(", ")})`);

    for (const [id, title, route] of [["momo", "MoMo payments", "PaymentSettings"], ["plan", "My plan", "MyPlan"], ["backup", "Backup and restore", "BackupRestore"], ["staff", "Staff and devices", "StaffAndDevices"]]) {
      await row(app, id);
      assert.equal(app.route, "SettingsProfitTools", `${width}: ${id} stays on Settings (not ${route})`);
      assert.equal(pane(app).props["data-settings-pane"], id);
      assert.match(textOf(pane(app)), new RegExp(`^${title}`));
      assert.equal(rows(app).find((node) => node.props["data-settings-row"] === id).props["aria-current"], "true");
      assert.ok(!buttonNames(pane(app)).includes("Back"), `${width}: no Back in the ${id} pane`);
    }
  }
});

test("D13 without the subscription flag: no My plan row", async () => {
  const app = await open(1280, { VITE_ENABLE_MOMO_PHONE_REQUEST: "true" });
  await app.side("SettingsProfitTools");
  assert.deepEqual(rows(app).map((node) => node.props["data-settings-row"]), ["shop", "momo", "backup", "staff"]);
});

test("phone: 47 keeps its groups, Back and Done; 63, 64 and 71 stay screens of their own", async () => {
  const app = await open(undefined);
  await app.menuRow("Settings");
  assert.equal(app.route, "SettingsProfitTools");
  assert.equal(rows(app).length, 0);
  assert.equal(pane(app), null);
  assert.ok(buttonNames(app.view.tree).includes("Done"));
  for (const [label, route] of [[/^MoMo payments/, "PaymentSettings"], [/^My plan/, "MyPlan"], [/^Backup and restore/, "BackupRestore"]]) {
    await app.tap(label);
    assert.equal(app.route, route);
    await app.phoneBack();
    assert.equal(app.route, "SettingsProfitTools");
  }
});

test("a 63, 64, 71 or 82 opened from Settings on the phone becomes that pane when the window grows", async () => {
  for (const [label, route, id] of [[/^Backup and restore/, "BackupRestore", "backup"], [/^Staff and devices/, "StaffAndDevices", "staff"]]) {
    const app = await open(undefined);
    await app.menuRow("Settings");
    await app.tap(label);
    assert.equal(app.route, route);
    await app.resize(1280);
    assert.equal(app.route, "SettingsProfitTools");
    assert.equal(pane(app).props["data-settings-pane"], id);
  }
});

const pressKey = (key) => { for (const listener of [...(window.__listeners.keydown ?? [])]) listener({ key, target: null, preventDefault() {}, stopPropagation() {} }); };
const dialog = (app) => nodes(app.view.tree).find((node) => node.props["data-wide-dialog"] !== undefined) ?? null;
const footer = (app) => nodes(app.view.tree).find((node) => node.props["data-settings-pane-footer"] !== undefined) ?? null;

test("D13b MoMo pane: Save pinned in the pane footer; a changed number asks in a WideDialog with the phone words; Save stays on Settings", async () => {
  for (const width of [768, 1280]) {
    await db.settings.clear();
  await db.shop.clear();
    await setPreference("posSetupCompleted", true);
    const app = await open(width);
    await app.side("SettingsProfitTools");
    await row(app, "momo");
    assert.deepEqual(buttonNames(footer(app)), ["Save"], `${width}: Save is the pane footer`);
    await app.tap("Customer sends to my number");
    await app.type("My MoMo number", "0241234567");
    await app.tap(/^Save$/);
    assert.ok(dialog(app), `${width}: the confirmation is a WideDialog`);
    assert.equal(dialog(app).props.role, "alertdialog");
    assert.match(textOf(dialog(app)), /^Customers will send money to 024 ••• 4567 \(MTN\)\. Is this your number\?Yes, saveChange$/);
    pressKey("Escape");
    await app.settle();
    assert.equal(dialog(app), null, `${width}: Escape is Change`);
    assert.equal(app.input("My MoMo number").props.value, "0241234567", `${width}: the number is still typed`);
    await app.tap(/^Save$/);
    await app.tap("Yes, save");
    assert.equal(dialog(app), null);
    assert.equal(app.route, "SettingsProfitTools", `${width}: Save stays on Settings`);
    assert.equal(pane(app).props["data-settings-pane"], "momo");
    assert.equal(app.params.momoSettingsDraft, undefined, `${width}: the draft is dropped after Save`);
    assert.equal(await getPreference("momoReceivingNumber"), "0241234567");
    assert.match(textOf(rows(app)[1]), /Set up$/, `${width}: the row says Set up`);
  }
});

test("D13c My plan pane: soft plan card, Pay now the only green button, opens 65 as a WideDialog over the pane", async () => {
  for (const width of [768, 1280]) {
    const app = await open(width);
    await app.side("SettingsProfitTools");
    await row(app, "plan");
    const card = nodes(pane(app)).find((node) => node.props["data-plan-card"] !== undefined);
    assert.match(card.props.className, /bg-light-tile/, `${width}: the plan card is a soft tile`);
    // visual_system point 16b (b): a soft tile equal to the page grey has a 1px #E2E8F0 hairline, never a heavy edge.
    assert.match(card.props.className, /(^|\s)border(\s|$)/, `${width}: a 1px border`);
    assert.match(card.props.className, /\bborder-edge(?![-\w])/, `${width}: the #E2E8F0 hairline`);
    assert.doesNotMatch(card.props.className, /border-2|border-\[#0F172A\]|border-edge-strong/, `${width}: no heavy or dark edge`);
    assert.match(textOf(card), /^Shop planLate(?<!GH)₵15\.00a month/);
    const green = nodes(pane(app)).filter((node) => node.type === "button" && node.props["data-look"] === "main");
    assert.deepEqual(green.map((node) => textOf(node)), ["Pay now"], `${width}: Pay now is the only green button`);
    assert.match(textOf(pane(app)), /PaymentsNo payments yet\.$/);
    await app.tap("Pay now");
    assert.equal(app.route, "SettingsProfitTools", `${width}: 65 opens over the pane, not as a screen`);
    assert.ok(dialog(app));
    // back_button: Close is icon-only, so the dialog's words start with its title.
    assert.ok(nodes(dialog(app)).some((node) => node.type === "button" && node.props["aria-label"] === "Close"), `${width}: the dialog has Close by its accessible name`);
    assert.match(textOf(dialog(app)), /^Pay for my plan(?<!GH)₵15\.00 for 1 monthHow do you want to pay\?Cash/);
    assert.ok(pane(app), `${width}: the pane stays behind the dialog`);
    pressKey("Escape");
    await app.settle();
    assert.equal(dialog(app), null, `${width}: Escape closes 65`);
    await app.tap("Pay now");
    await app.tap(/^Close$/);
    assert.equal(dialog(app), null, `${width}: Close closes 65`);
    await app.tap("Pay now");
    await app.tap(/^Cash/);
    assert.equal(app.route, "PlanPayCash", `${width}: a method opens its screen`);
    await app.phoneBack();
    assert.equal(app.route, "SettingsProfitTools");
    assert.equal(pane(app).props["data-settings-pane"], "plan", `${width}: Back returns to the My plan pane`);
  }
});

const backupFile = () => new File([JSON.stringify({
  app: "StoreKeeper Light",
  formatVersion: BACKUP_FORMAT_VERSION,
  shop: TEST_SHOP,
  exportedAt: "2026-11-09T00:00:00.000Z",
  data: { transactions: [], customers: [], debts: [], products: [], payments: [], suppliers: [] }
})], "backup.json", { type: "application/json" });

test("D13d Backup pane: two flat sections with the phone's arrows, green Download backup, Choose backup file the tint, Restore asks in a WideDialog", async () => {
  for (const width of [768, 1280]) {
    const app = await open(width);
    await app.side("SettingsProfitTools");
    await row(app, "backup");
    const tiles = nodes(pane(app)).filter((node) => node.props["data-backup-tile"]);
    assert.deepEqual(tiles.map((node) => node.props["data-backup-tile"]), ["save", "restore"]);
    for (const tile of tiles) assert.doesNotMatch(tile.props.className, /bg-light-tile/, `${width}: flat, no soft tile`);
    assert.match(tiles[1].props.className, /border-t-2/, `${width}: divider between the sections`);
    assert.deepEqual(tiles.map((tile) => nodes(tile).find((node) => node.type === "svg")?.props["data-icon"]), ["download", "upload"], `${width}: the phone's arrows`);
    const [download, choose] = tiles.map((tile) => nodes(tile).find((node) => node.type === "button"));
    assert.equal(textOf(download), "Download backup");
    assert.match(download.props.className, /(^|\s)bg-primary-alt(\s|$)/);
    assert.equal(textOf(choose), "Choose backup file");
    // rules_global.visual_system point 2 (soft look run 3): Choose backup file is the secondary button, so the
    // tint (#EEF5F0, #064E3B text) with no dark 2px outline at rest; the rule kept: it is never the green primary.
    const chooseClasses = choose.props.className.split(/\s+/);
    // 16b a (17 Dec 2026): the secondary look is now white with the 1px #CBD5E1 hairline.
    assert.ok(chooseClasses.includes("bg-white") && chooseClasses.includes("border-edge-strong!") && chooseClasses.includes("text-primary-ink"), `${width}: Choose backup file is the secondary look`);
    assert.ok(!chooseClasses.includes("border-[#0F172A]") && !chooseClasses.some((name) => /^bg-(\[#03543F\]|primary)/.test(name)), `${width}: Choose backup file has no dark outline and is not the green primary`);
    // wide_v2 C: each button alone in the shared bar at the right end of its section (240px, styles.css).
    const bars = nodes(pane(app)).filter((node) => node.props["data-action-bar"] === "pane");
    assert.deepEqual(bars.map((bar) => textOf(bar)), ["Download backup", "Choose backup file"], `${width}: each button in its bar`);

    const input = nodes(app.view.tree).find((node) => node.type === "input" && node.props.type === "file");
    await input.props.onChange({ target: { files: [backupFile()], value: "x" } });
    for (let round = 0; round < 50 && !dialog(app); round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await app.settle(2);
    }
    assert.match(textOf(dialog(app)), /^Restore from this file\?/, `${width}: the Restore confirmation is a WideDialog`);
    pressKey("Escape");
    await app.settle();
    assert.equal(dialog(app), null, `${width}: Escape is Cancel`);
    assert.equal(pane(app).props["data-settings-pane"], "backup");
  }
});

test("D13 drafts: an unsaved Shop name and MoMo number survive switching sections, with no leave question; the sidebar leaves them", async () => {
  for (const width of [768, 1280]) {
    const app = await open(width);
    await app.side("SettingsProfitTools");
    await app.type("settings-shop-name", "Ama Provisions");
    await row(app, "momo");
    await app.tap("Customer sends to my number");
    await app.type("My MoMo number", "0551234567");
    await row(app, "backup");
    assert.equal(dialog(app), null, `${width}: no leave question inside Settings`);
    await row(app, "shop");
    assert.equal(app.input("settings-shop-name").props.value, "Ama Provisions", `${width}: the Shop name is kept`);
    assert.equal(app.button(/^Save$/).props.disabled, false, `${width}: Save still green`);
    await row(app, "momo");
    assert.equal(app.input("My MoMo number").props.value, "0551234567", `${width}: the MoMo number is kept`);
    assert.equal(app.route, "SettingsProfitTools");
    await app.side("Home");
    await app.side("SettingsProfitTools");
    assert.equal(pane(app).props["data-settings-pane"], "shop", `${width}: Settings opens on Shop again`);
    assert.notEqual(app.input("settings-shop-name").props.value, "Ama Provisions", `${width}: leaving Settings drops the draft (phone rules)`);
    assert.equal(await getPreference("momoReceivingNumber", ""), "", "nothing saved");
  }
});
