import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, setLiveQuery } from "./helpers/renderJsx.js";
import { screenHeader } from "./helpers/screenHeader.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => undefined);

// rules_global.screen_hierarchy, roll-out batch 7: Settings, Backup and restore, the staff screens and the planned
// screen draw the shared header with today's words. Centring is checked in Edge.
const SCREENS = [
  ["SettingsScreens", "SettingsProfitTools", { shopName: "My shop" }, "Settings"],
  ["BackupRestore", "default", {}, "Backup and restore"],
  ["StaffScreens", "StaffAndDevices", {}, "Staff and devices"],
  ["StaffScreens", "AddSalesperson", {}, "Add a salesperson"],
  ["StaffScreens", "StaffMember", {}, "Salesperson"],
  ["StaffPhone", "StaffPhone", {}, "Phone"],
  ["PlannedScreen", "default", { route: "NoSuchScreen", params: {} }, "This screen"]
];

for (const [file, name, props, title] of SCREENS) {
  test(`${file} ${name}: the shared header "${title}", Back by its name, no word`, async () => {
    const screens = await loadJsx(`src/pos/${file}.jsx`);
    let backs = 0;
    const warn = console.warn;
    console.warn = () => {};
    try {
      const view = render({ type: screens[name], props: { ...props, onBack: () => { backs += 1; }, onNavigate() {}, onShopNameChange() {} } });
      const header = screenHeader(view.tree);
      assert.equal(header.title, title);
      assert.ok(header.back, "Back by its accessible name");
      header.back.props.onClick();
      assert.equal(backs, 1, "the same Back handler");
    } finally {
      console.warn = warn;
    }
  });
}
